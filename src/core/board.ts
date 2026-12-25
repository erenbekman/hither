import { errorText, toAppError, type AppError } from './errors'
import { buildSections, type Section } from './filtering'
import { canNotify, notificationsFor, type NotificationSpec } from './notifications'
import { deriveRecoveries, type RecoveryRule } from './recovery'
import { RefreshGate } from './refresh-gate'
import type { SeenState, SeenStore } from './seen-store'
import type { Settings } from './settings'
import { waitingQueue } from './waiting'
import type { Lane, Profile, Quota, Signal, Source } from './types'

export type TrayState = 'normal' | 'alert' | 'error'

export interface BoardSnapshot {
  savedAt: string
  account?: string
  profile?: Profile
  sources: Record<string, { at: string; signals: Signal[] }>
}

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const SEVERITIES = ['info', 'attention', 'critical']

function isSignal(value: unknown): value is Signal {
  return (
    isObject(value) &&
    ['id', 'source', 'kind', 'project', 'title', 'at'].every((key) => typeof value[key] === 'string') &&
    LANES.includes(value.lane as Lane) &&
    SEVERITIES.includes(value.severity as string) &&
    (value.url === undefined || typeof value.url === 'string') &&
    (value.meta === undefined || isObject(value.meta))
  )
}

const isProfile = (value: unknown): value is Profile =>
  isObject(value) &&
  typeof value.followers === 'number' &&
  typeof value.stars === 'number' &&
  typeof value.starsAreExact === 'boolean' &&
  Array.isArray(value.organizations)

export function parseSnapshot(raw: unknown): BoardSnapshot | undefined {
  if (!isObject(raw) || typeof raw.savedAt !== 'string' || !isObject(raw.sources)) return undefined
  const sources = Object.fromEntries(
    Object.entries(raw.sources).flatMap(([id, entry]) =>
      isObject(entry) && typeof entry.at === 'string' && Array.isArray(entry.signals) ? [[id, { at: entry.at, signals: entry.signals.filter(isSignal) }]] : [],
    ),
  )
  return {
    savedAt: raw.savedAt,
    account: typeof raw.account === 'string' ? raw.account : undefined,
    profile: isProfile(raw.profile) ? raw.profile : undefined,
    sources,
  }
}

export interface Problem {
  source: string
  lanes: Lane[]
  error: AppError
  staleSince?: string
}

export interface Notice {
  source: string
  lanes: Lane[]
  text: string
}

export interface BoardState {
  refreshing: boolean
  lanes: Record<Lane, Section[]>
  problems: Problem[]
  notices: Notice[]
  unseen: Record<string, true>
  badge: number
  laneBadges: Record<Lane, number>
  account?: string
  profile?: Profile
  quota?: Quota
  lastRefresh?: string
}

export interface BoardDeps {
  sources: () => Source[]
  sourceLanes: (source: string) => Lane[]
  seen: SeenStore
  saveSeen: (state: SeenState) => Promise<void>
  notify: (specs: NotificationSpec[]) => void
  setTray: (count: number, state: TrayState) => void
  blink?: () => void
  watching?: () => boolean
  settings: () => Settings
  order: Record<Lane, readonly string[]>
  isLoud: (kind: string) => boolean
  ambient?: (signal: Signal) => boolean
  describe: (signal: Signal) => string
  recovery: RecoveryRule
  now?: () => Date
}

const LANES: Lane[] = ['incoming', 'outgoing', 'agents']

export const initialBoardState = (): BoardState => ({
  refreshing: false,
  lanes: { incoming: [], outgoing: [], agents: [] },
  problems: [],
  notices: [],
  unseen: {},
  badge: 0,
  laneBadges: { incoming: 0, outgoing: 0, agents: 0 },
})

const isRateLimit = (error: AppError): error is Extract<AppError, { resetAt: string }> =>
  error.kind === 'github-rate-limited' || error.kind === 'service-rate-limited'

export function createBoard(state: BoardState, deps: BoardDeps) {
  const gate = new RefreshGate()
  const now = deps.now ?? (() => new Date())
  const signals = new Map<string, Signal[]>()
  const problems = new Map<string, AppError>()
  const notices = new Map<string, string[]>()
  const blockedUntil = new Map<string, string>()
  const succeededAt = new Map<string, string>()
  let saveProblem: AppError | undefined
  let lastAttempt = 0
  let attention = false
  let queued: Set<string> | 'all' | undefined

  function updateUnseen() {
    const shown = LANES.flatMap((lane) => state.lanes[lane].flatMap((section) => section.signals))
    state.unseen = Object.fromEntries(
      deps.seen
        .unseen(shown)
        .filter((signal) => !deps.ambient?.(signal))
        .map((signal) => [signal.id, true as const]),
    )
    for (const lane of LANES) {
      state.laneBadges[lane] = state.lanes[lane]
        .flatMap((section) => section.signals)
        .filter((signal) => state.unseen[signal.id] && deps.isLoud(signal.kind)).length
    }
    state.badge = LANES.reduce((sum, lane) => sum + state.laneBadges[lane], 0)
    if (state.badge === 0) attention = false
    updateTray()
  }

  function updateTray() {
    const critical = LANES.some((lane) =>
      state.lanes[lane].some((section) => section.signals.some((s) => s.severity === 'critical' && state.unseen[s.id] && deps.isLoud(s.kind))),
    )
    const waiting = waitingQueue(state.lanes.agents.flatMap((section) => section.signals), now()).length
    const { trayCount, lanes } = deps.settings()
    const agents = trayCount === 'agents' && lanes.includes('agents')
    const alert = critical || attention || (agents && waiting > 0)
    deps.setTray(agents ? waiting : state.badge, alert ? 'alert' : state.problems.length > 0 ? 'error' : 'normal')
  }

  function publishStatus() {
    state.problems = [...problems].map(([source, error]) => ({
      source,
      lanes: deps.sourceLanes(source),
      error,
      ...(signals.has(source) && succeededAt.has(source) ? { staleSince: succeededAt.get(source) } : {}),
    }))
    if (saveProblem) state.problems.push({ source: 'storage', lanes: LANES, error: saveProblem })
    state.notices = [...notices].flatMap(([source, texts]) =>
      texts.map((text) => ({ source, lanes: deps.sourceLanes(source), text })),
    )
    updateTray()
  }

  async function persist() {
    try {
      await deps.saveSeen(deps.seen.toJSON())
      saveProblem = undefined
    } catch (error) {
      saveProblem = { kind: 'unknown', message: `could not save seen.json: ${error instanceof Error ? error.message : String(error)}` }
    }
  }

  async function pollOne(source: Source): Promise<boolean> {
    const until = blockedUntil.get(source.id)
    if (until && Date.parse(until) > now().getTime()) return false
    blockedUntil.delete(source.id)
    try {
      const result = await source.poll({ signal: new AbortController().signal })
      if (result.account) {
        deps.seen.switchAccount(result.account)
        state.account = result.account
      }
      if (result.profile) state.profile = result.profile
      if (result.quota) state.quota = result.quota
      signals.set(source.id, result.signals)
      succeededAt.set(source.id, now().toISOString())
      problems.delete(source.id)
      const texts = [...result.notices]
      if (result.retryAt) {
        blockedUntil.set(source.id, result.retryAt)
        texts.push(errorText({ kind: 'github-rate-limited', resetAt: result.retryAt }))
      }
      notices.set(source.id, texts)
      return true
    } catch (error) {
      const appError = toAppError(error)
      if (isRateLimit(appError)) blockedUntil.set(source.id, appError.resetAt)
      problems.set(source.id, appError)
      return false
    }
  }

  const loudFirst = (order: readonly string[]) => [...order.filter((kind) => deps.isLoud(kind)), ...order.filter((kind) => !deps.isLoud(kind))]

  function arrange(candidates: Signal[], at: Date): Record<Lane, Section[]> {
    const settings = deps.settings()
    const all = candidates.filter((signal) => !deps.seen.isSnoozed(signal.id, at))
    const options = {
      hiddenKinds: settings.hiddenKinds,
      showBots: settings.showBots,
      showDrafts: settings.showDrafts,
      groupThreshold: settings.repoGroupThreshold,
    }
    return Object.fromEntries(
      LANES.map((lane) => [
        lane,
        settings.lanes.includes(lane) ? buildSections(all.filter((s) => s.lane === lane), { ...options, order: deps.order[lane], claimOrder: loudFirst(deps.order[lane]) }) : [],
      ]),
    ) as Record<Lane, Section[]>
  }

  async function poll(only?: string[]) {
    const sources = deps.sources()
    const active = new Set(sources.map((source) => source.id))
    for (const map of [signals, problems, notices, blockedUntil, succeededAt]) {
      for (const id of map.keys()) if (!active.has(id)) map.delete(id)
    }

    const targets = only ? sources.filter((source) => only.includes(source.id)) : sources
    const outcomes = await Promise.all(targets.map(async (source) => [source.id, await pollOne(source)] as const))
    const at = now()
    const settings = deps.settings()

    const returned = deriveRecoveries([...signals.values()].flat(), deps.seen, at, deps.recovery)
    deps.seen.recordReturned(new Set([...signals.values()].flat().map((signal) => signal.id)), at)
    deps.seen.prune(at)
    deps.seen.wake(at)
    const lanes = arrange(returned, at)
    const shown = LANES.flatMap((lane) => lanes[lane].flatMap((section) => section.signals))
    const fullOrder = loudFirst(LANES.flatMap((lane) => deps.order[lane]))
    deps.seen.promote(new Map(LANES.flatMap((lane) => lanes[lane].flatMap((section) => section.signals.map((s) => [s.id, section.kind] as const)))), fullOrder)

    const quietSources = new Set(
      outcomes.filter(([id, ok]) => ok && deps.seen.markFirstRunDone(id)).map(([id]) => id),
    )
    const quietIds = new Set([...quietSources].flatMap((id) => (signals.get(id) ?? []).map((signal) => signal.id)))
    const fresh = deps.seen.unnotified(shown.filter((signal) => deps.isLoud(signal.kind) && !quietIds.has(signal.id)))
    deps.seen.markNotified(shown.map((signal) => signal.id))
    const arrived = fresh.length > 0 && !deps.watching?.()
    if (arrived) attention = true
    await persist()
    if (fresh.length > 0 && canNotify(settings, at)) deps.notify(notificationsFor(fresh, deps.describe))

    state.lanes = lanes
    if (!only && outcomes.some(([, ok]) => ok)) state.lastRefresh = at.toISOString()
    publishStatus()
    updateUnseen()
    if (arrived) deps.blink?.()
  }

  async function refresh(only?: string[]): Promise<void> {
    if (!gate.begin()) {
      if (!only || queued === 'all') queued = 'all'
      else queued = new Set([...(queued ?? []), ...only])
      return
    }
    if (!only) {
      lastAttempt = now().getTime()
      state.refreshing = true
    }
    try {
      await poll(only)
    } finally {
      if (!only) state.refreshing = false
      if (gate.finish()) {
        const next = queued
        queued = undefined
        await refresh(next === 'all' || next === undefined ? undefined : [...next])
      }
    }
  }

  return {
    refresh,
    refreshIfOlderThan(ms: number): Promise<void> | undefined {
      if (now().getTime() - lastAttempt >= ms) return refresh()
    },
    async snooze(ids: string[], until: Date) {
      deps.seen.snooze(ids, until)
      await refresh([])
    },
    snapshot(): BoardSnapshot {
      return {
        savedAt: state.lastRefresh ?? now().toISOString(),
        account: state.account,
        profile: state.profile,
        sources: Object.fromEntries([...signals].map(([id, list]) => [id, { at: succeededAt.get(id) ?? now().toISOString(), signals: list }])),
      }
    },
    restore(snapshot: BoardSnapshot) {
      if (snapshot.account !== deps.seen.account) return
      const active = new Set(deps.sources().map((source) => source.id))
      for (const [id, entry] of Object.entries(snapshot.sources)) {
        if (!active.has(id) || signals.has(id)) continue
        signals.set(id, entry.signals)
        succeededAt.set(id, entry.at)
      }
      state.account ??= snapshot.account
      state.profile ??= snapshot.profile
      state.lastRefresh ??= snapshot.savedAt
      const at = now()
      state.lanes = arrange(deriveRecoveries([...signals.values()].flat(), deps.seen, at, deps.recovery), at)
      publishStatus()
      updateUnseen()
    },
    acknowledge() {
      attention = false
      updateTray()
    },
    async markAllSeen() {
      deps.seen.markSeen(Object.keys(state.unseen), now())
      updateUnseen()
      await persist()
      publishStatus()
    },
    async markSeen(ids: string[]) {
      deps.seen.markSeen(ids, now())
      updateUnseen()
      await persist()
      publishStatus()
    },
  }
}

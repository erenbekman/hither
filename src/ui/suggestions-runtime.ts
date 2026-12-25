import { computed, reactive, watch } from 'vue'
import { listen } from '@tauri-apps/api/event'
import { fetch as httpFetch } from '@tauri-apps/plugin-http'
import { load } from '@tauri-apps/plugin-store'
import type { BoardState } from '../core/board'
import { toAppError, type AppError } from '../core/errors'
import { githubRepo } from '../core/repo'
import type { HookEvent } from '../core/sessions'
import type { Settings } from '../core/settings'
import type { Signal } from '../core/types'
import { DEPLOY_ERRORS, suggest, type Suggestion } from '../core/suggestions'
import { DEFAULT_TEMPLATES, renderTemplate } from '../core/templates'
import { claudePrint, gitRepo, launchClaude, secretGet, syncTemplates } from '../native'
import { FORGE_TOKEN_KEY, fetchDeploymentLog } from '../sources/forge'
import { pullRequestText } from '../sources/github/pull-request'
import { githubToken } from './github-auth'

const WEEK_MS = 7 * 86_400_000

interface Stored {
  clicks: { rule: string; at: string }[]
  summaries: Record<string, { text: string; at: string }>
  folders: Record<string, string>
}

export interface SuggestionsState {
  available: Suggestion[]
  open: Suggestion[]
  folders: Record<string, string>
  summaries: Record<string, { text: string; at: string }>
  busy: Record<string, boolean>
  needsFolder: Record<string, boolean>
  errors: Record<string, AppError>
  problem?: AppError
}

export interface MenuAction {
  text: string
  run: () => void | Promise<void>
}

const asError = (error: unknown): AppError => (typeof error === 'string' ? { kind: 'unknown', message: error } : toAppError(error))

const restore = (raw: unknown): Stored => {
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<Stored>
  return {
    clicks: Array.isArray(value.clicks) ? value.clicks : [],
    summaries: typeof value.summaries === 'object' && value.summaries ? value.summaries : {},
    folders: typeof value.folders === 'object' && value.folders ? value.folders : {},
  }
}

export function startSuggestions(deps: { board: BoardState; settings: () => Settings; ephemeral?: boolean }) {
  const state = reactive<SuggestionsState>({
    available: [],
    open: [],
    folders: {},
    summaries: {},
    busy: {},
    needsFolder: {},
    errors: {},
  })
  let stored: Stored = restore(undefined)
  let persist: () => Promise<void> = async () => {}
  const triedFolders = new Set<string>()

  function recompute() {
    if (!deps.board.lastRefresh) return
    const settings = deps.settings()
    const signals = Object.values(deps.board.lanes).flat().flatMap((section) => section.signals)
    state.available = suggest({ signals, sentryOrg: settings.sentryOrg, sentryProjectForSite: settings.sentryProjectForSite })
    const kept = new Set([...state.available, ...state.open].map((suggestion) => suggestion.id))
    const stale = Object.keys(stored.summaries).filter((id) => !kept.has(id))
    if (stale.length === 0) return
    for (const id of stale) delete stored.summaries[id]
    state.summaries = { ...stored.summaries }
    void persist().catch((error) => (state.problem = toAppError(error)))
  }

  async function learnFolder(cwd: string | null | undefined) {
    if (!cwd || triedFolders.has(cwd)) return
    triedFolders.add(cwd)
    const found = await gitRepo(cwd)
    const repo = githubRepo(found?.remote)
    if (found && repo && stored.folders[repo] !== found.root) {
      stored.folders[repo] = found.root
      state.folders = { ...stored.folders }
      await persist()
    }
  }

  async function setFolder(suggestion: Suggestion, path: string) {
    const { id, action } = suggestion
    try {
      const found = await gitRepo(path.trim())
      const actual = githubRepo(found?.remote)
      if (!found || actual !== action.repo) {
        throw { kind: 'unknown', message: actual ? `That folder is ${actual}, not ${action.repo}` : 'That folder is not a GitHub repository' } satisfies AppError
      }
      stored.folders[action.repo] = found.root
      state.folders = { ...stored.folders }
      await persist()
    } catch (error) {
      state.errors[id] = asError(error)
      return
    }
    delete state.needsFolder[id]
    await run(suggestion)
  }

  async function templates() {
    return syncTemplates(DEFAULT_TEMPLATES)
  }

  function show(suggestion: Suggestion) {
    if (!state.open.some((item) => item.id === suggestion.id)) state.open.unshift(suggestion)
  }

  function close(suggestion: Suggestion) {
    state.open = state.open.filter((item) => item.id !== suggestion.id)
    delete state.errors[suggestion.id]
    delete state.needsFolder[suggestion.id]
  }

  async function run(suggestion: Suggestion) {
    const { id, action } = suggestion
    show(suggestion)
    if (state.busy[id]) return
    state.busy[id] = true
    delete state.errors[id]
    try {
      if (action.kind === 'claude') {
        const folder = stored.folders[action.repo]
        if (!folder) {
          state.needsFolder[id] = true
          return
        }
        const prompt = renderTemplate((await templates())[action.template], action.vars)
        let attachment: string | undefined
        if (action.log) {
          const token = await secretGet(FORGE_TOKEN_KEY)
          if (!token) throw { kind: 'service-not-configured', service: 'Forge', missing: 'add an API token' } satisfies AppError
          attachment = await fetchDeploymentLog(token, deps.settings().forgeOrg, action.log, httpFetch)
        }
        await launchClaude(folder, prompt, attachment, deps.settings().terminal)
      } else {
        const prompt = renderTemplate((await templates())[action.template], action.vars)
        const pullRequest = await pullRequestText(await githubToken(), action.repo, action.number)
        const text = await claudePrint(stored.folders[action.repo], `${prompt}\n${pullRequest}`)
        stored.summaries[id] = { text, at: new Date().toISOString() }
        state.summaries = { ...stored.summaries }
      }
      const since = Date.now() - WEEK_MS
      stored.clicks = [...stored.clicks.filter((click) => Date.parse(click.at) >= since), { rule: suggestion.rule, at: new Date().toISOString() }]
      await persist()
      if (action.kind === 'claude') close(suggestion)
    } catch (error) {
      show(suggestion)
      state.errors[id] = asError(error)
    } finally {
      state.busy[id] = false
    }
  }

  function menuFor(signals: Signal[]): MenuAction[] {
    if (signals.length !== 1) return []
    return state.available
      .filter((suggestion) => suggestion.signalId === signals[0].id)
      .flatMap((suggestion) => [
        ...(state.summaries[suggestion.id] ? [{ text: 'Show Summary', run: () => show(suggestion) }] : []),
        { text: suggestion.label, run: () => run(suggestion) },
      ])
  }

  const actionable = computed(() => new Set(state.available.map((suggestion) => suggestion.signalId)))
  const deploysWithErrors = computed(
    () => new Set(state.available.filter((s) => s.rule === DEPLOY_ERRORS && s.signalId.startsWith('forge:')).map((s) => s.signalId)),
  )

  async function boot() {
    if (!deps.ephemeral) {
      const store = await load('suggestions.json', { defaults: {}, autoSave: false })
      stored = restore(await store.get('state'))
      persist = async () => {
        await store.set('state', stored)
        await store.save()
      }
    }
    state.folders = { ...stored.folders }
    state.summaries = { ...stored.summaries }
    await templates()
    await listen<HookEvent>('agent-event', ({ payload }) => void learnFolder(payload.cwd))
    watch(() => deps.board.lanes, recompute, { deep: true, immediate: true })
  }

  boot().catch((error) => {
    state.problem = toAppError(error)
  })

  return { state, close, setFolder, menuFor, actionable, deploysWithErrors }
}

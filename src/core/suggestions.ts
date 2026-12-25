import type { Signal } from './types'

export interface ForgeLogIds {
  serverId: string
  siteId: string
  deploymentId: string
}

export type SuggestionAction =
  | { kind: 'claude'; template: string; repo: string; vars: Record<string, string>; log?: ForgeLogIds }
  | { kind: 'summarize'; template: string; repo: string; number: string; vars: Record<string, string> }

export interface Suggestion {
  id: string
  rule: string
  signalId: string
  label: string
  title: string
  action: SuggestionAction
}

export interface RuleInput {
  signals: Signal[]
  sentryOrg: string
  sentryProjectForSite: Record<string, string>
}

export const DEPLOY_ERRORS = 'deploy-errors'
export const CORRELATION_WINDOW_MS = 30 * 60_000

const INVESTIGATE = 'Investigate in Claude'
const PULL_REQUEST_RULES: Record<string, { template: string; label: string; title: string }> = {
  'ci-failed': { template: 'ci-failed', label: INVESTIGATE, title: 'Failing checks on' },
  'changes-requested': { template: 'changes-requested', label: 'Address Review in Claude', title: 'Review comments on' },
  conflicting: { template: 'merge-conflicts', label: 'Resolve Conflicts in Claude', title: 'Merge conflicts in' },
}

const str = (value: unknown) => (typeof value === 'string' && value.length > 0 ? value : undefined)

function deployErrors(input: RuleInput): Suggestion[] {
  const errors = input.signals.filter((s) => s.source === 'sentry' && s.kind === 'error-new')
  return input.signals
    .filter((s) => s.source === 'forge' && s.kind === 'deploy-ok')
    .flatMap((deploy) => {
      const project = input.sentryProjectForSite[deploy.project]
      const repo = str(deploy.meta?.repo)
      const start = Date.parse(deploy.at)
      const related = errors.filter((e) => {
        const at = Date.parse(e.at)
        return e.project === project && at >= start && at - start <= CORRELATION_WINDOW_MS
      })
      if (!project || !repo || related.length === 0) return []
      const sha = str(deploy.meta?.sha) ?? str(deploy.meta?.hash) ?? 'unknown'
      const issues = related.map((e) => str(e.meta?.shortId) ?? e.id.replace('sentry:', '')).join(',')
      return [deploy, ...related].map((signal) => ({
        id: `${DEPLOY_ERRORS}:${deploy.id}:${signal.id}`,
        rule: DEPLOY_ERRORS,
        signalId: signal.id,
        label: signal === deploy ? 'Investigate New Errors in Claude' : 'Investigate with the Deploy in Claude',
        title: `Errors after the ${deploy.project} deploy`,
        action: { kind: 'claude' as const, template: DEPLOY_ERRORS, repo, vars: { site: deploy.project, sha, issues, org: input.sentryOrg || 'unknown' } },
      }))
    })
}

function forSignal(s: Signal): Suggestion | undefined {
  const suggestion = (rule: string, label: string, title: string, action: SuggestionAction): Suggestion => ({ id: `${rule}:${s.id}`, rule, signalId: s.id, label, title, action })

  if (s.source === 'forge' && s.kind === 'deploy-failed') {
    const repo = str(s.meta?.repo)
    if (!repo) return undefined
    const ids = { serverId: str(s.meta?.serverId), siteId: str(s.meta?.siteId), deploymentId: str(s.meta?.deploymentId) }
    const log = ids.serverId && ids.siteId && ids.deploymentId ? (ids as ForgeLogIds) : undefined
    return suggestion('deploy-failed', INVESTIGATE, `Failed deploy of ${s.project}`, {
      kind: 'claude',
      template: 'deploy-failed',
      repo,
      vars: { site: s.project, sha: str(s.meta?.sha) ?? 'unknown' },
      log,
    })
  }
  if (s.source !== 'github') return undefined
  if (s.kind === 'ci-main-failed') {
    const branch = str(s.meta?.branch) ?? 'main'
    return suggestion('main-failed', INVESTIGATE, `Red ${branch} in ${s.project}`, {
      kind: 'claude',
      template: 'main-failed',
      repo: s.project,
      vars: { repo: s.project, branch },
    })
  }
  const number = String(s.meta?.number ?? '')
  const vars = { repo: s.project, number }
  if (Object.hasOwn(PULL_REQUEST_RULES, s.kind)) {
    const { template, label, title } = PULL_REQUEST_RULES[s.kind]
    return suggestion(s.kind, label, `${title} ${s.project} #${number}`, { kind: 'claude', template, repo: s.project, vars })
  }
  if (s.meta?.isAgent === true && s.meta.ci === 'SUCCESS' && s.meta.isDraft !== true) {
    return suggestion('agent-pr-ready', 'Summarize (Sends the PR to Claude)', `Summary of ${s.project} #${number}`, {
      kind: 'summarize',
      template: 'pr-summary',
      repo: s.project,
      number,
      vars,
    })
  }
  return undefined
}

export function suggest(input: RuleInput): Suggestion[] {
  return [...deployErrors(input), ...input.signals.flatMap((signal) => forSignal(signal) ?? [])]
}

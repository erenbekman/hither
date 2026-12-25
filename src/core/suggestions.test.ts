import { describe, expect, it } from 'vitest'
import { suggest, type RuleInput } from './suggestions'
import type { Signal } from './types'

const now = new Date('2026-10-14T12:00:00Z')
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString()

const base = (overrides: Partial<Signal>): Signal => ({
  id: 'x',
  source: 'github',
  lane: 'incoming',
  kind: 'pr',
  severity: 'info',
  project: 'acme/api',
  title: 'Title',
  at: minutesAgo(5),
  ...overrides,
})

const input = (signals: Signal[], extra: Partial<RuleInput> = {}): RuleInput => ({
  signals,
  sentryOrg: 'acme',
  sentryProjectForSite: { 'acme.app': 'acme-api' },
  ...extra,
})

const deploy = base({
  id: 'forge:deploy:9',
  source: 'forge',
  lane: 'outgoing',
  kind: 'deploy-ok',
  project: 'acme.app',
  url: 'https://acme.app',
  at: minutesAgo(25),
  meta: { hash: 'abc1234', sha: 'abc1234def', repo: 'eren/acme', serverId: '1', siteId: '2', deploymentId: '9' },
})
const error = (id: string, minutes: number, project = 'acme-api') =>
  base({ id: `sentry:${id}`, source: 'sentry', lane: 'outgoing', kind: 'error-new', project, at: minutesAgo(minutes), url: `https://acme.sentry.io/issues/${id}/`, meta: { shortId: `API-${id}` } })

describe('suggest', () => {
  it('links new errors to the deploy that came right before them, on the rows of both', () => {
    const found = suggest(input([deploy, error('1', 20), error('2', 10), error('3', 30), error('4', 10, 'other')]))
    expect(found.map((s) => [s.rule, s.signalId])).toEqual([
      ['deploy-errors', 'forge:deploy:9'],
      ['deploy-errors', 'sentry:1'],
      ['deploy-errors', 'sentry:2'],
    ])
    expect(new Set(found.map((s) => s.id)).size).toBe(3)
    for (const { action } of found) {
      expect(action).toEqual({
        kind: 'claude',
        template: 'deploy-errors',
        repo: 'eren/acme',
        vars: { site: 'acme.app', sha: 'abc1234def', issues: 'API-1,API-2', org: 'acme' },
      })
    }
  })

  it('does not correlate a site without a linked Sentry project', () => {
    expect(suggest(input([deploy, error('1', 20)], { sentryProjectForSite: {} }))).toEqual([])
  })

  it('asks Claude about a failed deploy with the ids to fetch its log', () => {
    const [found] = suggest(input([{ ...deploy, kind: 'deploy-failed' }]))
    expect(found.action).toEqual({
      kind: 'claude',
      template: 'deploy-failed',
      repo: 'eren/acme',
      vars: { site: 'acme.app', sha: 'abc1234def' },
      log: { serverId: '1', siteId: '2', deploymentId: '9' },
    })
  })

  it('offers nothing for a deploy without a known repository', () => {
    expect(suggest(input([{ ...deploy, kind: 'deploy-failed', meta: { ...deploy.meta, repo: undefined } }]))).toEqual([])
  })

  it('offers one action on red builds, review comments, conflicts and ready agent PRs, with ids only', () => {
    const found = suggest(
      input([
        base({ id: 'main', lane: 'outgoing', kind: 'ci-main-failed', meta: { branch: 'main' } }),
        base({ id: 'ci:a', lane: 'outgoing', kind: 'ci-failed', meta: { number: 42 } }),
        base({ id: 'b', kind: 'changes-requested', meta: { number: 43 } }),
        base({ id: 'd', kind: 'conflicting', meta: { number: 45, isAgent: true, ci: 'SUCCESS' } }),
        base({ id: 'c', meta: { number: 44, isAgent: true, ci: 'SUCCESS' } }),
      ]),
    )
    expect(found.map((s) => [s.signalId, s.action.kind, s.action.template, s.action.vars])).toEqual([
      ['main', 'claude', 'main-failed', { repo: 'acme/api', branch: 'main' }],
      ['ci:a', 'claude', 'ci-failed', { repo: 'acme/api', number: '42' }],
      ['b', 'claude', 'changes-requested', { repo: 'acme/api', number: '43' }],
      ['d', 'claude', 'merge-conflicts', { repo: 'acme/api', number: '45' }],
      ['c', 'summarize', 'pr-summary', { repo: 'acme/api', number: '44' }],
    ])
  })

  it('offers nothing on other rows, nor on agent PRs that are drafts or not green', () => {
    expect(
      suggest(
        input([
          base({ meta: { number: 1 } }),
          base({ meta: { number: 2, isAgent: true, ci: 'PENDING' } }),
          base({ meta: { number: 3, isAgent: true, ci: 'SUCCESS', isDraft: true } }),
          base({ source: 'claude-code', lane: 'agents', kind: 'agent-waiting' }),
        ]),
      ),
    ).toEqual([])
  })
})

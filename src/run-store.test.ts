import type { RunRecord, RunStore } from './run-store'

import process from 'node:process'

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createDatabase } from './db'
import { ensureRunSchema, MemoryRunStore, PostgresRunStore, toIso } from './run-store'

const now = Date.now()
const minutesAgo = (m: number) => new Date(now - m * 60_000).toISOString()

let sequence = 0
function makeRun(overrides: Partial<RunRecord> & Pick<RunRecord, 'repository'>): RunRecord {
  sequence += 1
  return {
    conclusion: 'success',
    errorCount: 0,
    findings: [],
    finishedAt: minutesAgo(1),
    headSha: `sha${sequence}`,
    host: 'github',
    id: `run-${sequence}`,
    ownerLogin: overrides.repository.split('/')[0]!,
    pull: { baseRef: 'main', number: 1 },
    startedAt: minutesAgo(sequence),
    status: 'completed',
    title: 'No findings',
    usage: { inputTokens: 100, outputTokens: 10 },
    warningCount: 0,
    ...overrides,
  }
}

function suite(name: string, create: () => Promise<RunStore>) {
  describe(name, () => {
    let store: RunStore

    beforeEach(async () => {
      store = await create()
      sequence = 0
    })

    it('saves, updates and reads back a run', async () => {
      const run = makeRun({ repository: 'acme/api', status: 'in_progress' })
      await store.save(run)
      await store.save({ ...run, errorCount: 1, findings: [{ line: 3, message: 'm', path: 'a.ts', ruleId: 'js/x', severity: 'error' }], status: 'completed' })

      const loaded = await store.get(run.id)
      expect(loaded?.status).toBe('completed')
      expect(loaded?.findings).toHaveLength(1)
      expect(loaded?.pull.baseRef).toBe('main')
      expect(loaded?.usage).toEqual({ inputTokens: 100, outputTokens: 10 })
    })

    it('only lists runs of allowed repositories, newest first, paginated', async () => {
      await store.save(makeRun({ repository: 'acme/api' }))
      await store.save(makeRun({ repository: 'acme/web' }))
      await store.save(makeRun({ repository: 'acme/api' }))
      await store.save(makeRun({ repository: 'other/secret' }))

      const page = await store.list({ host: 'github', limit: 1, offset: 0, repositories: ['acme/api', 'acme/web'] })
      expect(page.total).toBe(3)
      expect(page.runs.map(r => r.id)).toEqual(['run-1'])

      const all = await store.list({ host: 'github', limit: 10, offset: 0, repositories: ['acme/api', 'acme/web'] })
      expect(all.runs.map(r => r.id)).toEqual(['run-1', 'run-2', 'run-3'])
      expect(all.runs.some(r => r.repository === 'other/secret')).toBe(false)
    })

    it('groups runs by pull request with the latest run first', async () => {
      await store.save(makeRun({ pull: { baseRef: 'main', number: 7, title: 'Newest push' }, repository: 'acme/api' }))
      await store.save(makeRun({ pull: { baseRef: 'main', number: 7, title: 'Older push' }, repository: 'acme/api' }))
      await store.save(makeRun({ pull: { baseRef: 'main', number: 8 }, repository: 'acme/api' }))

      const { pulls, total } = await store.listPulls('github', 'acme/api', 10, 0)
      expect(total).toBe(2)
      expect(pulls.map(p => [p.pull.number, p.runCount])).toEqual([[7, 2], [8, 1]])
      expect(pulls[0]?.latest.pull.title).toBe('Newest push')

      const pull = await store.getPull('github', 'acme/api', 7)
      expect(pull?.runCount).toBe(2)
      expect(pull?.latest.id).toBe('run-1')
    })

    it('aggregates problem rate, tokens and top rules, excluding skipped runs from the rate', async () => {
      const finding = (ruleId: string, severity: 'error' | 'warn') => ({ line: 1, message: 'm', path: 'a.ts', ruleId, severity })
      await store.save(makeRun({ errorCount: 1, findings: [finding('js/a', 'error')], repository: 'acme/api', warningCount: 0 }))
      await store.save(makeRun({ findings: [finding('js/a', 'warn'), finding('js/b', 'warn')], repository: 'acme/web', warningCount: 2 }))
      await store.save(makeRun({ repository: 'acme/api' }))
      await store.save(makeRun({ repository: 'acme/api', skipReason: 'no-config', usage: undefined }))
      await store.save(makeRun({ error: 'boom', repository: 'acme/api', status: 'failed' }))
      await store.save(makeRun({ repository: 'acme/api', startedAt: new Date(now - 40 * 86_400_000).toISOString() }))

      const stats = await store.stats({ host: 'github', repositories: ['acme/api', 'acme/web'], since: new Date(now - 30 * 86_400_000) })
      expect(stats.runs).toBe(5)
      expect(stats.lintedRuns).toBe(3)
      expect(stats.problemRuns).toBe(2)
      expect(stats.errorRuns).toBe(1)
      expect(stats.failedRuns).toBe(1)
      expect(stats.findings).toBe(3)
      expect(stats.inputTokens).toBe(400)
      expect(stats.topRules).toEqual([
        { count: 2, errors: 1, repositories: 2, ruleId: 'js/a', warnings: 1 },
        { count: 1, errors: 0, repositories: 1, ruleId: 'js/b', warnings: 1 },
      ])
      expect(stats.daily.length).toBeGreaterThanOrEqual(30)
      expect(stats.daily.reduce((sum, d) => sum + d.lintedRuns, 0)).toBe(3)

      const activity = await store.repoActivity({ host: 'github', repositories: ['acme/api', 'acme/web'], since: new Date(now - 30 * 86_400_000) })
      expect(activity.get('acme/api')).toMatchObject({ lintedRuns: 2, problemRuns: 1, runs: 4 })
      expect(activity.get('acme/api')?.lastRun?.id).toBe('run-1')
    })
  })
}

suite('MemoryRunStore', async () => new MemoryRunStore())

// Runs against a real database when one is provided, e.g. a throwaway container:
// PG_TEST_URL=postgres://postgres:postgres@localhost:55499/postgres pnpm test:run
// Uses the drizzle-wrapped client from `createDatabase`, as production does:
// drizzle swaps the date serializers and parsers on the shared connection.
const pgUrl = process.env.PG_TEST_URL
if (pgUrl) {
  const { sql } = createDatabase(pgUrl)
  beforeAll(async () => {
    await ensureRunSchema(sql)
  })
  afterAll(async () => {
    await sql.end()
  })
  suite('PostgresRunStore', async () => {
    await sql`TRUNCATE runs CASCADE`
    return new PostgresRunStore(sql)
  })
}

describe('toIso', () => {
  it('accepts Dates, ISO strings and Postgres timestamptz text', () => {
    expect(toIso(new Date('2026-12-24T23:02:47.707Z'))).toBe('2026-12-24T23:02:47.707Z')
    expect(toIso('2026-12-24T23:02:47.707Z')).toBe('2026-12-24T23:02:47.707Z')
    expect(toIso('2026-12-24 23:02:47.707+00')).toBe('2026-12-24T23:02:47.707Z')
    expect(toIso('2026-12-25 07:02:47.707+08')).toBe('2026-12-24T23:02:47.707Z')
    expect(toIso('2026-12-25 04:32:47.707+05:30')).toBe('2026-12-24T23:02:47.707Z')
    expect(() => toIso('not a date')).toThrow(TypeError)
  })
})

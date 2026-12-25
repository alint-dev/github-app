import type { Sql } from 'postgres'

import type { Conclusion, Finding } from './findings'

export interface DailyBucket {
  /** UTC day, `YYYY-MM-DD`. */
  date: string
  errorRuns: number
  inputTokens: number
  lintedRuns: number
  outputTokens: number
  problemRuns: number
}

/** Code host a run belongs to. Only GitHub is implemented; the column keeps room for GitLab. */
export type Host = 'github'

export interface PullInfo {
  author?: string
  baseRef: string
  headRef?: string
  number: number
  title?: string
}

export interface PullSummary {
  latest: RunRecord
  pull: PullInfo
  repository: string
  runCount: number
}

export interface RepoActivity {
  activeRuns: number
  inputTokens: number
  lastRun?: Pick<RunRecord, 'conclusion' | 'id' | 'startedAt' | 'status'>
  lintedRuns: number
  outputTokens: number
  problemRuns: number
  repository: string
  runs: number
}

export interface RuleCount {
  count: number
  errors: number
  repositories: number
  ruleId: string
  warnings: number
}

export interface RunListFilter {
  host: Host
  limit: number
  offset: number
  pullNumber?: number
  /** Repositories the caller may see. Runs outside this set are never returned. */
  repositories: readonly string[]
}

export interface RunPage {
  runs: RunRecord[]
  total: number
}

export interface RunRecord {
  conclusion?: Conclusion
  error?: string
  errorCount: number
  findings: Finding[]
  finishedAt?: string
  headSha: string
  host: Host
  id: string
  ownerLogin: string
  pull: PullInfo
  repository: string
  /** Set when the run finished without linting (disabled, no provider, no config). */
  skipReason?: string
  startedAt: string
  status: RunStatus
  title: string
  usage?: RunUsage
  warningCount: number
}

export type RunStatus = 'completed' | 'failed' | 'in_progress' | 'superseded'

export interface RunStore {
  get: (id: string) => Promise<RunRecord | undefined>
  getPull: (host: Host, repository: string, pullNumber: number) => Promise<PullSummary | undefined>
  list: (filter: RunListFilter) => Promise<RunPage>
  listPulls: (host: Host, repository: string, limit: number, offset: number) => Promise<{ pulls: PullSummary[], total: number }>
  repoActivity: (query: StatsQuery) => Promise<Map<string, RepoActivity>>
  save: (run: RunRecord) => Promise<void>
  stats: (query: StatsQuery) => Promise<ScopeStats>
}

export interface RunUsage {
  cachedRules?: number
  inputTokens: number
  outputTokens: number
  ruleRuns?: number
}

export interface ScopeStats {
  daily: DailyBucket[]
  errorRuns: number
  failedRuns: number
  findings: number
  inputTokens: number
  /** Completed runs that actually linted (skipped runs excluded). */
  lintedRuns: number
  outputTokens: number
  /** Linted runs with at least one finding. */
  problemRuns: number
  runs: number
  topRules: RuleCount[]
}

export interface StatsQuery {
  host: Host
  repositories: readonly string[]
  since: Date
  /** Max rules in `topRules`. */
  topRules?: number
}

const dayMs = 24 * 60 * 60 * 1000

interface RunRow {
  base_ref: string
  cached_rules: null | number
  conclusion: Conclusion | null
  error: null | string
  error_count: number
  findings_json: string
  finished_at: Date | null | string
  head_ref: null | string
  head_sha: string
  host: Host
  id: string
  input_tokens: null | number
  output_tokens: null | number
  owner_login: string
  pull_author: null | string
  pull_number: number
  pull_title: null | string
  repo_full_name: string
  rule_runs: null | number
  skip_reason: null | string
  started_at: Date | string
  status: RunStatus
  title: string
  warning_count: number
}

/** In-memory store for local use without `DATABASE_URL`. Keeps the newest `capacity` runs. */
export class MemoryRunStore implements RunStore {
  private readonly runs: RunRecord[] = []

  constructor(private readonly capacity = 5000) {}

  async get(id: string): Promise<RunRecord | undefined> {
    return this.runs.find(run => run.id === id)
  }

  async getPull(host: Host, repository: string, pullNumber: number): Promise<PullSummary | undefined> {
    return this.groupPulls(host, repository).find(p => p.pull.number === pullNumber)
  }

  async list(filter: RunListFilter): Promise<RunPage> {
    const allowed = new Set(filter.repositories)
    const matched = this.runs.filter(run => run.host === filter.host
      && allowed.has(run.repository)
      && (filter.pullNumber === undefined || run.pull.number === filter.pullNumber))
    return { runs: matched.slice(filter.offset, filter.offset + filter.limit), total: matched.length }
  }

  async listPulls(host: Host, repository: string, limit: number, offset: number): Promise<{ pulls: PullSummary[], total: number }> {
    const pulls = this.groupPulls(host, repository)
    return { pulls: pulls.slice(offset, offset + limit), total: pulls.length }
  }

  async repoActivity(query: StatsQuery): Promise<Map<string, RepoActivity>> {
    const map = new Map<string, RepoActivity>()
    for (const run of this.inScope(query)) {
      const entry = map.get(run.repository) ?? {
        activeRuns: 0,
        inputTokens: 0,
        lintedRuns: 0,
        outputTokens: 0,
        problemRuns: 0,
        repository: run.repository,
        runs: 0,
      }
      entry.runs += 1
      entry.inputTokens += run.usage?.inputTokens ?? 0
      entry.outputTokens += run.usage?.outputTokens ?? 0
      if (run.status === 'in_progress')
        entry.activeRuns += 1
      if (isLinted(run)) {
        entry.lintedRuns += 1
        if (run.errorCount + run.warningCount > 0)
          entry.problemRuns += 1
      }
      // Runs are kept newest first, so the first one seen is the latest.
      entry.lastRun ??= { conclusion: run.conclusion, id: run.id, startedAt: run.startedAt, status: run.status }
      map.set(run.repository, entry)
    }
    return map
  }

  async save(run: RunRecord): Promise<void> {
    const index = this.runs.findIndex(entry => entry.id === run.id)
    if (index !== -1) {
      this.runs[index] = structuredClone(run)
      return
    }
    this.runs.unshift(structuredClone(run))
    this.runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    if (this.runs.length > this.capacity)
      this.runs.length = this.capacity
  }

  async stats(query: StatsQuery): Promise<ScopeStats> {
    const daily = emptyDaily(query.since)
    const byDate = new Map(daily.map(d => [d.date, d]))
    const rules = new Map<string, RuleCount & { repoSet: Set<string> }>()
    const stats: ScopeStats = { daily, errorRuns: 0, failedRuns: 0, findings: 0, inputTokens: 0, lintedRuns: 0, outputTokens: 0, problemRuns: 0, runs: 0, topRules: [] }

    for (const run of this.inScope(query)) {
      stats.runs += 1
      const bucket = byDate.get(run.startedAt.slice(0, 10))
      const input = run.usage?.inputTokens ?? 0
      const output = run.usage?.outputTokens ?? 0
      stats.inputTokens += input
      stats.outputTokens += output
      if (bucket) {
        bucket.inputTokens += input
        bucket.outputTokens += output
      }
      if (run.status === 'failed')
        stats.failedRuns += 1
      if (!isLinted(run))
        continue

      stats.lintedRuns += 1
      stats.findings += run.errorCount + run.warningCount
      const problem = run.errorCount + run.warningCount > 0
      if (problem)
        stats.problemRuns += 1
      if (run.errorCount > 0)
        stats.errorRuns += 1
      if (bucket) {
        bucket.lintedRuns += 1
        if (problem)
          bucket.problemRuns += 1
        if (run.errorCount > 0)
          bucket.errorRuns += 1
      }

      for (const finding of run.findings) {
        const rule = rules.get(finding.ruleId) ?? { count: 0, errors: 0, repoSet: new Set(), repositories: 0, ruleId: finding.ruleId, warnings: 0 }
        rule.count += 1
        if (finding.severity === 'error')
          rule.errors += 1
        else rule.warnings += 1
        rule.repoSet.add(run.repository)
        rules.set(finding.ruleId, rule)
      }
    }

    stats.topRules = [...rules.values()]
      .map(({ repoSet, ...rule }) => ({ ...rule, repositories: repoSet.size }))
      .sort((a, b) => b.count - a.count || a.ruleId.localeCompare(b.ruleId))
      .slice(0, query.topRules ?? 8)
    return stats
  }

  private groupPulls(host: Host, repository: string): PullSummary[] {
    const pulls = new Map<number, PullSummary>()
    for (const run of this.runs) {
      if (run.host !== host || run.repository !== repository)
        continue
      const existing = pulls.get(run.pull.number)
      if (existing)
        existing.runCount += 1
      else pulls.set(run.pull.number, { latest: run, pull: run.pull, repository, runCount: 1 })
    }
    return [...pulls.values()]
  }

  private inScope(query: StatsQuery): RunRecord[] {
    const allowed = new Set(query.repositories)
    const since = query.since.toISOString()
    return this.runs.filter(run => run.host === query.host && allowed.has(run.repository) && run.startedAt >= since)
  }
}

export class PostgresRunStore implements RunStore {
  constructor(private readonly sql: Sql) {}

  async get(id: string): Promise<RunRecord | undefined> {
    const rows = await this.sql<RunRow[]>`SELECT * FROM runs WHERE id = ${id}`
    return rows[0] ? fromRow(rows[0]) : undefined
  }

  async getPull(host: Host, repository: string, pullNumber: number): Promise<PullSummary | undefined> {
    const rows = await this.sql<(RunRow & { run_count: number })[]>`
      SELECT *, COUNT(*) OVER ()::int AS run_count FROM runs
      WHERE host = ${host} AND repo_full_name = ${repository} AND pull_number = ${pullNumber}
      ORDER BY started_at DESC
      LIMIT 1
    `
    const row = rows[0]
    if (!row)
      return undefined
    const latest = fromRow(row)
    return { latest, pull: latest.pull, repository, runCount: row.run_count }
  }

  async list(filter: RunListFilter): Promise<RunPage> {
    if (filter.repositories.length === 0)
      return { runs: [], total: 0 }
    const pull = filter.pullNumber === undefined ? this.sql`` : this.sql`AND pull_number = ${filter.pullNumber}`
    const rows = await this.sql<(RunRow & { total: number })[]>`
      SELECT *, COUNT(*) OVER ()::int AS total FROM runs
      WHERE host = ${filter.host} AND repo_full_name IN ${this.sql(filter.repositories)} ${pull}
      ORDER BY started_at DESC
      LIMIT ${filter.limit} OFFSET ${filter.offset}
    `
    if (rows.length === 0 && filter.offset > 0) {
      const [count] = await this.sql<{ total: number }[]>`
        SELECT COUNT(*)::int AS total FROM runs
        WHERE host = ${filter.host} AND repo_full_name IN ${this.sql(filter.repositories)} ${pull}
      `
      return { runs: [], total: count?.total ?? 0 }
    }
    return { runs: rows.map(fromRow), total: rows[0]?.total ?? 0 }
  }

  async listPulls(host: Host, repository: string, limit: number, offset: number): Promise<{ pulls: PullSummary[], total: number }> {
    const rows = await this.sql<(RunRow & { run_count: number, total: number })[]>`
      SELECT *, COUNT(*) OVER ()::int AS total FROM (
        SELECT DISTINCT ON (pull_number) *, COUNT(*) OVER (PARTITION BY pull_number)::int AS run_count
        FROM runs
        WHERE host = ${host} AND repo_full_name = ${repository}
        ORDER BY pull_number, started_at DESC
      ) latest
      ORDER BY started_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `
    return {
      pulls: rows.map((row) => {
        const latest = fromRow(row)
        return { latest, pull: latest.pull, repository, runCount: row.run_count }
      }),
      total: rows[0]?.total ?? 0,
    }
  }

  async repoActivity(query: StatsQuery): Promise<Map<string, RepoActivity>> {
    const map = new Map<string, RepoActivity>()
    if (query.repositories.length === 0)
      return map
    const rows = await this.sql<{
      active_runs: number
      input_tokens: number
      last_conclusion: Conclusion | null
      last_id: string
      last_started_at: Date | string
      last_status: RunStatus
      linted_runs: number
      output_tokens: number
      problem_runs: number
      repo_full_name: string
      runs: number
    }[]>`
      SELECT
        repo_full_name,
        COUNT(*)::int AS runs,
        COUNT(*) FILTER (WHERE status = 'in_progress')::int AS active_runs,
        COUNT(*) FILTER (WHERE status = 'completed' AND skip_reason IS NULL)::int AS linted_runs,
        COUNT(*) FILTER (WHERE status = 'completed' AND skip_reason IS NULL AND error_count + warning_count > 0)::int AS problem_runs,
        COALESCE(SUM(input_tokens), 0)::bigint::float8 AS input_tokens,
        COALESCE(SUM(output_tokens), 0)::bigint::float8 AS output_tokens,
        (ARRAY_AGG(id ORDER BY started_at DESC))[1] AS last_id,
        (ARRAY_AGG(status ORDER BY started_at DESC))[1] AS last_status,
        (ARRAY_AGG(conclusion ORDER BY started_at DESC))[1] AS last_conclusion,
        MAX(started_at) AS last_started_at
      FROM runs
      WHERE host = ${query.host} AND repo_full_name IN ${this.sql(query.repositories)} AND started_at >= ${query.since.toISOString()}
      GROUP BY repo_full_name
    `
    for (const row of rows) {
      map.set(row.repo_full_name, {
        activeRuns: row.active_runs,
        inputTokens: row.input_tokens,
        lastRun: {
          conclusion: row.last_conclusion ?? undefined,
          id: row.last_id,
          startedAt: toIso(row.last_started_at),
          status: row.last_status,
        },
        lintedRuns: row.linted_runs,
        outputTokens: row.output_tokens,
        problemRuns: row.problem_runs,
        repository: row.repo_full_name,
        runs: row.runs,
      })
    }
    return map
  }

  async save(run: RunRecord): Promise<void> {
    const values = {
      base_ref: run.pull.baseRef,
      cached_rules: run.usage?.cachedRules ?? null,
      conclusion: run.conclusion ?? null,
      error: run.error ?? null,
      error_count: run.errorCount,
      findings_json: JSON.stringify(run.findings),
      finished_at: run.finishedAt ? toIso(run.finishedAt) : null,
      head_ref: run.pull.headRef ?? null,
      head_sha: run.headSha,
      host: run.host,
      id: run.id,
      input_tokens: run.usage?.inputTokens ?? null,
      output_tokens: run.usage?.outputTokens ?? null,
      owner_login: run.ownerLogin,
      pull_author: run.pull.author ?? null,
      pull_number: run.pull.number,
      pull_title: run.pull.title ?? null,
      repo_full_name: run.repository,
      rule_runs: run.usage?.ruleRuns ?? null,
      skip_reason: run.skipReason ?? null,
      started_at: toIso(run.startedAt),
      status: run.status,
      title: run.title,
      warning_count: run.warningCount,
    }
    const columns = Object.keys(values) as (keyof typeof values)[]
    const updates = columns.filter(c => c !== 'id')

    await this.sql.begin(async (tx) => {
      await tx`
        INSERT INTO runs ${tx(values, columns)}
        ON CONFLICT (id) DO UPDATE SET ${tx(Object.fromEntries(updates.map(c => [c, values[c]])), updates)}
      `
      await tx`DELETE FROM run_findings WHERE run_id = ${run.id}`
      if (run.findings.length > 0) {
        await tx`INSERT INTO run_findings ${tx(run.findings.map(f => ({
          host: run.host,
          repo_full_name: run.repository,
          rule_id: f.ruleId,
          run_id: run.id,
          severity: f.severity,
          started_at: toIso(run.startedAt),
        })))}`
      }
    })
  }

  async stats(query: StatsQuery): Promise<ScopeStats> {
    const daily = emptyDaily(query.since)
    const empty: ScopeStats = { daily, errorRuns: 0, failedRuns: 0, findings: 0, inputTokens: 0, lintedRuns: 0, outputTokens: 0, problemRuns: 0, runs: 0, topRules: [] }
    if (query.repositories.length === 0)
      return empty

    const scope = this.sql`host = ${query.host} AND repo_full_name IN ${this.sql(query.repositories)} AND started_at >= ${query.since.toISOString()}`
    const linted = this.sql`status = 'completed' AND skip_reason IS NULL`

    const [days, rules] = await Promise.all([
      this.sql<{
        day: string
        error_runs: number
        failed_runs: number
        findings: number
        input_tokens: number
        linted_runs: number
        output_tokens: number
        problem_runs: number
        runs: number
      }[]>`
        SELECT
          to_char(started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
          COUNT(*)::int AS runs,
          COUNT(*) FILTER (WHERE status = 'failed')::int AS failed_runs,
          COUNT(*) FILTER (WHERE ${linted})::int AS linted_runs,
          COUNT(*) FILTER (WHERE ${linted} AND error_count + warning_count > 0)::int AS problem_runs,
          COUNT(*) FILTER (WHERE ${linted} AND error_count > 0)::int AS error_runs,
          COALESCE(SUM(error_count + warning_count) FILTER (WHERE ${linted}), 0)::int AS findings,
          COALESCE(SUM(input_tokens), 0)::bigint::float8 AS input_tokens,
          COALESCE(SUM(output_tokens), 0)::bigint::float8 AS output_tokens
        FROM runs WHERE ${scope}
        GROUP BY day
      `,
      this.sql<{ count: number, errors: number, repositories: number, rule_id: string, warnings: number }[]>`
        SELECT
          rule_id,
          COUNT(*)::int AS count,
          COUNT(*) FILTER (WHERE severity = 'error')::int AS errors,
          COUNT(*) FILTER (WHERE severity <> 'error')::int AS warnings,
          COUNT(DISTINCT repo_full_name)::int AS repositories
        FROM run_findings WHERE ${scope}
        GROUP BY rule_id
        ORDER BY count DESC, rule_id
        LIMIT ${query.topRules ?? 8}
      `,
    ])

    const byDate = new Map(daily.map(d => [d.date, d]))
    for (const day of days) {
      empty.runs += day.runs
      empty.failedRuns += day.failed_runs
      empty.lintedRuns += day.linted_runs
      empty.problemRuns += day.problem_runs
      empty.errorRuns += day.error_runs
      empty.findings += day.findings
      empty.inputTokens += day.input_tokens
      empty.outputTokens += day.output_tokens
      const bucket = byDate.get(day.day)
      if (bucket) {
        bucket.lintedRuns = day.linted_runs
        bucket.problemRuns = day.problem_runs
        bucket.errorRuns = day.error_runs
        bucket.inputTokens = day.input_tokens
        bucket.outputTokens = day.output_tokens
      }
    }
    empty.topRules = rules.map(r => ({ count: r.count, errors: r.errors, repositories: r.repositories, ruleId: r.rule_id, warnings: r.warnings }))
    return empty
  }
}

export function countSeverities(findings: readonly Finding[]): { errorCount: number, warningCount: number } {
  const errorCount = findings.filter(f => f.severity === 'error').length
  return { errorCount, warningCount: findings.length - errorCount }
}

/** Every UTC day from `since` to today, so charts have no gaps. */
export function emptyDaily(since: Date, now = new Date()): DailyBucket[] {
  const days: DailyBucket[] = []
  const start = Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), since.getUTCDate())
  for (let t = start; t <= now.getTime(); t += dayMs) {
    days.push({ date: new Date(t).toISOString().slice(0, 10), errorRuns: 0, inputTokens: 0, lintedRuns: 0, outputTokens: 0, problemRuns: 0 })
  }
  return days
}

export async function ensureRunSchema(sql: Sql): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      host TEXT NOT NULL DEFAULT 'github',
      owner_login TEXT NOT NULL,
      repo_full_name TEXT NOT NULL,
      pull_number INTEGER NOT NULL,
      pull_title TEXT,
      pull_author TEXT,
      head_ref TEXT,
      base_ref TEXT NOT NULL,
      head_sha TEXT NOT NULL,
      status TEXT NOT NULL,
      conclusion TEXT,
      title TEXT NOT NULL,
      error TEXT,
      skip_reason TEXT,
      started_at TIMESTAMPTZ NOT NULL,
      finished_at TIMESTAMPTZ,
      input_tokens INTEGER,
      output_tokens INTEGER,
      rule_runs INTEGER,
      cached_rules INTEGER,
      error_count INTEGER NOT NULL DEFAULT 0,
      warning_count INTEGER NOT NULL DEFAULT 0,
      findings_json TEXT NOT NULL DEFAULT '[]'
    )
  `
  await sql`CREATE INDEX IF NOT EXISTS runs_repo_started_idx ON runs (host, repo_full_name, started_at DESC)`
  await sql`CREATE INDEX IF NOT EXISTS runs_repo_pull_idx ON runs (host, repo_full_name, pull_number, started_at DESC)`
  await sql`
    CREATE TABLE IF NOT EXISTS run_findings (
      run_id TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
      host TEXT NOT NULL,
      repo_full_name TEXT NOT NULL,
      rule_id TEXT NOT NULL,
      severity TEXT NOT NULL,
      started_at TIMESTAMPTZ NOT NULL
    )
  `
  await sql`CREATE INDEX IF NOT EXISTS run_findings_scope_idx ON run_findings (host, repo_full_name, started_at)`
  await sql`CREATE INDEX IF NOT EXISTS run_findings_run_idx ON run_findings (run_id)`
}

export function isLinted(run: Pick<RunRecord, 'skipReason' | 'status'>): boolean {
  return run.status === 'completed' && !run.skipReason
}

/**
 * Timestamps cross the driver as ISO strings. The connection is shared with
 * drizzle, which replaces postgres-js's date serializers and parsers, so a
 * `Date` parameter is rejected and `timestamptz` columns come back as text
 * such as `2026-12-24 23:02:47.707+00`.
 */
export function toIso(value: Date | string): string {
  if (value instanceof Date)
    return value.toISOString()
  const normalized = value.includes('T') ? value : value.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00')
  const date = new Date(normalized)
  if (Number.isNaN(date.getTime()))
    throw new TypeError(`Unrecognized timestamp: ${value}`)
  return date.toISOString()
}

function fromRow(row: RunRow): RunRecord {
  const usage: RunUsage | undefined = row.input_tokens === null
    ? undefined
    : {
        cachedRules: row.cached_rules ?? undefined,
        inputTokens: row.input_tokens,
        outputTokens: row.output_tokens ?? 0,
        ruleRuns: row.rule_runs ?? undefined,
      }
  return {
    conclusion: row.conclusion ?? undefined,
    error: row.error ?? undefined,
    errorCount: row.error_count,
    findings: JSON.parse(row.findings_json) as Finding[],
    finishedAt: row.finished_at === null ? undefined : toIso(row.finished_at),
    headSha: row.head_sha,
    host: row.host,
    id: row.id,
    ownerLogin: row.owner_login,
    pull: {
      author: row.pull_author ?? undefined,
      baseRef: row.base_ref,
      headRef: row.head_ref ?? undefined,
      number: row.pull_number,
      title: row.pull_title ?? undefined,
    },
    repository: row.repo_full_name,
    skipReason: row.skip_reason ?? undefined,
    startedAt: toIso(row.started_at),
    status: row.status,
    title: row.title,
    usage,
    warningCount: row.warning_count,
  }
}

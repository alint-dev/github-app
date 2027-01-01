import type { Context, Hono } from 'hono'

import type { AccessProvider, OwnerAccess, RepoAccess, UserAccess } from './access'
import type { AppConfig } from './config'
import type { ProviderStore, RepoProviderView } from './provider-store'
import type { Host, RepoActivity, RunRecord, RunStore } from './run-store'
import type { SessionData } from './session'

import { deleteCookie, getCookie } from 'hono/cookie'
import { array, boolean, nullable, object, optional, parse, string } from 'valibot'

import { findOwner, findRepo } from './access'
import { runPath } from './runner'
import { unsealSession } from './session'

export const sessionCookieName = 'alint_session'

const hosts = new Set<Host>(['github'])
const windowDays = new Set([7, 30, 90])

const modelEntrySchema = object({
  aliases: array(string()),
  capabilities: array(string()),
  id: string(),
})

const ownerProviderInputSchema = object({
  apiKey: optional(nullable(string())),
  endpoint: optional(nullable(string())),
  models: optional(nullable(array(modelEntrySchema))),
  providerConfig: optional(nullable(string())),
})

const repoProviderInputSchema = object({
  allowForkOidc: optional(boolean()),
  apiKey: optional(nullable(string())),
  enabled: optional(boolean()),
  endpoint: optional(nullable(string())),
  models: optional(nullable(array(modelEntrySchema))),
  providerConfig: optional(nullable(string())),
  useUserDefault: optional(boolean()),
})

export interface DashboardApiDeps {
  access?: AccessProvider
  config: AppConfig
  installUrl?: string
  providerStore: ProviderStore
  resolveInstallUrl?: () => Promise<null | string | undefined>
  runStore: RunStore
}

type RepoSort = 'activity' | 'name' | 'problems' | 'usage'

type RunSummary = Omit<RunRecord, 'findings'>

/**
 * Owner- and repository-scoped dashboard API. Paths carry the host so a
 * GitLab adapter can add nested namespaces later; repository paths are
 * passed URL-encoded (`owner%2Frepo`), as the GitLab API does for projects.
 */
export function registerDashboardApi(app: Hono, deps: DashboardApiDeps): void {
  const { access, config, providerStore, runStore } = deps

  const baseUrl = (c: Context) => config.appBaseUrl ?? new URL(c.req.url).origin

  /** Resolves session + access, or produces the error response. */
  const authorize = async (c: Context): Promise<Response | { access: UserAccess, session: SessionData }> => {
    if (!access || !config.sessionSecret)
      return c.json({ error: 'GitHub OAuth is not configured.' }, 503)
    const session = unsealSession(getCookie(c, sessionCookieName), config.sessionSecret)
    if (!session)
      return c.json({ error: 'Unauthorized' }, 401)
    try {
      return { access: await access.resolve(session, { refresh: c.req.query('refresh') === '1' }), session }
    }
    catch {
      deleteCookie(c, sessionCookieName, { path: '/' })
      return c.json({ error: 'Session expired' }, 401)
    }
  }

  const scopeOwner = async (c: Context) => {
    const auth = await authorize(c)
    if (auth instanceof Response)
      return auth
    if (!hosts.has(c.req.param('host') as Host))
      return c.json({ error: 'Unknown host.' }, 404)
    const owner = findOwner(auth.access, c.req.param('owner') ?? '')
    if (!owner)
      return c.json({ error: 'Owner not found or the app is not installed there.' }, 404)
    return { ...auth, host: 'github' as Host, owner }
  }

  const scopeRepo = async (c: Context) => {
    const auth = await authorize(c)
    if (auth instanceof Response)
      return auth
    if (!hosts.has(c.req.param('host') as Host))
      return c.json({ error: 'Unknown host.' }, 404)
    const [ownerLogin = '', name = ''] = (c.req.param('repo') ?? '').split('/')
    const owner = findOwner(auth.access, ownerLogin)
    const repo = owner && findRepo(owner, name)
    if (!owner || !repo)
      return c.json({ error: 'Repository not found or the app cannot access it.' }, 404)
    return { ...auth, host: 'github' as Host, owner, repo }
  }

  const ownerSummary = (owner: OwnerAccess) => ({
    avatarUrl: owner.avatarUrl,
    installationUrl: owner.installationUrl,
    login: owner.login,
    repositoryCount: owner.repositories.length,
    type: owner.type,
  })

  app.get('/api/me', async (c) => {
    const auth = await authorize(c)
    if (auth instanceof Response)
      return auth
    const installUrl = deps.resolveInstallUrl ? await deps.resolveInstallUrl() : deps.installUrl
    return c.json({
      baseUrl: baseUrl(c),
      installUrl: installUrl ?? null,
      oidcAudience: config.oidcAudience ?? baseUrl(c),
      owners: auth.access.owners.map(ownerSummary),
      serverUrl: config.githubServerUrl,
      user: { login: auth.session.login },
    })
  })

  app.get('/api/:host/owners/:owner', async (c) => {
    const scope = await scopeOwner(c)
    if (scope instanceof Response)
      return scope
    const window = since(c)
    const repositories = scope.owner.repositories.map(r => r.fullName)
    const [stats, provider, canManage] = await Promise.all([
      runStore.stats({ host: scope.host, repositories, since: window.since }),
      providerStore.getOwnerProvider(scope.host, scope.owner.login),
      access!.canManageOwner(scope.session, scope.owner),
    ])
    return c.json({ canManage, days: window.days, owner: ownerSummary(scope.owner), provider: provider ?? null, stats })
  })

  app.get('/api/:host/owners/:owner/repos', async (c) => {
    const scope = await scopeOwner(c)
    if (scope instanceof Response)
      return scope
    const window = since(c)
    const { limit, offset, page, perPage } = paging(c)
    const query = c.req.query('q')?.trim().toLowerCase() ?? ''
    const sort = (['activity', 'name', 'problems', 'usage'] as const).find(s => s === c.req.query('sort')) ?? 'activity'

    const matched = scope.owner.repositories.filter(repo => !query || repo.name.toLowerCase().includes(query))
    const [activity, providers] = await Promise.all([
      runStore.repoActivity({ host: scope.host, repositories: matched.map(r => r.fullName), since: window.since }),
      providerStore.listRepoProviders(matched.map(r => r.fullName)),
    ])
    const rows = sortRepos(matched.map(repo => ({ activity: activity.get(repo.fullName), repo })), sort)

    return c.json({
      page,
      perPage,
      repositories: rows.slice(offset, offset + limit).map(({ activity: act, repo }) => {
        const provider = providers.get(repo.fullName)
        return {
          ...repo,
          activity: act ?? null,
          enabled: provider?.enabled ?? true,
          providerSource: provider && !provider.useUserDefault ? 'repo' : 'owner',
        }
      }),
      total: rows.length,
    })
  })

  app.get('/api/:host/owners/:owner/runs', async (c) => {
    const scope = await scopeOwner(c)
    if (scope instanceof Response)
      return scope
    const { limit, offset, page, perPage } = paging(c)
    const result = await runStore.list({ host: scope.host, limit, offset, repositories: scope.owner.repositories.map(r => r.fullName) })
    return c.json({ page, perPage, runs: result.runs.map(toSummary), total: result.total })
  })

  app.put('/api/:host/owners/:owner/provider', async (c) => {
    const scope = await scopeOwner(c)
    if (scope instanceof Response)
      return scope
    if (!(await access!.canManageOwner(scope.session, scope.owner)))
      return c.json({ error: `Only ${scope.owner.type === 'User' ? 'the account owner' : 'organization owners'} can change the default provider.` }, 403)
    const input = parse(ownerProviderInputSchema, await c.req.json())
    const provider = await providerStore.upsertOwnerProvider(scope.host, scope.owner.login, { ...input, configuredByUserId: scope.session.userId })
    return c.json({ provider })
  })

  app.get('/api/:host/repos/:repo', async (c) => {
    const scope = await scopeRepo(c)
    if (scope instanceof Response)
      return scope
    const window = since(c)
    const [stats, provider, ownerProvider, canManage] = await Promise.all([
      runStore.stats({ host: scope.host, repositories: [scope.repo.fullName], since: window.since }),
      providerStore.getRepoProvider(scope.repo.fullName),
      providerStore.getOwnerProvider(scope.host, scope.owner.login),
      access!.canManageRepo(scope.session, scope.repo.fullName),
    ])
    return c.json({
      canManage,
      days: window.days,
      owner: ownerSummary(scope.owner),
      ownerProviderConfigured: isUsable(ownerProvider),
      provider: (provider ?? null) as null | RepoProviderView,
      repository: scope.repo,
      stats,
    })
  })

  app.get('/api/:host/repos/:repo/pulls', async (c) => {
    const scope = await scopeRepo(c)
    if (scope instanceof Response)
      return scope
    const { limit, offset, page, perPage } = paging(c)
    const result = await runStore.listPulls(scope.host, scope.repo.fullName, limit, offset)
    return c.json({
      page,
      perPage,
      pulls: result.pulls.map(p => ({ ...p, latest: toSummary(p.latest) })),
      total: result.total,
    })
  })

  app.get('/api/:host/repos/:repo/pulls/:number', async (c) => {
    const scope = await scopeRepo(c)
    if (scope instanceof Response)
      return scope
    const pullNumber = intParam(c.req.param('number'), 0, 0, Number.MAX_SAFE_INTEGER)
    const summary = await runStore.getPull(scope.host, scope.repo.fullName, pullNumber)
    if (!summary)
      return c.json({ error: 'No runs recorded for this pull request.' }, 404)
    const { limit, offset, page, perPage } = paging(c)
    const runs = await runStore.list({ host: scope.host, limit, offset, pullNumber, repositories: [scope.repo.fullName] })
    return c.json({ latest: summary.latest, page, perPage, pull: summary.pull, runCount: summary.runCount, runs: runs.runs.map(toSummary), total: runs.total })
  })

  app.get('/api/:host/repos/:repo/runs', async (c) => {
    const scope = await scopeRepo(c)
    if (scope instanceof Response)
      return scope
    const { limit, offset, page, perPage } = paging(c)
    const result = await runStore.list({ host: scope.host, limit, offset, repositories: [scope.repo.fullName] })
    return c.json({ page, perPage, runs: result.runs.map(toSummary), total: result.total })
  })

  app.get('/api/:host/repos/:repo/runs/:id', async (c) => {
    const scope = await scopeRepo(c)
    if (scope instanceof Response)
      return scope
    const run = await runStore.get(c.req.param('id'))
    if (!run || run.repository !== scope.repo.fullName)
      return c.json({ error: 'Run not found.' }, 404)
    return c.json({ run, serverUrl: config.githubServerUrl })
  })

  app.put('/api/:host/repos/:repo/provider', async (c) => {
    const scope = await scopeRepo(c)
    if (scope instanceof Response)
      return scope
    if (!(await access!.canManageRepo(scope.session, scope.repo.fullName)))
      return c.json({ error: 'You need write access to this repository to change its settings.' }, 403)
    const input = parse(repoProviderInputSchema, await c.req.json())
    const provider = await providerStore.upsertRepoProvider(scope.repo.fullName, scope.owner.login, {
      ...input,
      configuredByUserId: scope.session.userId,
    })
    return c.json({ provider })
  })

  /** Old Check Run `details_url`s point at `/runs/:id`; this resolves them to the canonical path. */
  app.get('/api/runs/:id', async (c) => {
    const auth = await authorize(c)
    if (auth instanceof Response)
      return auth
    const run = await runStore.get(c.req.param('id'))
    const [ownerLogin = '', name = ''] = run?.repository.split('/') ?? []
    const owner = run && findOwner(auth.access, ownerLogin)
    if (!run || !owner || !findRepo(owner, name))
      return c.json({ error: 'Run not found.' }, 404)
    return c.json({ path: runPath(run) })
  })
}

function intParam(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(value ?? '', 10)
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback
}

/** Mirrors provider resolution: a layer counts only with raw TOML, or an endpoint plus an API key. */
function isUsable(provider: undefined | { endpoint: null | string, hasApiKey: boolean, hasProviderConfig: boolean }): boolean {
  return Boolean(provider && (provider.hasProviderConfig || (provider.endpoint && provider.hasApiKey)))
}

function paging(c: Context): { limit: number, offset: number, page: number, perPage: number } {
  const perPage = intParam(c.req.query('perPage'), 20, 1, 100)
  const page = intParam(c.req.query('page'), 1, 1, 10_000)
  return { limit: perPage, offset: (page - 1) * perPage, page, perPage }
}

function problemRate(activity: RepoActivity | undefined): number {
  return activity && activity.lintedRuns > 0 ? activity.problemRuns / activity.lintedRuns : -1
}

function since(c: Context): { days: number, since: Date } {
  const requested = Number.parseInt(c.req.query('days') ?? '', 10)
  const days = windowDays.has(requested) ? requested : 30
  return { days, since: new Date(Date.now() - days * 24 * 60 * 60 * 1000) }
}

function sortRepos(rows: Array<{ activity?: RepoActivity, repo: RepoAccess }>, sort: RepoSort) {
  const byName = (a: { repo: RepoAccess }, b: { repo: RepoAccess }) => a.repo.name.localeCompare(b.repo.name)
  const keyed = {
    activity: (row: { activity?: RepoActivity }) => row.activity?.lastRun?.startedAt ?? '',
    problems: (row: { activity?: RepoActivity }) => problemRate(row.activity),
    usage: (row: { activity?: RepoActivity }) => (row.activity?.inputTokens ?? 0) + (row.activity?.outputTokens ?? 0),
  }
  if (sort === 'name')
    return rows.sort(byName)
  const key = keyed[sort]
  return rows.sort((a, b) => {
    const ka = key(a)
    const kb = key(b)
    return ka === kb ? byName(a, b) : (ka < kb ? 1 : -1)
  })
}

function toSummary({ findings: _findings, ...run }: RunRecord): RunSummary {
  return run
}

import type { AccessProvider, OwnerAccess, UserAccess } from './access'
import type { AppConfig } from './config'
import type { RunRecord } from './run-store'

import { Hono } from 'hono'
import { beforeEach, describe, expect, it } from 'vitest'

import { registerDashboardApi, sessionCookieName } from './api'
import { MemoryProviderStore } from './provider-store'
import { MemoryRunStore } from './run-store'
import { sealSession } from './session'

const sessionSecret = 'test-session-secret'
const config = { appBaseUrl: 'https://alint.example.com', githubServerUrl: 'https://github.com', sessionSecret } as AppConfig

function repo(owner: string, name: string) {
  return {
    description: null,
    fullName: `${owner}/${name}`,
    htmlUrl: `https://github.com/${owner}/${name}`,
    name,
    private: false,
    pushedAt: null,
  }
}

const acme: OwnerAccess = {
  avatarUrl: '',
  installationUrl: '',
  login: 'acme',
  repositories: [repo('acme', 'api'), repo('acme', 'web'), repo('acme', 'docs')],
  type: 'Organization',
}

function makeAccess(managers: { owner: boolean, repo: boolean }): AccessProvider {
  const user: UserAccess = { owners: [acme] }
  return {
    canManageOwner: async () => managers.owner,
    canManageRepo: async () => managers.repo,
    resolve: async () => user,
  }
}

function run(overrides: Partial<RunRecord> & Pick<RunRecord, 'id' | 'repository'>): RunRecord {
  return {
    errorCount: 0,
    findings: [],
    headSha: 'abc',
    host: 'github',
    ownerLogin: overrides.repository.split('/')[0]!,
    pull: { baseRef: 'main', number: 1 },
    startedAt: new Date().toISOString(),
    status: 'completed',
    title: 'ok',
    warningCount: 0,
    ...overrides,
  }
}

const cookie = `${sessionCookieName}=${sealSession({ login: 'neko', token: 't', userId: 7 }, sessionSecret)}`

describe('dashboard API', () => {
  let app: Hono
  let runStore: MemoryRunStore
  let managers: { owner: boolean, repo: boolean }

  const get = (path: string, authed = true) => app.request(path, { headers: authed ? { cookie } : {} })
  const put = (path: string, body: unknown) => app.request(path, { body: JSON.stringify(body), headers: { 'content-type': 'application/json', cookie }, method: 'PUT' })

  beforeEach(async () => {
    app = new Hono()
    runStore = new MemoryRunStore()
    managers = { owner: false, repo: false }
    registerDashboardApi(app, { access: makeAccess(managers), config, providerStore: new MemoryProviderStore(sessionSecret), runStore })

    await runStore.save(run({ errorCount: 2, id: 'r1', repository: 'acme/api' }))
    await runStore.save(run({ id: 'r2', pull: { baseRef: 'main', number: 9 }, repository: 'acme/web' }))
    await runStore.save(run({ id: 'secret', repository: 'other/private' }))
  })

  it('requires a session', async () => {
    expect((await get('/api/me', false)).status).toBe(401)
    expect((await get('/api/github/owners/acme', false)).status).toBe(401)
  })

  it('lists owners the user can see', async () => {
    const body = await (await get('/api/me')).json()
    expect(body.owners).toEqual([expect.objectContaining({ login: 'acme', repositoryCount: 3 })])
  })

  it('aggregates owner stats over its repositories only', async () => {
    const res = await get('/api/github/owners/ACME?days=7')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ canManage: false, days: 7, stats: { lintedRuns: 2, problemRuns: 1, runs: 2 } })
  })

  it('searches, sorts and paginates repositories', async () => {
    const body = await (await get('/api/github/owners/acme/repos?sort=problems&perPage=2')).json()
    expect(body.total).toBe(3)
    expect(body.repositories.map((r: { name: string }) => r.name)).toEqual(['api', 'web'])

    const filtered = await (await get('/api/github/owners/acme/repos?q=DO')).json()
    expect(filtered.repositories.map((r: { name: string }) => r.name)).toEqual(['docs'])
  })

  it('routes URL-encoded repository paths', async () => {
    const res = await get('/api/github/repos/acme%2Fapi')
    expect(res.status).toBe(200)
    expect((await res.json()).repository.fullName).toBe('acme/api')

    const pulls = await (await get('/api/github/repos/acme%2Fweb/pulls')).json()
    expect(pulls.pulls[0]).toMatchObject({ pull: { number: 9 }, runCount: 1 })
    expect(pulls.pulls[0].latest.findings).toBeUndefined()

    expect((await get('/api/github/repos/acme%2Fweb/pulls/9')).status).toBe(200)
    expect((await get('/api/github/repos/acme%2Fweb/pulls/10')).status).toBe(404)
  })

  it('does not leak runs from repositories the user cannot access', async () => {
    expect((await get('/api/github/repos/other%2Fprivate')).status).toBe(404)
    expect((await get('/api/github/repos/acme%2Fapi/runs/secret')).status).toBe(404)
    expect((await get('/api/github/repos/acme%2Fweb/runs/r1')).status).toBe(404)
    expect((await get('/api/runs/secret')).status).toBe(404)
    expect((await get('/api/github/owners/other')).status).toBe(404)

    const owned = await get('/api/github/repos/acme%2Fapi/runs/r1')
    expect((await owned.json()).run.id).toBe('r1')
  })

  it('resolves legacy run links to the canonical path', async () => {
    expect(await (await get('/api/runs/r1')).json()).toEqual({ path: '/github/acme/api/-/runs/r1' })
  })

  it('guards provider updates by permission', async () => {
    expect((await put('/api/github/owners/acme/provider', { endpoint: 'https://x.example/v1' })).status).toBe(403)
    expect((await put('/api/github/repos/acme%2Fapi/provider', { enabled: false })).status).toBe(403)

    managers.owner = true
    managers.repo = true
    const owner = await put('/api/github/owners/acme/provider', { apiKey: 'k', endpoint: 'https://x.example/v1' })
    expect((await owner.json()).provider).toMatchObject({ endpoint: 'https://x.example/v1', hasApiKey: true })
    const repoRes = await put('/api/github/repos/acme%2Fapi/provider', { enabled: false })
    expect((await repoRes.json()).provider.enabled).toBe(false)

    const repos = await (await get('/api/github/owners/acme/repos?sort=name')).json()
    expect(repos.repositories.find((r: { name: string }) => r.name === 'api').enabled).toBe(false)
    expect((await (await get('/api/github/repos/acme%2Fapi')).json()).ownerProviderConfigured).toBe(true)
  })
})

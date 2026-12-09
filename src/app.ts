import type { App } from 'octokit'

import type { AppConfig } from './config'
import type { VerifyOidcOptions } from './oidc'
import type { ProviderStore, RepoProviderView, UserProviderView } from './provider-store'
import type { PullRequestJob, RunRecord } from './runner'

import process from 'node:process'

import { Buffer } from 'node:buffer'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { join, relative, resolve } from 'pathe'
import { array, boolean, nullable, number, object, optional, parse, string } from 'valibot'

import { verifyGitHubActionsOidc } from './oidc'
import { MemoryProviderStore } from './provider-store'
import { createOAuthState, sealSession, unsealSession, verifyOAuthState } from './session'

export interface EnqueueRunner {
  enqueue: (job: PullRequestJob) => string
  getRun: (id: string) => RunRecord | undefined
  listRuns: (repositories?: ReadonlySet<string>) => RunRecord[]
}

export interface InstallationRepoItem {
  fullName: string
  ownerLogin: string
  provider: null | RepoProviderView
}

export interface InstallationSummary {
  accountLogin: string
  htmlUrl: string
  id: number
  repositories: InstallationRepoItem[]
}

interface SetupResultEntry {
  appUrl: string
  envSnippet: string
  expiresAt: number
  slug: string
}

const sessionCookieName = 'alint_session'
const stateCookieName = 'alint_oauth_state'
const setupResultTtlMs = 5 * 60 * 1000

const manifestConversionSchema = object({
  client_id: string(),
  client_secret: string(),
  html_url: string(),
  id: number(),
  pem: string(),
  slug: string(),
  webhook_secret: optional(string()),
})

const modelEntrySchema = object({
  aliases: array(string()),
  capabilities: array(string()),
  id: string(),
})

const userProviderInputSchema = object({
  apiKey: optional(nullable(string())),
  endpoint: optional(nullable(string())),
  model: optional(nullable(string())),
  models: optional(nullable(array(modelEntrySchema))),
  providerConfig: optional(nullable(string())),
})

const repoProviderInputSchema = object({
  allowForkOidc: optional(boolean()),
  apiKey: optional(nullable(string())),
  enabled: optional(boolean()),
  endpoint: optional(nullable(string())),
  model: optional(nullable(string())),
  models: optional(nullable(array(modelEntrySchema))),
  providerConfig: optional(nullable(string())),
  useUserDefault: optional(boolean()),
})

export function createApp(
  config: AppConfig,
  deps: {
    githubApp?: App
    oidcVerifyOptions?: VerifyOidcOptions
    providerStore?: ProviderStore
    runner?: EnqueueRunner
    webDistDir?: string
  } = {},
): Hono {
  const app = new Hono()
  const { githubApp, runner } = deps
  const providerStore = deps.providerStore ?? new MemoryProviderStore(config.encryptionKey)
  const webDistDir = deps.webDistDir ?? resolve(process.cwd(), 'dist/web')
  const setupResults = new Map<string, SetupResultEntry>()

  const oauthEnabled = Boolean(githubApp && config.github?.clientId && config.github?.clientSecret && config.sessionSecret)
  const installUrl = config.github?.appSlug
    ? `${config.githubServerUrl}/apps/${config.github.appSlug}/installations/new`
    : undefined

  app.get('/healthz', c => c.json({
    configured: Boolean(githubApp),
    database: Boolean(config.databaseUrl),
    oauthEnabled,
    ok: true,
  }))

  app.get('/api/status', (c) => {
    const session = config.sessionSecret
      ? unsealSession(getCookie(c, sessionCookieName), config.sessionSecret)
      : undefined
    const baseUrl = config.appBaseUrl ?? new URL(c.req.url).origin

    return c.json({
      appSlug: config.github?.appSlug ?? null,
      baseUrl,
      configured: Boolean(githubApp),
      githubServerUrl: config.githubServerUrl,
      installUrl: installUrl ?? null,
      oauthEnabled,
      oidcAudience: config.oidcAudience ?? baseUrl,
      user: session ? { login: session.login } : null,
    })
  })

  app.get('/api/manifest', (c) => {
    const baseUrl = config.appBaseUrl ?? new URL(c.req.url).origin
    const org = c.req.query('org')?.trim()
    const actionUrl = org
      ? `${config.githubServerUrl}/organizations/${encodeURIComponent(org)}/settings/apps/new`
      : `${config.githubServerUrl}/settings/apps/new`
    const manifest = {
      callback_url: `${baseUrl}/auth/callback`,
      default_events: ['pull_request'],
      default_permissions: {
        checks: 'write',
        contents: 'read',
        pull_requests: 'write',
      },
      hook_attributes: {
        active: true,
        url: `${baseUrl}/webhooks/github`,
      },
      name: 'alint',
      public: true,
      redirect_url: `${baseUrl}/setup/callback`,
      request_oauth_on_install: true,
      setup_url: `${baseUrl}/dashboard`,
      url: baseUrl,
    }

    return c.json({
      actionUrl,
      baseUrl,
      githubServerUrl: config.githubServerUrl,
      manifest,
      org: org || null,
    })
  })

  app.get('/setup/callback', async (c) => {
    const code = c.req.query('code')
    if (!code) {
      return c.text('Missing manifest code.', 400)
    }

    const response = await fetch(`${config.githubApiUrl}/app-manifests/${encodeURIComponent(code)}/conversions`, {
      headers: {
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      method: 'POST',
    })

    if (!response.ok) {
      return c.text(`GitHub manifest conversion failed (${response.status}): ${await response.text()}`, 502)
    }

    const converted = parse(manifestConversionSchema, await response.json())
    const baseUrl = config.appBaseUrl ?? new URL(c.req.url).origin
    const pemBase64 = Buffer.from(converted.pem, 'utf8').toString('base64')
    const envSnippet = [
      `APP_BASE_URL=${baseUrl}`,
      `GITHUB_APP_ID=${converted.id}`,
      `GITHUB_APP_SLUG=${converted.slug}`,
      `GITHUB_CLIENT_ID=${converted.client_id}`,
      `GITHUB_CLIENT_SECRET=${converted.client_secret}`,
      `GITHUB_WEBHOOK_SECRET=${converted.webhook_secret ?? ''}`,
      `GITHUB_PRIVATE_KEY=${pemBase64}`,
    ].join('\n')

    const token = randomBytes(18).toString('base64url')
    setupResults.set(token, {
      appUrl: converted.html_url,
      envSnippet,
      expiresAt: Date.now() + setupResultTtlMs,
      slug: converted.slug,
    })

    return c.redirect(`/setup/done?token=${encodeURIComponent(token)}`)
  })

  app.get('/api/setup-result/:token', (c) => {
    const token = c.req.param('token')
    const entry = setupResults.get(token)
    if (!entry || entry.expiresAt < Date.now()) {
      setupResults.delete(token)
      return c.json({ error: 'Setup result not found or expired.' }, 404)
    }

    return c.json({
      appUrl: entry.appUrl,
      envSnippet: entry.envSnippet,
      slug: entry.slug,
    })
  })

  app.get('/auth/login', (c) => {
    if (!oauthEnabled || !githubApp) {
      return c.redirect('/setup')
    }

    const state = createOAuthState()
    const baseUrl = config.appBaseUrl ?? new URL(c.req.url).origin
    const isSecure = baseUrl.startsWith('https://')

    setCookie(c, stateCookieName, state, {
      httpOnly: true,
      maxAge: 600,
      path: '/',
      sameSite: 'Lax',
      secure: isSecure,
    })

    const { url } = githubApp.oauth.getWebFlowAuthorizationUrl({
      redirectUrl: `${baseUrl}/auth/callback`,
      state,
    })

    return c.redirect(url)
  })

  app.get('/auth/callback', async (c) => {
    if (!oauthEnabled || !githubApp || !config.sessionSecret) {
      return c.text('GitHub OAuth is not configured.', 503)
    }

    const code = c.req.query('code')
    const state = c.req.query('state')
    const setupAction = c.req.query('setup_action')
    const installationId = c.req.query('installation_id')
    const expectedState = getCookie(c, stateCookieName)
    deleteCookie(c, stateCookieName, { path: '/' })

    const isInstallFlow = (setupAction === 'install' || setupAction === 'update') && Boolean(installationId) && !state && !expectedState
    if (!code || (!isInstallFlow && !verifyOAuthState(expectedState, state))) {
      return c.text('Invalid OAuth state or missing code.', 400)
    }

    const { authentication } = await githubApp.oauth.createToken({ code })
    const userOctokit = await githubApp.oauth.getUserOctokit({ token: authentication.token })
    const { data: user } = await userOctokit.rest.users.getAuthenticated()

    const baseUrl = config.appBaseUrl ?? new URL(c.req.url).origin
    setCookie(
      c,
      sessionCookieName,
      sealSession({ login: user.login, token: authentication.token, userId: Number(user.id) }, config.sessionSecret),
      {
        httpOnly: true,
        maxAge: 60 * 60 * 8,
        path: '/',
        sameSite: 'Lax',
        secure: baseUrl.startsWith('https://'),
      },
    )

    return c.redirect('/dashboard')
  })

  app.post('/auth/logout', (c) => {
    deleteCookie(c, sessionCookieName, { path: '/' })
    return c.redirect('/')
  })

  app.get('/api/dashboard', async (c) => {
    if (!oauthEnabled || !githubApp || !config.sessionSecret) {
      return c.json({ error: 'GitHub OAuth is not configured.' }, 503)
    }

    const session = unsealSession(getCookie(c, sessionCookieName), config.sessionSecret)
    if (!session) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    try {
      const userOctokit = await githubApp.oauth.getUserOctokit({ token: session.token })
      const [{ data: installationsData }, userProvider] = await Promise.all([
        userOctokit.rest.apps.listInstallationsForAuthenticatedUser({ per_page: 50 }),
        providerStore.getUserProvider(session.userId),
      ])

      const rawInstallations: Array<{ accountLogin: string, htmlUrl: string, id: number, repoNames: string[] }> = []
      const allRepoNames: string[] = []

      for (const installation of installationsData.installations) {
        const { data: reposData } = await userOctokit.rest.apps.listInstallationReposForAuthenticatedUser({
          installation_id: installation.id,
          per_page: 100,
        })
        const repoNames = reposData.repositories.map(repo => repo.full_name)
        allRepoNames.push(...repoNames)

        const accountLogin = installation.account && 'login' in installation.account && installation.account.login
          ? installation.account.login
          : String(installation.id)

        rawInstallations.push({
          accountLogin,
          htmlUrl: installation.html_url,
          id: installation.id,
          repoNames,
        })
      }

      const repoProviderMap = await providerStore.listRepoProviders(allRepoNames)
      const allowedRepos = new Set(allRepoNames)

      const installations: InstallationSummary[] = rawInstallations.map(item => ({
        accountLogin: item.accountLogin,
        htmlUrl: item.htmlUrl,
        id: item.id,
        repositories: item.repoNames.map(fullName => ({
          fullName,
          ownerLogin: fullName.split('/')[0] ?? item.accountLogin,
          provider: repoProviderMap.get(fullName) ?? null,
        })),
      }))

      const baseUrl = config.appBaseUrl ?? new URL(c.req.url).origin

      return c.json({
        baseUrl,
        installations,
        installUrl: installUrl ?? null,
        login: session.login,
        oidcAudience: config.oidcAudience ?? baseUrl,
        runs: runner ? runner.listRuns(allowedRepos) : [],
        serverUrl: config.githubServerUrl,
        userProvider: (userProvider ?? null) as null | UserProviderView,
      })
    }
    catch {
      deleteCookie(c, sessionCookieName, { path: '/' })
      return c.json({ error: 'Session expired' }, 401)
    }
  })

  app.put('/api/provider/user', async (c) => {
    if (!config.sessionSecret) {
      return c.json({ error: 'Session not configured.' }, 503)
    }

    const session = unsealSession(getCookie(c, sessionCookieName), config.sessionSecret)
    if (!session) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const input = parse(userProviderInputSchema, await c.req.json())
    const saved = await providerStore.upsertUserProvider(session.userId, session.login, input)

    // Bind unconfigured installation repos to this user so org repos inherit their default provider.
    if (oauthEnabled && githubApp) {
      try {
        const userOctokit = await githubApp.oauth.getUserOctokit({ token: session.token })
        const { data: installationsData } = await userOctokit.rest.apps.listInstallationsForAuthenticatedUser({ per_page: 50 })
        const reposToBind: Array<{ fullName: string, ownerLogin: string }> = []
        for (const installation of installationsData.installations) {
          const { data: reposData } = await userOctokit.rest.apps.listInstallationReposForAuthenticatedUser({
            installation_id: installation.id,
            per_page: 100,
          })
          for (const repo of reposData.repositories) {
            reposToBind.push({
              fullName: repo.full_name,
              ownerLogin: repo.owner.login,
            })
          }
        }
        await providerStore.bindDefaultReposForUser(session.userId, reposToBind)
      }
      catch {}
    }

    return c.json({ provider: saved })
  })

  app.put('/api/provider/repos/:owner/:repo', async (c) => {
    if (!oauthEnabled || !githubApp || !config.sessionSecret) {
      return c.json({ error: 'GitHub OAuth is not configured.' }, 503)
    }

    const session = unsealSession(getCookie(c, sessionCookieName), config.sessionSecret)
    if (!session) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const owner = c.req.param('owner')
    const repo = c.req.param('repo')
    const repoFullName = `${owner}/${repo}`

    const userOctokit = await githubApp.oauth.getUserOctokit({ token: session.token })
    const { data: repoData } = await userOctokit.rest.repos.get({ owner, repo }).catch(() => ({ data: null }))
    const canManage = Boolean(repoData?.permissions?.admin || repoData?.permissions?.maintain || repoData?.permissions?.push)
    if (!canManage) {
      return c.json({ error: 'You do not have write permission on this repository.' }, 403)
    }

    const input = parse(repoProviderInputSchema, await c.req.json())
    const saved = await providerStore.upsertRepoProvider(repoFullName, owner, {
      ...input,
      configuredByUserId: session.userId,
    })
    return c.json({ provider: saved })
  })

  /** GitHub Actions OIDC endpoint: verifies the OIDC JWT and returns the repository's effective alint provider config. */
  app.get('/api/v1/actions/provider-config', async (c) => {
    const authHeader = c.req.header('authorization')
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return c.json({ error: 'Missing Bearer GitHub Actions OIDC token.' }, 401)
    }

    const token = authHeader.slice('Bearer '.length).trim()
    const baseUrl = config.appBaseUrl ?? new URL(c.req.url).origin

    let claims
    try {
      claims = await verifyGitHubActionsOidc(token, {
        audience: config.oidcAudience ?? baseUrl,
        ...deps.oidcVerifyOptions,
      })
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return c.json({ error: `Invalid GitHub Actions OIDC token: ${message}` }, 401)
    }

    const resolved = await providerStore.resolveEffectiveProvider({
      fallback: config,
      ownerLogin: claims.repositoryOwner,
      repoFullName: claims.repository,
    })

    if (!resolved.enabled) {
      return c.json({ error: `alint is disabled for ${claims.repository}.` }, 403)
    }

    if (!resolved.providerConfigToml) {
      return c.json({ error: `No alint provider configured for ${claims.repository}.` }, 404)
    }

    const wantsToml = c.req.query('format') === 'toml' || c.req.header('accept')?.includes('application/toml')
    if (wantsToml) {
      return c.text(resolved.providerConfigToml, 200, {
        'Cache-Control': 'no-store',
        'Content-Type': 'application/toml; charset=utf-8',
      })
    }

    return c.json({
      endpoint: resolved.endpoint ?? null,
      model: resolved.model,
      providerConfigToml: resolved.providerConfigToml,
      repository: claims.repository,
      source: resolved.source,
    }, 200, {
      'Cache-Control': 'no-store',
    })
  })

  app.get('/api/runs/:id', (c) => {
    const run = runner?.getRun(c.req.param('id'))
    if (!run) {
      return c.json({ error: 'Run not found.' }, 404)
    }

    return c.json({
      run,
      serverUrl: config.githubServerUrl,
    })
  })

  app.post('/webhooks/github', async (c) => {
    if (!githubApp) {
      return c.json({ error: 'GitHub App is not configured. Open /setup first.' }, 503)
    }

    const id = c.req.header('x-github-delivery')
    const name = c.req.header('x-github-event')
    const signature = c.req.header('x-hub-signature-256')
    const payload = await c.req.text()

    if (!id || !name || !signature) {
      return c.json({ error: 'Missing required GitHub webhook headers.' }, 400)
    }

    try {
      await githubApp.webhooks.verifyAndReceive({
        id,
        name: name as Parameters<App['webhooks']['verifyAndReceive']>[0]['name'],
        payload,
        signature,
      })

      return c.json({ accepted: true, delivery: id, event: name }, 202)
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const status = message.toLowerCase().includes('signature') ? 401 : 500
      return c.json({ error: message }, status)
    }
  })

  const relativeWebRoot = relative(process.cwd(), webDistDir)
  app.use('/assets/*', serveStatic({ root: relativeWebRoot }))
  app.use('/alint-logo.svg', serveStatic({ root: relativeWebRoot }))

  app.get('*', async (c) => {
    const indexPath = join(webDistDir, 'index.html')
    if (!existsSync(indexPath)) {
      return c.text('Web UI not built. Run `pnpm build:web` first.', 503)
    }
    const html = await readFile(indexPath, 'utf8')
    return c.html(html)
  })

  return app
}

export function registerWebhookHandlers(githubApp: App, runner: EnqueueRunner): void {
  githubApp.webhooks.on(
    ['pull_request.opened', 'pull_request.synchronize', 'pull_request.reopened'],
    ({ payload }) => {
      if (!payload.installation?.id) {
        return
      }

      runner.enqueue({
        baseRef: payload.pull_request.base.ref,
        headSha: payload.pull_request.head.sha,
        installationId: payload.installation.id,
        pullNumber: payload.pull_request.number,
        repository: payload.repository.full_name,
      })
    },
  )
}

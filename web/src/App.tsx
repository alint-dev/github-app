import { Icon } from '@iconify/react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'

import { AnimatedBadge } from '@/components/motion/animated-badge'
import { Button } from '@/components/motion/button/base'
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/motion/card'
import { CopyButton } from '@/components/motion/copy-button'
import { Input } from '@/components/motion/input'
import { Switch } from '@/components/motion/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/motion/tabs'
import { ThemeToggle } from '@/components/motion/theme-toggle'
import { EASE_OUT } from '@/lib/ease'

interface DashboardResponse {
  baseUrl: string
  installations: InstallationSummary[]
  installUrl: null | string
  login: string
  oidcAudience: string
  runs: RunRecord[]
  serverUrl: string
  userProvider: null | UserProviderView
}

interface Finding {
  line: number
  message: string
  path: string
  ruleId: string
  severity: 'error' | 'warn'
  suggestion?: string
}

interface InstallationRepoItem {
  fullName: string
  ownerLogin: string
  provider: null | RepoProviderView
}

interface InstallationSummary {
  accountLogin: string
  htmlUrl: string
  id: number
  repositories: InstallationRepoItem[]
}

interface ManifestResponse {
  actionUrl: string
  baseUrl: string
  githubServerUrl: string
  manifest: Record<string, unknown>
}

interface ModelDraft {
  aliases: string
  capabilities: string
  id: string
}

interface ProviderModelEntry {
  aliases: string[]
  capabilities: string[]
  id: string
}

interface RepoConfigCardProps {
  baseUrl: string
  oidcAudience: string
  onSaved: (repoFullName: string, saved: RepoProviderView) => void
  repo: InstallationRepoItem
}

interface RepoProviderView {
  allowForkOidc: boolean
  enabled: boolean
  endpoint: null | string
  hasApiKey: boolean
  hasProviderConfig: boolean
  model: null | string
  models: ProviderModelEntry[]
  ownerLogin: string
  repoFullName: string
  updatedAt: string
  useUserDefault: boolean
}

type Route
  = | { id: string, kind: 'run' }
    | { kind: 'dashboard' }
    | { kind: 'home' }
    | { kind: 'setup' }
    | { kind: 'setup-done', token: string }

interface RunRecord {
  conclusion?: 'failure' | 'neutral' | 'success'
  error?: string
  findings: Finding[]
  finishedAt?: string
  headSha: string
  id: string
  pullNumber: number
  repository: string
  startedAt: string
  status: 'completed' | 'failed' | 'in_progress' | 'superseded'
  title: string
  usage?: string
}

interface SetupResultResponse {
  appUrl: string
  envSnippet: string
  slug: string
}

interface StatusResponse {
  appSlug: null | string
  baseUrl: string
  configured: boolean
  githubServerUrl: string
  installUrl: null | string
  oauthEnabled: boolean
  oidcAudience: string
  user: null | { login: string }
}

interface UserProviderView {
  endpoint: null | string
  hasApiKey: boolean
  hasProviderConfig: boolean
  login: string
  model: null | string
  models: ProviderModelEntry[]
  updatedAt: string
}

export function App() {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.pathname, window.location.search))
  const [status, setStatus] = useState<null | StatusResponse>(null)
  const [manifest, setManifest] = useState<ManifestResponse | null>(null)
  const [setupResult, setSetupResult] = useState<null | SetupResultResponse>(null)
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null)
  const [dashboardError, setDashboardError] = useState<null | string>(null)
  const [dashboardTab, setDashboardTab] = useState<'provider' | 'repos' | 'runs'>('repos')
  const [runDetail, setRunDetail] = useState<null | { run: RunRecord, serverUrl: string }>(null)
  const [runError, setRunError] = useState<null | string>(null)

  const [userEndpoint, setUserEndpoint] = useState('')
  const [userModels, setUserModels] = useState<ModelDraft[]>(() => toModelDrafts(undefined))
  const [userApiKey, setUserApiKey] = useState('')
  const [savingUser, setSavingUser] = useState(false)
  const [userSaved, setUserSaved] = useState(false)
  const [setupOrg, setSetupOrg] = useState('alint-dev')

  const navigate = (path: string) => {
    window.history.pushState({}, '', path)
    const url = new URL(path, window.location.origin)
    setRoute(parseRoute(url.pathname, url.search))
  }

  useEffect(() => {
    const onPopState = () => setRoute(parseRoute(window.location.pathname, window.location.search))
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    void fetch('/api/status')
      .then(res => res.json() as Promise<StatusResponse>)
      .then((data) => {
        setStatus(data)
        if (data.user && window.location.pathname === '/') {
          navigate('/dashboard')
        }
      })
      .catch(() => {})

    void fetch('/api/manifest')
      .then(res => res.json() as Promise<ManifestResponse>)
      .then(setManifest)
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (route.kind === 'setup-done' && route.token) {
      void fetch(`/api/setup-result/${encodeURIComponent(route.token)}`)
        .then(async (res) => {
          if (!res.ok) {
            throw new Error('Setup token expired or not found.')
          }
          return res.json() as Promise<SetupResultResponse>
        })
        .then(setSetupResult)
        .catch(() => setSetupResult(null))
    }

    if (route.kind === 'dashboard') {
      setDashboardError(null)
      void fetch('/api/dashboard')
        .then(async (res) => {
          if (res.status === 401) {
            window.location.href = '/auth/login'
            return null
          }
          if (!res.ok) {
            const data = await res.json().catch(() => ({})) as { error?: string }
            throw new Error(data.error ?? 'Failed to load dashboard.')
          }
          return res.json() as Promise<DashboardResponse>
        })
        .then((data) => {
          if (data) {
            setDashboard(data)
            setUserEndpoint(data.userProvider?.endpoint ?? '')
            setUserModels(toModelDrafts(data.userProvider?.models, data.userProvider?.model))
          }
        })
        .catch((err: unknown) => {
          setDashboardError(err instanceof Error ? err.message : String(err))
        })
    }

    if (route.kind === 'run') {
      setRunError(null)
      void fetch(`/api/runs/${encodeURIComponent(route.id)}`)
        .then(async (res) => {
          if (!res.ok) {
            throw new Error('Run not found.')
          }
          return res.json() as Promise<{ run: RunRecord, serverUrl: string }>
        })
        .then(setRunDetail)
        .catch((err: unknown) => {
          setRunError(err instanceof Error ? err.message : String(err))
        })
    }
  }, [route])

  const saveUserProvider = async () => {
    setSavingUser(true)
    setUserSaved(false)
    try {
      const res = await fetch('/api/provider/user', {
        body: JSON.stringify({
          apiKey: userApiKey.trim() ? userApiKey.trim() : undefined,
          endpoint: userEndpoint,
          models: fromModelDrafts(userModels),
        }),
        headers: { 'Content-Type': 'application/json' },
        method: 'PUT',
      })
      if (res.ok) {
        const data = await res.json() as { provider: UserProviderView }
        setUserApiKey('')
        setUserSaved(true)
        setDashboard(prev => prev ? { ...prev, userProvider: data.provider } : prev)
      }
    }
    finally {
      setSavingUser(false)
    }
  }

  const allRepos = dashboard?.installations.flatMap(inst => inst.repositories) ?? []

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border bg-background/80 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-4 px-4 sm:px-6">
          <button
            className="flex cursor-pointer items-center gap-2 text-left"
            onClick={() => navigate(status?.user ? '/dashboard' : '/')}
            type="button"
          >
            <img alt="alint" className="size-7" src="/alint-logo.svg" />
            <span className="text-sm font-semibold tracking-tight">alint</span>
          </button>

          <div className="flex items-center gap-2">
            <ThemeToggle variant="circle" />
            {status?.user && (
              <form action="/auth/logout" className="flex items-center gap-2" method="post">
                <span className="hidden text-xs font-medium text-muted-foreground sm:inline">
                  @
                  {status.user.login}
                </span>
                <Button size="sm" type="submit" variant="ghost">
                  <Icon className="size-4" icon="mingcute:exit-line" />
                </Button>
              </form>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <AnimatePresence mode="wait">
          {route.kind === 'home' && (
            <motion.div
              animate={{ opacity: 1, y: 0 }}
              className="mx-auto flex min-h-[65vh] max-w-md flex-col items-center justify-center text-center"
              exit={{ opacity: 0, y: -6 }}
              initial={{ opacity: 0, y: 10 }}
              key="home"
              transition={{ duration: 0.24, ease: EASE_OUT }}
            >
              <img alt="alint" className="size-16" src="/alint-logo.svg" />

              <h1 className="mt-5 text-2xl font-semibold tracking-tight">
                {status?.oauthEnabled ? 'Connect with GitHub' : 'Set up alint GitHub App'}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                {status?.oauthEnabled
                  ? 'Configure model providers per account or repository and pull them directly from GitHub Actions via OIDC.'
                  : 'Register a public GitHub App under your organization once, then save the generated credentials to .env.'}
              </p>

              <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                {status?.oauthEnabled
                  ? (
                      <>
                        <a href="/auth/login">
                          <Button size="lg" type="button" variant="primary">
                            <Icon className="size-4.5" icon="mingcute:github-fill" />
                            Connect with GitHub
                            <Icon className="size-4" icon="mingcute:arrow-right-up-line" />
                          </Button>
                        </a>
                        {status.installUrl && (
                          <a href={status.installUrl} rel="noreferrer" target="_blank">
                            <Button size="lg" type="button" variant="secondary">
                              Install App
                              <Icon className="size-4" icon="mingcute:arrow-right-up-line" />
                            </Button>
                          </a>
                        )}
                      </>
                    )
                  : (
                      <Button onClick={() => navigate('/setup')} size="lg" variant="primary">
                        <Icon className="size-4.5" icon="mingcute:github-fill" />
                        Register under alint-dev
                        <Icon className="size-4" icon="mingcute:arrow-right-up-line" />
                      </Button>
                    )}
              </div>
            </motion.div>
          )}

          {route.kind === 'setup' && (
            <motion.div
              animate={{ opacity: 1, y: 0 }}
              className="mx-auto max-w-xl space-y-5"
              exit={{ opacity: 0, y: -6 }}
              initial={{ opacity: 0, y: 8 }}
              key="setup"
              transition={{ duration: 0.22, ease: EASE_OUT }}
            >
              <Card>
                <CardHeader>
                  <CardTitle>Register GitHub App</CardTitle>
                  <CardDescription>
                    One-click Manifest setup creates the GitHub App with webhook and OAuth callback prefilled.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <Input
                    label="GitHub Organization (leave empty for personal account)"
                    leftIcon={<Icon className="size-4" icon="mingcute:github-fill" />}
                    onChange={setSetupOrg}
                    placeholder="alint-dev"
                    value={setupOrg}
                  />
                  {[
                    { label: 'Webhook URL', value: `${manifest?.baseUrl ?? window.location.origin}/webhooks/github` },
                    { label: 'OAuth Callback', value: `${manifest?.baseUrl ?? window.location.origin}/auth/callback` },
                  ].map(item => (
                    <div
                      className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-3.5 py-2.5"
                      key={item.label}
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-muted-foreground">{item.label}</div>
                        <code className="block truncate font-mono text-xs">{item.value}</code>
                      </div>
                      <CopyButton showLabel value={item.value} />
                    </div>
                  ))}
                </CardContent>
                <CardFooter>
                  {manifest && (
                    <form
                      action={
                        setupOrg.trim()
                          ? `${manifest.githubServerUrl}/organizations/${encodeURIComponent(setupOrg.trim())}/settings/apps/new`
                          : manifest.actionUrl
                      }
                      method="post"
                    >
                      <input name="manifest" type="hidden" value={JSON.stringify(manifest.manifest)} />
                      <Button type="submit" variant="primary">
                        <Icon className="size-4" icon="mingcute:github-fill" />
                        {setupOrg.trim() ? `Create App in ${setupOrg.trim()}` : 'Create GitHub App on GitHub'}
                        <Icon className="size-4" icon="mingcute:arrow-right-up-line" />
                      </Button>
                    </form>
                  )}
                </CardFooter>
              </Card>
            </motion.div>
          )}

          {route.kind === 'setup-done' && (
            <motion.div
              animate={{ opacity: 1, y: 0 }}
              className="mx-auto max-w-xl"
              exit={{ opacity: 0, y: -6 }}
              initial={{ opacity: 0, y: 8 }}
              key="setup-done"
              transition={{ duration: 0.22, ease: EASE_OUT }}
            >
              <Card>
                <CardHeader>
                  <CardTitle>
                    {setupResult ? `GitHub App created (${setupResult.slug})` : 'Setup token expired'}
                  </CardTitle>
                  <CardDescription>
                    {setupResult
                      ? 'Save these environment variables and restart the server.'
                      : 'Open /setup to start again.'}
                  </CardDescription>
                  {setupResult && (
                    <CardAction>
                      <CopyButton labels={{ copied: 'Copied', copy: 'Copy .env' }} showLabel value={setupResult.envSnippet} />
                    </CardAction>
                  )}
                </CardHeader>
                {setupResult && (
                  <>
                    <CardContent>
                      <pre className="overflow-x-auto rounded-xl border border-border bg-zinc-950 p-4 font-mono text-xs leading-relaxed text-zinc-100">
                        <code>{setupResult.envSnippet}</code>
                      </pre>
                    </CardContent>
                    <CardFooter>
                      <a href={`${setupResult.appUrl}/installations/new`} rel="noreferrer" target="_blank">
                        <Button type="button" variant="primary">
                          Install on Repositories
                          <Icon className="size-4" icon="mingcute:arrow-right-up-line" />
                        </Button>
                      </a>
                    </CardFooter>
                  </>
                )}
              </Card>
            </motion.div>
          )}

          {route.kind === 'dashboard' && (
            <motion.div
              animate={{ opacity: 1, y: 0 }}
              className="space-y-6"
              exit={{ opacity: 0, y: -6 }}
              initial={{ opacity: 0, y: 8 }}
              key="dashboard"
              transition={{ duration: 0.22, ease: EASE_OUT }}
            >
              <div className="flex flex-wrap items-center justify-between gap-4">
                <Tabs
                  onValueChange={value => setDashboardTab(value as 'provider' | 'repos' | 'runs')}
                  value={dashboardTab}
                  variant="pill"
                >
                  <TabsList>
                    <TabsTrigger value="repos">Repositories</TabsTrigger>
                    <TabsTrigger value="provider">Default Provider</TabsTrigger>
                    <TabsTrigger value="runs">Runs</TabsTrigger>
                  </TabsList>
                </Tabs>

                {dashboard?.installUrl && (
                  <a href={dashboard.installUrl} rel="noreferrer" target="_blank">
                    <Button size="sm" type="button" variant="secondary">
                      <Icon className="size-3.5" icon="mingcute:github-fill" />
                      Manage GitHub Repos
                      <Icon className="size-3.5" icon="mingcute:arrow-right-up-line" />
                    </Button>
                  </a>
                )}
              </div>

              {dashboardError && (
                <Card variant="muted">
                  <CardContent className="text-sm text-muted-foreground">{dashboardError}</CardContent>
                </Card>
              )}

              {dashboard && dashboardTab === 'repos' && (
                <div className="space-y-3">
                  {allRepos.length === 0
                    ? (
                        <Card variant="muted">
                          <CardContent className="py-10 text-center text-sm text-muted-foreground">
                            No repositories connected yet. Install the GitHub App on a repository to configure it.
                          </CardContent>
                        </Card>
                      )
                    : allRepos.map(repo => (
                        <RepoConfigCard
                          baseUrl={dashboard.baseUrl}
                          key={repo.fullName}
                          oidcAudience={dashboard.oidcAudience}
                          onSaved={(repoFullName, saved) => {
                            setDashboard(prev => prev
                              ? {
                                  ...prev,
                                  installations: prev.installations.map(inst => ({
                                    ...inst,
                                    repositories: inst.repositories.map(item =>
                                      item.fullName === repoFullName ? { ...item, provider: saved } : item,
                                    ),
                                  })),
                                }
                              : prev)
                          }}
                          repo={repo}
                        />
                      ))}
                </div>
              )}

              {dashboard && dashboardTab === 'provider' && (
                <Card>
                  <CardHeader>
                    <CardTitle>Default Provider</CardTitle>
                    <CardDescription>
                      Applied to all repositories under @
                      {dashboard.login}
                      {' '}
                      unless overridden per repository. API keys are encrypted at rest.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Input
                        label="Provider Endpoint"
                        leftIcon={<Icon className="size-4" icon="mingcute:world-2-line" />}
                        onChange={setUserEndpoint}
                        placeholder="https://api.example.com/v1"
                        value={userEndpoint}
                      />
                      <Input
                        label={dashboard.userProvider?.hasApiKey ? 'API Key (saved · enter to rotate)' : 'API Key'}
                        leftIcon={<Icon className="size-4" icon="mingcute:key-2-line" />}
                        onChange={setUserApiKey}
                        placeholder={dashboard.userProvider?.hasApiKey ? '••••••••••••••••' : 'sk-...'}
                        success={userSaved}
                        type="password"
                        value={userApiKey}
                      />
                    </div>
                    <ModelListEditor models={userModels} onChange={setUserModels} />
                  </CardContent>
                  <CardFooter className="justify-between">
                    <span className="text-xs text-muted-foreground">
                      {userSaved ? 'Default provider saved.' : 'OpenAI-compatible endpoint with Bearer auth.'}
                    </span>
                    <Button disabled={savingUser} onClick={saveUserProvider} variant="primary">
                      {savingUser ? 'Saving...' : 'Save Default Provider'}
                    </Button>
                  </CardFooter>
                </Card>
              )}

              {dashboard && dashboardTab === 'runs' && (
                <Card>
                  <CardContent className="p-0">
                    {dashboard.runs.length === 0
                      ? (
                          <div className="py-12 text-center text-sm text-muted-foreground">
                            No pull request runs recorded yet.
                          </div>
                        )
                      : (
                          <div className="divide-y divide-border">
                            {dashboard.runs.map(run => (
                              <button
                                className="flex w-full cursor-pointer items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors hover:bg-muted/40"
                                key={run.id}
                                onClick={() => navigate(`/runs/${run.id}`)}
                                type="button"
                              >
                                <div className="flex min-w-0 items-center gap-3">
                                  <Icon className="size-4 shrink-0 text-muted-foreground" icon="mingcute:git-pull-request-line" />
                                  <div className="min-w-0">
                                    <div className="truncate font-mono text-sm font-medium">
                                      {`${run.repository}#${run.pullNumber}`}
                                    </div>
                                    <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                                      <code className="font-mono">{run.headSha.slice(0, 7)}</code>
                                      <span>·</span>
                                      <span>{run.title}</span>
                                    </div>
                                  </div>
                                </div>
                                <AnimatedBadge size="sm" status={runBadgeStatus(run)}>
                                  {run.conclusion ?? run.status}
                                </AnimatedBadge>
                              </button>
                            ))}
                          </div>
                        )}
                  </CardContent>
                </Card>
              )}
            </motion.div>
          )}

          {route.kind === 'run' && (
            <motion.div
              animate={{ opacity: 1, y: 0 }}
              className="space-y-5"
              exit={{ opacity: 0, y: -6 }}
              initial={{ opacity: 0, y: 8 }}
              key={`run-${route.id}`}
              transition={{ duration: 0.22, ease: EASE_OUT }}
            >
              <Button onClick={() => navigate('/dashboard')} size="sm" variant="ghost">
                <Icon className="size-4" icon="mingcute:arrow-left-line" />
                Back
              </Button>

              {runError && (
                <Card variant="muted">
                  <CardContent className="text-sm text-muted-foreground">{runError}</CardContent>
                </Card>
              )}

              {runDetail && (
                <>
                  <Card>
                    <CardHeader>
                      <CardTitle className="font-mono text-base">
                        {`${runDetail.run.repository}#${runDetail.run.pullNumber}`}
                      </CardTitle>
                      <CardDescription>
                        {`Commit ${runDetail.run.headSha.slice(0, 7)}${runDetail.run.usage ? ` · ${runDetail.run.usage}` : ''}`}
                      </CardDescription>
                      <CardAction>
                        <div className="flex items-center gap-2">
                          <AnimatedBadge size="sm" status={runBadgeStatus(runDetail.run)}>
                            {runDetail.run.conclusion ?? runDetail.run.status}
                          </AnimatedBadge>
                          <a
                            href={`${runDetail.serverUrl}/${runDetail.run.repository}/pull/${runDetail.run.pullNumber}`}
                            rel="noreferrer"
                            target="_blank"
                          >
                            <Button size="sm" type="button" variant="secondary">
                              Open PR
                              <Icon className="size-3.5" icon="mingcute:arrow-right-up-line" />
                            </Button>
                          </a>
                        </div>
                      </CardAction>
                    </CardHeader>
                    {runDetail.run.error && (
                      <CardContent>
                        <pre className="overflow-x-auto rounded-xl border border-red-500/30 bg-red-500/5 p-3.5 font-mono text-xs text-red-600 dark:text-red-300">
                          <code>{runDetail.run.error}</code>
                        </pre>
                      </CardContent>
                    )}
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2">
                        <Icon className="size-4" icon="mingcute:terminal-box-line" />
                        {`Findings (${runDetail.run.findings.length})`}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="p-0">
                      {runDetail.run.findings.length === 0
                        ? (
                            <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                              <Icon className="size-4 text-emerald-500" icon="mingcute:check-circle-line" />
                              No findings on changed lines.
                            </div>
                          )
                        : (
                            <div className="divide-y divide-border">
                              {runDetail.run.findings.map((finding, index) => (
                                <div className="space-y-1.5 px-5 py-3.5" key={`${finding.path}:${finding.line}:${index}`}>
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                      <AnimatedBadge size="sm" status={finding.severity === 'error' ? 'danger' : 'warning'}>
                                        {finding.severity}
                                      </AnimatedBadge>
                                      <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs">
                                        {finding.ruleId}
                                      </code>
                                    </div>
                                    <a
                                      className="font-mono text-xs text-muted-foreground hover:text-foreground"
                                      href={`${runDetail.serverUrl}/${runDetail.run.repository}/blob/${runDetail.run.headSha}/${encodeURI(finding.path)}#L${finding.line}`}
                                      rel="noreferrer"
                                      target="_blank"
                                    >
                                      {`${finding.path}:${finding.line}`}
                                    </a>
                                  </div>
                                  <p className="text-sm text-foreground">{finding.message}</p>
                                  {finding.suggestion && (
                                    <p className="text-xs text-muted-foreground">{finding.suggestion}</p>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                    </CardContent>
                  </Card>
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </main>
    </div>
  )
}

function buildActionsSnippet(baseUrl: string, audience: string): string {
  return [
    'permissions:',
    '  id-token: write',
    '  checks: write',
    '  contents: read',
    '  pull-requests: write',
    '',
    '- name: Fetch alint provider config via OIDC',
    '  run: |',
    `    OIDC_TOKEN=$(curl -fsSL -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=${audience}" | jq -r .value)`,
    '    mkdir -p ~/.config/alint',
    `    curl -fsSL -H "Authorization: Bearer $OIDC_TOKEN" "${baseUrl}/api/v1/actions/provider-config?format=toml" > ~/.config/alint/config.toml`,
    '    chmod 600 ~/.config/alint/config.toml',
  ].join('\n')
}

function fromModelDrafts(drafts: readonly ModelDraft[]): ProviderModelEntry[] {
  return drafts
    .map(d => ({
      aliases: d.aliases.split(',').map(s => s.trim()).filter(Boolean),
      capabilities: d.capabilities.split(',').map(s => s.trim()).filter(Boolean),
      id: d.id.trim(),
    }))
    .filter(m => m.id.length > 0)
}

function ModelListEditor({
  models,
  onChange,
}: {
  models: ModelDraft[]
  onChange: (next: ModelDraft[]) => void
}) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">Models</span>
        <Button
          onClick={() => onChange([...models, { aliases: '', capabilities: 'tool-call', id: '' }])}
          size="sm"
          type="button"
          variant="ghost"
        >
          <Icon className="size-3.5" icon="mingcute:add-line" />
          Add model
        </Button>
      </div>
      <div className="space-y-2">
        {models.map((item, idx) => (
          <div className="grid items-end gap-2 rounded-xl border border-border bg-muted/30 p-3 sm:grid-cols-[1fr_140px_140px_auto]" key={idx}>
            <Input
              label="Model ID"
              leftIcon={<Icon className="size-4" icon="mingcute:ai-line" />}
              onChange={(val) => {
                const next = [...models]
                next[idx] = { ...item, id: val }
                onChange(next)
              }}
              placeholder="qwen/qwen4-35b-a3b"
              value={item.id}
            />
            <Input
              label="Aliases"
              onChange={(val) => {
                const next = [...models]
                next[idx] = { ...item, aliases: val }
                onChange(next)
              }}
              placeholder="default, fast"
              value={item.aliases}
            />
            <Input
              label="Capabilities"
              onChange={(val) => {
                const next = [...models]
                next[idx] = { ...item, capabilities: val }
                onChange(next)
              }}
              placeholder="tool-call"
              value={item.capabilities}
            />
            <Button
              aria-label="Remove model"
              disabled={models.length <= 1}
              onClick={() => onChange(models.filter((_, i) => i !== idx))}
              size="icon"
              type="button"
              variant="ghost"
            >
              <Icon className="size-4 text-muted-foreground" icon="mingcute:delete-2-line" />
            </Button>
          </div>
        ))}
      </div>
    </div>
  )
}

function parseRoute(pathname: string, search: string): Route {
  if (pathname === '/setup') {
    return { kind: 'setup' }
  }
  if (pathname === '/setup/done') {
    const token = new URLSearchParams(search).get('token') ?? ''
    return { kind: 'setup-done', token }
  }
  if (pathname === '/dashboard') {
    return { kind: 'dashboard' }
  }
  if (pathname.startsWith('/runs/')) {
    return { id: pathname.slice('/runs/'.length), kind: 'run' }
  }
  return { kind: 'home' }
}

function RepoConfigCard({ baseUrl, oidcAudience, onSaved, repo }: RepoConfigCardProps) {
  const [expanded, setExpanded] = useState(false)
  const [enabled, setEnabled] = useState(repo.provider?.enabled ?? true)
  const [useUserDefault, setUseUserDefault] = useState(repo.provider?.useUserDefault ?? true)
  const [endpoint, setEndpoint] = useState(repo.provider?.endpoint ?? '')
  const [models, setModels] = useState<ModelDraft[]>(() => toModelDrafts(repo.provider?.models, repo.provider?.model))
  const [apiKey, setApiKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [savedNotice, setSavedNotice] = useState(false)
  const [error, setError] = useState<null | string>(null)

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    setSavedNotice(false)
    try {
      const [owner, name] = repo.fullName.split('/')
      const res = await fetch(`/api/provider/repos/${encodeURIComponent(owner!)}/${encodeURIComponent(name!)}`, {
        body: JSON.stringify({
          apiKey: apiKey.trim() ? apiKey.trim() : undefined,
          enabled,
          endpoint: useUserDefault ? null : endpoint,
          models: useUserDefault ? null : fromModelDrafts(models),
          useUserDefault,
        }),
        headers: { 'Content-Type': 'application/json' },
        method: 'PUT',
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({})) as { error?: string }
        throw new Error(data.error ?? 'Failed to save repository settings.')
      }

      const data = await res.json() as { provider: RepoProviderView }
      setApiKey('')
      setSavedNotice(true)
      onSaved(repo.fullName, data.provider)
    }
    catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    }
    finally {
      setSaving(false)
    }
  }

  const activeModelsCount = fromModelDrafts(models).length

  return (
    <Card>
      <button
        className="flex w-full cursor-pointer items-center justify-between gap-4 px-5 py-4 text-left"
        onClick={() => setExpanded(prev => !prev)}
        type="button"
      >
        <div className="flex min-w-0 items-center gap-3">
          <Icon className="size-4 shrink-0 text-muted-foreground" icon="mingcute:git-branch-line" />
          <div className="min-w-0">
            <div className="truncate font-mono text-sm font-medium text-foreground">
              {repo.fullName}
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {useUserDefault
                ? 'Using default provider'
                : endpoint
                  ? `Custom · ${activeModelsCount} ${activeModelsCount === 1 ? 'model' : 'models'}`
                  : 'Custom provider'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <AnimatedBadge size="sm" status={enabled ? 'success' : 'neutral'}>
            {enabled ? 'Enabled' : 'Disabled'}
          </AnimatedBadge>
          <Icon
            className={`size-4 text-muted-foreground transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
            icon="mingcute:down-line"
          />
        </div>
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            animate={{ height: 'auto', opacity: 1 }}
            className="overflow-hidden border-t border-border"
            exit={{ height: 0, opacity: 0 }}
            initial={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: EASE_OUT }}
          >
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-6">
                <Switch
                  checked={enabled}
                  label="Enable alint"
                  onCheckedChange={setEnabled}
                />
                <Switch
                  checked={useUserDefault}
                  label="Use default provider"
                  onCheckedChange={setUseUserDefault}
                />
              </div>

              {!useUserDefault && (
                <div className="space-y-4 pt-1">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Input
                      label="Provider Endpoint"
                      leftIcon={<Icon className="size-4" icon="mingcute:world-2-line" />}
                      onChange={setEndpoint}
                      placeholder="https://api.example.com/v1"
                      value={endpoint}
                    />
                    <Input
                      label={repo.provider?.hasApiKey ? 'API Key (saved · enter to rotate)' : 'API Key'}
                      leftIcon={<Icon className="size-4" icon="mingcute:key-2-line" />}
                      onChange={setApiKey}
                      placeholder={repo.provider?.hasApiKey ? '••••••••••••••••' : 'sk-...'}
                      type="password"
                      value={apiKey}
                    />
                  </div>
                  <ModelListEditor models={models} onChange={setModels} />
                </div>
              )}

              {error && (
                <p className="text-xs text-destructive">{error}</p>
              )}

              <div className="flex items-center justify-between gap-3">
                <div className="text-xs text-muted-foreground">
                  {savedNotice ? 'Saved.' : 'Changes apply immediately to webhooks and GitHub Actions OIDC.'}
                </div>
                <Button disabled={saving} onClick={handleSave} size="sm" variant="primary">
                  {saving ? 'Saving...' : 'Save'}
                </Button>
              </div>

              <div className="space-y-2 border-t border-border pt-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <Icon className="size-4" icon="devicon:githubactions" />
                    Use in GitHub Actions (OIDC · no secrets required)
                  </span>
                  <CopyButton
                    labels={{ copied: 'Copied', copy: 'Copy YAML' }}
                    showLabel
                    value={buildActionsSnippet(baseUrl, oidcAudience)}
                  />
                </div>
                <pre className="overflow-x-auto rounded-xl border border-border bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed text-zinc-100">
                  <code>{buildActionsSnippet(baseUrl, oidcAudience)}</code>
                </pre>
              </div>
            </CardContent>
          </motion.div>
        )}
      </AnimatePresence>
    </Card>
  )
}

function runBadgeStatus(run: Pick<RunRecord, 'conclusion' | 'status'>) {
  if (run.conclusion === 'failure' || run.status === 'failed') {
    return 'danger' as const
  }
  if (run.conclusion === 'success') {
    return 'success' as const
  }
  if (run.status === 'in_progress') {
    return 'loading' as const
  }
  return 'neutral' as const
}

function toModelDrafts(models: readonly ProviderModelEntry[] | undefined, fallbackModel?: null | string): ModelDraft[] {
  if (models && models.length > 0) {
    return models.map(m => ({
      aliases: m.aliases.join(', '),
      capabilities: m.capabilities.join(', '),
      id: m.id,
    }))
  }

  return [{
    aliases: 'default',
    capabilities: 'tool-call',
    id: fallbackModel ?? '',
  }]
}

import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  GitPullRequest,
  Lock,
  LogOut,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  Webhook,
  Zap,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'

import { AnimatedBadge } from './components/beui/animated-badge'
import { MotionButton } from './components/beui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from './components/beui/card'
import { CopyButton } from './components/beui/copy-button'
import { PillTabs } from './components/beui/pill-tabs'
import { EASE_OUT } from './lib/ease'

interface DashboardResponse {
  installations: InstallationSummary[]
  installUrl: null | string
  login: string
  runs: RunRecord[]
  serverUrl: string
}

interface Finding {
  line: number
  message: string
  path: string
  ruleId: string
  severity: 'error' | 'warn'
  suggestion?: string
}

interface InstallationSummary {
  accountLogin: string
  htmlUrl: string
  id: number
  repositories: string[]
}

interface ManifestResponse {
  actionUrl: string
  baseUrl: string
  githubServerUrl: string
  manifest: Record<string, unknown>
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
  user: null | { login: string }
}

export function App() {
  const { dark, toggle } = useTheme()
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.pathname, window.location.search))
  const [status, setStatus] = useState<null | StatusResponse>(null)
  const [manifest, setManifest] = useState<ManifestResponse | null>(null)
  const [setupResult, setSetupResult] = useState<null | SetupResultResponse>(null)
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null)
  const [dashboardError, setDashboardError] = useState<null | string>(null)
  const [dashboardTab, setDashboardTab] = useState<'installations' | 'runs'>('installations')
  const [runDetail, setRunDetail] = useState<null | { run: RunRecord, serverUrl: string }>(null)
  const [runError, setRunError] = useState<null | string>(null)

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
      .then(setStatus)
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

  const activeNavTab: 'dashboard' | 'home' | 'setup' = route.kind === 'setup' || route.kind === 'setup-done'
    ? 'setup'
    : route.kind === 'dashboard' || route.kind === 'run'
      ? 'dashboard'
      : 'home'

  const baseUrl = manifest?.baseUrl ?? status?.baseUrl ?? window.location.origin

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border bg-background/80 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          <button
            className="flex cursor-pointer items-center gap-2.5 text-left"
            onClick={() => navigate('/')}
            type="button"
          >
            <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
              <Sparkles className="size-3.5" />
            </span>
            <span className="text-sm font-semibold tracking-tight">alint</span>
            <span className="hidden rounded-md border border-border bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline">
              GitHub App
            </span>
          </button>

          <PillTabs
            items={[
              { id: 'home', label: 'Overview' },
              { id: 'setup', label: 'Setup' },
              { id: 'dashboard', label: 'Dashboard' },
            ]}
            layoutId="top-nav-pill"
            onChange={(tab) => {
              if (tab === 'home') {
                navigate('/')
              }
              else if (tab === 'setup') {
                navigate('/setup')
              }
              else {
                navigate('/dashboard')
              }
            }}
            value={activeNavTab}
          />

          <div className="flex items-center gap-2">
            <MotionButton
              aria-label="Toggle theme"
              className="size-8 p-0"
              onClick={toggle}
              size="sm"
              variant="ghost"
            >
              {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </MotionButton>

            {status?.user
              ? (
                  <form action="/auth/logout" className="flex items-center gap-2" method="post">
                    <span className="hidden text-xs font-medium text-muted-foreground sm:inline">
                      @
                      {status.user.login}
                    </span>
                    <MotionButton size="sm" type="submit" variant="secondary">
                      <LogOut className="size-3.5" />
                      <span className="hidden sm:inline">Sign out</span>
                    </MotionButton>
                  </form>
                )
              : status?.oauthEnabled
                ? (
                    <a href="/auth/login">
                      <MotionButton size="sm" type="button" variant="primary">
                        Sign in with GitHub
                      </MotionButton>
                    </a>
                  )
                : (
                    <MotionButton onClick={() => navigate('/setup')} size="sm" variant="primary">
                      Setup App
                    </MotionButton>
                  )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
        <AnimatePresence mode="wait">
          {route.kind === 'home' && (
            <motion.div
              animate={{ opacity: 1, y: 0 }}
              className="space-y-6"
              exit={{ opacity: 0, y: -6 }}
              initial={{ opacity: 0, y: 8 }}
              key="home"
              transition={{ duration: 0.22, ease: EASE_OUT }}
            >
              <Card className="overflow-hidden">
                <CardContent className="p-6 sm:p-8">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <AnimatedBadge
                      pulse={Boolean(status?.configured)}
                      tone={status?.configured ? 'emerald' : 'amber'}
                    >
                      {status?.configured ? 'Connected · Listening for Webhooks' : 'Setup Mode · Ready to Register'}
                    </AnimatedBadge>
                    <span className="font-mono text-xs text-muted-foreground">octokit · hono</span>
                  </div>

                  <h1 className="mt-4 text-2xl font-semibold tracking-tight sm:text-3xl">
                    Automated alint reviews for every pull request
                  </h1>
                  <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                    Runs model-backed alint rules on internal and external fork pull requests using each repository&apos;s
                    trusted base-branch configuration, then publishes Check Runs and inline annotations automatically.
                  </p>

                  <div className="mt-6 flex flex-wrap items-center gap-3">
                    {!status?.configured && manifest && (
                      <form action={manifest.actionUrl} method="post">
                        <input name="manifest" type="hidden" value={JSON.stringify(manifest.manifest)} />
                        <MotionButton type="submit" variant="primary">
                          <Sparkles className="size-4" />
                          Create GitHub App on GitHub
                        </MotionButton>
                      </form>
                    )}

                    {status?.configured && status.oauthEnabled && (
                      <MotionButton
                        onClick={() => {
                          if (status.user) {
                            navigate('/dashboard')
                          }
                          else {
                            window.location.href = '/auth/login'
                          }
                        }}
                        variant="primary"
                      >
                        {status.user ? `Open Dashboard (@${status.user.login})` : 'Sign in with GitHub'}
                        <ArrowUpRight className="size-4" />
                      </MotionButton>
                    )}

                    {status?.installUrl && (
                      <a href={status.installUrl} rel="noreferrer" target="_blank">
                        <MotionButton type="button" variant="secondary">
                          Install on Repositories
                          <ArrowUpRight className="size-3.5" />
                        </MotionButton>
                      </a>
                    )}

                    <MotionButton onClick={() => navigate('/setup')} variant="secondary">
                      View Manifest & Endpoints
                    </MotionButton>
                  </div>
                </CardContent>
              </Card>

              <div className="grid gap-4 sm:grid-cols-3">
                <Card>
                  <CardHeader>
                    <div>
                      <CardTitle className="flex items-center gap-2">
                        <ShieldCheck className="size-4 text-emerald-500" />
                        Fork PR Safe
                      </CardTitle>
                      <CardDescription>
                        Base branch config and dependencies stay isolated. Only regular JS/TS PR source files are overlaid.
                      </CardDescription>
                    </div>
                  </CardHeader>
                  <CardContent className="pt-2" />
                </Card>

                <Card>
                  <CardHeader>
                    <div>
                      <CardTitle className="flex items-center gap-2">
                        <Zap className="size-4 text-amber-500" />
                        Warmup &amp; Cache
                      </CardTitle>
                      <CardDescription>
                        Warms serverless GPU endpoints before linting and persists per-repository .alintcache between runs.
                      </CardDescription>
                    </div>
                  </CardHeader>
                  <CardContent className="pt-2" />
                </Card>

                <Card>
                  <CardHeader>
                    <div>
                      <CardTitle className="flex items-center gap-2">
                        <Lock className="size-4 text-sky-500" />
                        OAuth + Manifest
                      </CardTitle>
                      <CardDescription>
                        One-click GitHub App registration with encrypted HttpOnly OAuth sessions and live run details.
                      </CardDescription>
                    </div>
                  </CardHeader>
                  <CardContent className="pt-2" />
                </Card>
              </div>
            </motion.div>
          )}

          {route.kind === 'setup' && (
            <motion.div
              animate={{ opacity: 1, y: 0 }}
              className="space-y-6"
              exit={{ opacity: 0, y: -6 }}
              initial={{ opacity: 0, y: 8 }}
              key="setup"
              transition={{ duration: 0.22, ease: EASE_OUT }}
            >
              <div>
                <h1 className="text-xl font-semibold tracking-tight">GitHub App Manifest Setup</h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  Register a GitHub App with prefilled permissions, webhook URL, and OAuth callback in one step.
                </p>
              </div>

              <Card>
                <CardHeader>
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <Webhook className="size-4" />
                      Endpoints
                    </CardTitle>
                    <CardDescription>
                      Set
                      {' '}
                      <code className="font-mono">APP_BASE_URL</code>
                      {' '}
                      in production so GitHub registers your public URL.
                    </CardDescription>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  {[
                    { label: 'Webhook URL', value: `${baseUrl}/webhooks/github` },
                    { label: 'OAuth Callback', value: `${baseUrl}/auth/callback` },
                    { label: 'Manifest Redirect', value: `${baseUrl}/setup/callback` },
                  ].map(item => (
                    <div
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-3.5 py-2.5"
                      key={item.label}
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                          {item.label}
                        </div>
                        <code className="block truncate font-mono text-xs text-foreground">{item.value}</code>
                      </div>
                      <CopyButton showLabel value={item.value} />
                    </div>
                  ))}
                </CardContent>
                <CardFooter className="justify-between">
                  <span className="text-xs text-muted-foreground">
                    Permissions: Checks (write), Contents (read), Pull requests (write)
                  </span>
                  {manifest && (
                    <form action={manifest.actionUrl} method="post">
                      <input name="manifest" type="hidden" value={JSON.stringify(manifest.manifest)} />
                      <MotionButton type="submit" variant="primary">
                        Create GitHub App on GitHub
                        <ArrowUpRight className="size-4" />
                      </MotionButton>
                    </form>
                  )}
                </CardFooter>
              </Card>
            </motion.div>
          )}

          {route.kind === 'setup-done' && (
            <motion.div
              animate={{ opacity: 1, y: 0 }}
              className="space-y-6"
              exit={{ opacity: 0, y: -6 }}
              initial={{ opacity: 0, y: 8 }}
              key="setup-done"
              transition={{ duration: 0.22, ease: EASE_OUT }}
            >
              <Card>
                <CardHeader>
                  <div>
                    <AnimatedBadge tone="emerald">GitHub App Created</AnimatedBadge>
                    <CardTitle className="mt-3 text-lg">
                      {setupResult ? `Saved credentials for ${setupResult.slug}` : 'Setup token expired'}
                    </CardTitle>
                    <CardDescription>
                      {setupResult
                        ? 'Copy these environment variables into your deployment secret store and restart the server.'
                        : 'Return to /setup to generate a new Manifest registration.'}
                    </CardDescription>
                  </div>
                  {setupResult && <CopyButton label="Copy .env" showLabel value={setupResult.envSnippet} />}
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
                        <MotionButton type="button" variant="primary">
                          Install on Repositories
                          <ArrowUpRight className="size-4" />
                        </MotionButton>
                      </a>
                      <MotionButton onClick={() => navigate('/')} variant="secondary">
                        Back to Overview
                      </MotionButton>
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
                <div>
                  <h1 className="text-xl font-semibold tracking-tight">Dashboard</h1>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {dashboard ? `Signed in as @${dashboard.login}` : 'Manage installations and inspect recent alint runs.'}
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  <PillTabs
                    items={[
                      { badge: dashboard?.installations.length, id: 'installations', label: 'Installations' },
                      { badge: dashboard?.runs.length, id: 'runs', label: 'Recent Runs' },
                    ]}
                    layoutId="dashboard-sub-tab"
                    onChange={setDashboardTab}
                    value={dashboardTab}
                  />
                  {dashboard?.installUrl && (
                    <a href={dashboard.installUrl} rel="noreferrer" target="_blank">
                      <MotionButton size="sm" type="button" variant="primary">
                        Add Repos
                        <ArrowUpRight className="size-3.5" />
                      </MotionButton>
                    </a>
                  )}
                </div>
              </div>

              {dashboardError && (
                <Card variant="muted">
                  <CardContent className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
                      <AlertTriangle className="size-4 text-amber-500" />
                      <span>{dashboardError}</span>
                    </div>
                    <MotionButton onClick={() => navigate('/setup')} size="sm" variant="primary">
                      Go to Setup
                    </MotionButton>
                  </CardContent>
                </Card>
              )}

              {dashboard && dashboardTab === 'installations' && (
                <div className="grid gap-4">
                  {dashboard.installations.length === 0
                    ? (
                        <Card variant="muted">
                          <CardContent className="py-10 text-center text-sm text-muted-foreground">
                            No installations found for @
                            {dashboard.login}
                            {' '}
                            yet.
                          </CardContent>
                        </Card>
                      )
                    : dashboard.installations.map(item => (
                        <Card key={item.id}>
                          <CardHeader>
                            <div>
                              <CardTitle>{item.accountLogin}</CardTitle>
                              <CardDescription>
                                {item.repositories.length}
                                {' '}
                                connected
                                {item.repositories.length === 1 ? 'repository' : 'repositories'}
                              </CardDescription>
                            </div>
                            <a href={item.htmlUrl} rel="noreferrer" target="_blank">
                              <MotionButton size="sm" type="button" variant="secondary">
                                Configure
                                <ArrowUpRight className="size-3.5" />
                              </MotionButton>
                            </a>
                          </CardHeader>
                          <CardContent className="flex flex-wrap gap-1.5 pt-3">
                            {item.repositories.map(repo => (
                              <span
                                className="rounded-lg border border-border bg-muted/60 px-2.5 py-1 font-mono text-xs text-foreground"
                                key={repo}
                              >
                                {repo}
                              </span>
                            ))}
                          </CardContent>
                        </Card>
                      ))}
                </div>
              )}

              {dashboard && dashboardTab === 'runs' && (
                <Card>
                  <CardContent className="p-0">
                    {dashboard.runs.length === 0
                      ? (
                          <div className="py-12 text-center text-sm text-muted-foreground">
                            No pull request runs recorded since server start.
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
                                  <GitPullRequest className="size-4 shrink-0 text-muted-foreground" />
                                  <div className="min-w-0">
                                    <div className="truncate text-sm font-medium">
                                      {run.repository}
                                      #
                                      {run.pullNumber}
                                    </div>
                                    <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                                      <code className="font-mono">{run.headSha.slice(0, 7)}</code>
                                      <span>·</span>
                                      <span>{run.title}</span>
                                    </div>
                                  </div>
                                </div>
                                <AnimatedBadge
                                  pulse={run.status === 'in_progress'}
                                  tone={
                                    run.conclusion === 'failure' || run.status === 'failed'
                                      ? 'red'
                                      : run.conclusion === 'success'
                                        ? 'emerald'
                                        : run.status === 'in_progress'
                                          ? 'amber'
                                          : 'neutral'
                                  }
                                >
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
              <MotionButton onClick={() => navigate('/dashboard')} size="sm" variant="ghost">
                <ArrowLeft className="size-3.5" />
                Back to Dashboard
              </MotionButton>

              {runError && (
                <Card variant="muted">
                  <CardContent className="text-sm text-muted-foreground">{runError}</CardContent>
                </Card>
              )}

              {runDetail && (
                <>
                  <Card>
                    <CardHeader>
                      <div>
                        <CardTitle className="text-lg">
                          {runDetail.run.repository}
                          #
                          {runDetail.run.pullNumber}
                        </CardTitle>
                        <CardDescription>
                          Commit
                          {' '}
                          <code className="font-mono">{runDetail.run.headSha.slice(0, 7)}</code>
                          {runDetail.run.usage ? ` · ${runDetail.run.usage}` : ''}
                        </CardDescription>
                      </div>
                      <div className="flex items-center gap-2">
                        <AnimatedBadge
                          pulse={runDetail.run.status === 'in_progress'}
                          tone={
                            runDetail.run.conclusion === 'failure' || runDetail.run.status === 'failed'
                              ? 'red'
                              : runDetail.run.conclusion === 'success'
                                ? 'emerald'
                                : 'amber'
                          }
                        >
                          {runDetail.run.conclusion ?? runDetail.run.status}
                        </AnimatedBadge>
                        <a
                          href={`${runDetail.serverUrl}/${runDetail.run.repository}/pull/${runDetail.run.pullNumber}`}
                          rel="noreferrer"
                          target="_blank"
                        >
                          <MotionButton size="sm" type="button" variant="secondary">
                            Open PR
                            <ArrowUpRight className="size-3.5" />
                          </MotionButton>
                        </a>
                      </div>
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
                        <Terminal className="size-4" />
                        Findings (
                        {runDetail.run.findings.length}
                        )
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="p-0 pt-3">
                      {runDetail.run.findings.length === 0
                        ? (
                            <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                              <CheckCircle2 className="size-4 text-emerald-500" />
                              No findings on changed lines.
                            </div>
                          )
                        : (
                            <div className="divide-y divide-border">
                              {runDetail.run.findings.map((finding, index) => (
                                <div className="space-y-1.5 px-5 py-3.5" key={`${finding.path}:${finding.line}:${index}`}>
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                      <AnimatedBadge tone={finding.severity === 'error' ? 'red' : 'amber'}>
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
                                      {finding.path}
                                      :
                                      {finding.line}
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

function useTheme() {
  const [dark, setDark] = useState(() => {
    if (typeof window === 'undefined') {
      return false
    }
    const stored = window.localStorage.getItem('alint-theme')
    if (stored === 'dark' || stored === 'light') {
      return stored === 'dark'
    }
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  })

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    window.localStorage.setItem('alint-theme', dark ? 'dark' : 'light')
  }, [dark])

  return { dark, toggle: () => setDark(prev => !prev) }
}

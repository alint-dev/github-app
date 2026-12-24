import type { OwnerProviderView, OwnerResponse, Paged, RepoListItem, RunSummary } from '@/app/api'
import type { ProviderDraft } from '@/components/provider-form'

import type { OwnerScope } from './scope'

import { Icon } from '@iconify/react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { putJson, useResource } from '@/app/api'
import { formatNumber, formatPercent, problemRate } from '@/app/format'
import { useLoginRedirect, useMe } from '@/app/me'
import { apiOwner, ownerPath, repoPath } from '@/app/paths'
import { useSave } from '@/app/use-save'
import { ListCard, ListSkeleton, NoRuns, Pagination, RunRow } from '@/components/lists'
import { PeriodPicker, ScopeMetrics } from '@/components/metrics'
import { StatefulButton } from '@/components/motion/button/stateful'
import { Card, CardContent, CardFooter } from '@/components/motion/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/motion/dropdown-menu'
import { fromModelDrafts, ProviderFields, toModelDrafts } from '@/components/provider-form'
import { RelativeTime } from '@/components/relative-time'
import { RunStatus, StatusLabel } from '@/components/status'
import { CodeBlock, EmptyState, Field, Notice, SectionHeading, Skeleton } from '@/components/ui'

import { useQueryParam } from './scope'

const SORTS = {
  activity: 'Recent activity',
  name: 'Name',
  problems: 'Problem rate',
  usage: 'Token usage',
} as const

type Sort = keyof typeof SORTS

export function FormSkeleton() {
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
      </div>
      <Skeleton className="h-28" />
    </div>
  )
}

/** Whether an owner default can actually serve runs: raw TOML, or an endpoint with a key. */
export function isProviderUsable(provider: null | OwnerProviderView | undefined): boolean {
  return Boolean(provider && (provider.hasProviderConfig || (provider.endpoint && provider.hasApiKey)))
}

export function OwnerOverviewPage({ scope }: { scope: OwnerScope }) {
  const [days, setDays] = useQueryParam('days', '30')
  const overview = useResource<OwnerResponse>(`${apiOwner(scope.host, scope.owner)}?days=${days}`)
  useLoginRedirect(overview.error)

  return (
    <div className="space-y-10">
      {overview.data && !isProviderUsable(overview.data.provider) && (
        <Notice title="No default provider for this owner" variant="warning">
          {overview.data.canManage
            ? (
                <>
                  Repositories without their own provider are skipped until you
                  {' '}
                  <Link className="font-medium underline underline-offset-4" to={ownerPath(scope.host, scope.owner, 'settings')}>set a default provider</Link>
                  .
                </>
              )
            : 'Repositories without their own provider are skipped. Ask an owner of this account to set a default provider.'}
        </Notice>
      )}

      <section className="space-y-4">
        <SectionHeading
          actions={<PeriodPicker days={Number(days)} onChange={value => setDays(String(value))} />}
          description="Problem rate counts linted runs that reported at least one finding. Skipped and errored runs are left out."
        >
          Activity
        </SectionHeading>
        {overview.error && overview.error.status !== 401
          ? <Notice title="Could not load activity" variant="destructive">{overview.error.message}</Notice>
          : <ScopeMetrics showRepositories stats={overview.data?.stats} />}
      </section>

      <RepoTable days={days} scope={scope} />
    </div>
  )
}

export function OwnerRunsPage({ scope }: { scope: OwnerScope }) {
  const [page, setPage] = useQueryParam('page', '1')
  const runs = useResource<Paged & { runs: RunSummary[] }>(`${apiOwner(scope.host, scope.owner)}/runs?page=${page}`)
  useLoginRedirect(runs.error)

  if (!runs.data)
    return <ListSkeleton />
  if (runs.data.runs.length === 0)
    return <NoRuns />
  return (
    <div className="space-y-3">
      <ListCard dimmed={runs.refreshing}>
        {runs.data.runs.map(run => <RunRow context="owner" key={run.id} run={run} />)}
      </ListCard>
      <Pagination onPage={value => setPage(String(value))} page={runs.data} />
    </div>
  )
}

export function OwnerSettingsPage({ scope }: { scope: OwnerScope }) {
  const { data: me } = useMe()
  const overview = useResource<OwnerResponse>(`${apiOwner(scope.host, scope.owner)}?days=7`)
  useLoginRedirect(overview.error)
  const saved = overview.data?.provider ?? null
  const canManage = overview.data?.canManage ?? false
  const [draft, setDraft] = useState<null | ProviderDraft>(null)
  const [dirty, setDirty] = useState(false)
  const save = useSave('Default provider saved')

  useEffect(() => {
    if (overview.data && !draft) {
      setDraft({
        apiKey: '',
        endpoint: overview.data.provider?.endpoint ?? '',
        models: toModelDrafts(overview.data.provider?.models, overview.data.provider?.model),
      })
    }
  }, [overview.data, draft])

  const handleSave = () => save.run(async () => {
    if (!draft)
      return
    const { provider } = await putJson<{ provider: OwnerProviderView }>(`${apiOwner(scope.host, scope.owner)}/provider`, {
      apiKey: draft.apiKey.trim() || undefined,
      endpoint: draft.endpoint,
      models: fromModelDrafts(draft.models),
    })
    setDraft({ ...draft, apiKey: '' })
    setDirty(false)
    overview.setData(prev => ({ ...prev, provider }))
  })

  return (
    <div className="space-y-10">
      <section className="space-y-4">
        <SectionHeading description="Every repository of this owner uses it, unless the repository sets its own provider. Any OpenAI-compatible endpoint with Bearer auth works. API keys are encrypted at rest.">
          Default provider
        </SectionHeading>

        {overview.data && !canManage && (
          <Notice title="Read only">
            {overview.data.owner.type === 'Organization'
              ? 'Only organization owners can change the default provider.'
              : 'Only the account owner can change the default provider.'}
          </Notice>
        )}

        <Card variant="muted">
          <CardContent>
            {draft
              ? (
                  <fieldset className="contents" disabled={!canManage}>
                    <ProviderFields
                      draft={draft}
                      hasSavedKey={Boolean(saved?.hasApiKey)}
                      onChange={(next) => {
                        setDraft(next)
                        setDirty(true)
                      }}
                    />
                  </fieldset>
                )
              : <FormSkeleton />}
          </CardContent>
          <CardFooter className="justify-between gap-4 border-t border-border pt-6">
            <span className="text-xs text-muted-foreground">
              {saved?.updatedAt
                ? (
                    <>
                      Last saved
                      {' '}
                      <RelativeTime iso={saved.updatedAt} />
                    </>
                  )
                : 'Not saved yet'}
            </span>
            <StatefulButton
              disabled={!canManage || (!dirty && save.state === 'idle')}
              errorText="Try again"
              loadingText="Saving"
              onClick={handleSave}
              state={save.state}
              successText="Saved"
            >
              Save changes
            </StatefulButton>
          </CardFooter>
        </Card>
      </section>

      <section className="space-y-3">
        <SectionHeading description="Workflows can fetch the provider for their repository over OIDC, without storing API keys as secrets.">
          Use from GitHub Actions
        </SectionHeading>
        {me
          ? <CodeBlock code={buildActionsSnippet(me.baseUrl, me.oidcAudience)} copyLabel="Copy YAML" title="workflow.yml" />
          : <Skeleton className="h-64 w-full rounded-xl" />}
      </section>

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
    'steps:',
    '  - name: Fetch alint provider config via OIDC',
    '    run: |',
    `      OIDC_TOKEN=$(curl -fsSL -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \\`,
    `        "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=${audience}" | jq -r .value)`,
    '      mkdir -p ~/.config/alint',
    `      curl -fsSL -H "Authorization: Bearer $OIDC_TOKEN" \\`,
    `        "${baseUrl}/api/v1/actions/provider-config?format=toml" > ~/.config/alint/config.toml`,
    '      chmod 600 ~/.config/alint/config.toml',
  ].join('\n')
}

function RepoRow({ days, repo, scope }: { days: string, repo: RepoListItem, scope: OwnerScope }) {
  const activity = repo.activity
  const rate = activity ? problemRate(activity) : undefined
  const tokens = activity ? activity.inputTokens + activity.outputTokens : 0

  return (
    <Link
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 py-3 transition-colors hover:bg-foreground/[0.03] sm:grid-cols-[minmax(0,1fr)_8rem_5.5rem_5.5rem_1rem] sm:px-5"
      to={`${repoPath(scope.host, repo.fullName)}${days === '30' ? '' : `?days=${days}`}`}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <span className="truncate">{repo.name}</span>
          {repo.private && <Icon aria-label="Private" className="size-3.5 shrink-0 text-muted-foreground" icon="mingcute:lock-line" />}
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {!repo.enabled && (
            <>
              <StatusLabel label="Disabled" status="idle" tone={false} />
              <span aria-hidden>·</span>
            </>
          )}
          {repo.providerSource === 'repo' && (
            <>
              <span className="shrink-0">Custom provider</span>
              {repo.description && <span aria-hidden>·</span>}
            </>
          )}
          {repo.description && <span className="truncate">{repo.description}</span>}
        </div>
      </div>
      <div className="min-w-0">
        {activity?.lastRun
          ? (
              <div className="space-y-0.5">
                <RunStatus run={activity.lastRun} />
                <div className="hidden text-xs text-muted-foreground sm:block">
                  <time dateTime={activity.lastRun.startedAt}>{new Date(activity.lastRun.startedAt).toLocaleDateString('en', { day: 'numeric', month: 'short' })}</time>
                  {activity.activeRuns > 0 && ` · ${activity.activeRuns} running`}
                </div>
              </div>
            )
          : <span className="text-xs text-muted-foreground">No runs</span>}
      </div>
      <span className="hidden text-right text-sm tabular-nums sm:block">{formatPercent(rate)}</span>
      <span className="hidden text-right text-sm tabular-nums sm:block">{activity ? formatNumber(tokens) : '—'}</span>
      <Icon className="hidden size-4 text-muted-foreground sm:block" icon="mingcute:right-line" />
    </Link>
  )
}

function RepoTable({ days, scope }: { days: string, scope: OwnerScope }) {
  const { data: me } = useMe()
  const [q, setQ] = useQueryParam('q', '')
  const [sort, setSort] = useQueryParam('sort', 'activity')
  const [page, setPage] = useQueryParam('page', '1')
  const [search, setSearch] = useState(q)

  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), 250)
    return () => clearTimeout(timer)
  }, [search, setQ])

  const params = new URLSearchParams({ days, page, perPage: '20', sort })
  if (q)
    params.set('q', q)
  const repos = useResource<Paged & { repositories: RepoListItem[] }>(`${apiOwner(scope.host, scope.owner)}/repos?${params}`)

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">
          Repositories
          {repos.data && <span className="ml-2 font-normal text-muted-foreground tabular-nums">{repos.data.total}</span>}
        </h2>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <div className="min-w-0 flex-1 sm:w-64">
            <Field
              aria-label="Find a repository"
              leftIcon={<Icon icon="mingcute:search-line" />}
              onChange={setSearch}
              placeholder="Find a repository…"
              value={search}
            />
          </div>
          <SortMenu onChange={setSort} value={sort as Sort} />
        </div>
      </div>

      {!repos.data
        ? <ListSkeleton rows={5} />
        : repos.data.repositories.length === 0
          ? (
              <EmptyState
                action={!q && me?.installUrl && (
                  <a className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" href={me.installUrl} rel="noreferrer" target="_blank">
                    Add repositories
                  </a>
                )}
                description={q ? `No repository name contains “${q}”.` : 'Give the GitHub App access to a repository and it shows up here.'}
                icon={<Icon icon={q ? 'mingcute:search-line' : 'mingcute:git-branch-line'} />}
                title={q ? 'No matches' : 'No repositories'}
              />
            )
          : (
              <>
                <ListCard dimmed={repos.refreshing}>
                  <div className="hidden grid-cols-[minmax(0,1fr)_8rem_5.5rem_5.5rem_1rem] gap-4 px-5 py-2 text-xs text-muted-foreground sm:grid">
                    <span>Repository</span>
                    <span>Last run</span>
                    <span className="text-right">Problem rate</span>
                    <span className="text-right">Tokens</span>
                    <span />
                  </div>
                  {repos.data.repositories.map(repo => <RepoRow days={days} key={repo.fullName} repo={repo} scope={scope} />)}
                </ListCard>
                <Pagination onPage={value => setPage(String(value))} page={repos.data} />
              </>
            )}
    </section>
  )
}

function SortMenu({ onChange, value }: { onChange: (sort: string) => void, value: Sort }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>
        <button
          className="group flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-sm outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          type="button"
        >
          <Icon className="size-3.5 text-muted-foreground" icon="mingcute:sort-descending-line" />
          <span className="hidden sm:inline">{SORTS[value] ?? SORTS.activity}</span>
          <Icon className="size-3.5 text-muted-foreground transition-transform duration-200 group-data-[state=open]:rotate-180" icon="mingcute:down-line" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuLabel>Sort by</DropdownMenuLabel>
        <DropdownMenuRadioGroup onValueChange={onChange} value={value}>
          {(Object.keys(SORTS) as Sort[]).map(key => (
            <DropdownMenuRadioItem closeOnSelect key={key} value={key}>{SORTS[key]}</DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

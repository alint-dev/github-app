import type { ReactNode } from 'react'

import type { Paged, PullDetailResponse, PullSummary, RepoProviderView, RepoResponse, RunSummary } from '@/app/api'
import type { ProviderDraft } from '@/components/provider-form'

import type { RepoScope } from './scope'

import { Icon } from '@iconify/react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { putJson, useResource } from '@/app/api'
import { pluralize } from '@/app/format'
import { useLoginRedirect, useMe } from '@/app/me'
import { apiRepo, ownerPath, repoPath, runPath } from '@/app/paths'
import { useSave } from '@/app/use-save'
import { ListCard, ListSkeleton, NoRuns, Pagination, PullRow, RunRow } from '@/components/lists'
import { PeriodPicker, ScopeMetrics } from '@/components/metrics'
import { ButtonLink } from '@/components/motion/button/base'
import { StatefulButton } from '@/components/motion/button/stateful'
import { Card, CardContent } from '@/components/motion/card'
import { Switch } from '@/components/motion/switch'
import { fromModelDrafts, ProviderFields, toModelDrafts } from '@/components/provider-form'
import { RelativeTime } from '@/components/relative-time'
import { RunStatus, StatusLabel } from '@/components/status'
import { EmptyState, Notice, RouterButtonLink, SectionHeading } from '@/components/ui'

import { FormSkeleton } from './owner'
import { useQueryParam } from './scope'

type PullListPage = Paged & { pulls: PullSummary[] }
type RunPage = Paged & { runs: RunSummary[] }

export function PullPage({ number, scope }: { number: number, scope: RepoScope }) {
  const { data: me } = useMe()
  const [page, setPage] = useQueryParam('page', '1')
  const pull = useResource<PullDetailResponse>(`${apiRepo(scope.host, scope.fullName)}/pulls/${number}?page=${page}`)
  useLoginRedirect(pull.error)
  const serverUrl = me?.serverUrl ?? 'https://github.com'

  if (pull.error && pull.error.status !== 401) {
    return (
      <EmptyState
        description={`alint has no runs recorded for pull request #${number}.`}
        icon={<Icon icon="mingcute:git-pull-request-line" />}
        title="No runs for this pull request"
      />
    )
  }
  if (!pull.data)
    return <ListSkeleton rows={3} />

  const { latest, pull: info } = pull.data
  return (
    <div className="space-y-8">
      <Card className="gap-4 px-5 py-4" variant="muted">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <h2 className="font-display text-lg font-semibold tracking-tight break-words">
              {info.title ?? `Pull request #${info.number}`}
              <span className="ml-2 font-normal text-muted-foreground">
                #
                {info.number}
              </span>
            </h2>
            <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
              {info.author && <span>{info.author}</span>}
              {info.author && <span aria-hidden>·</span>}
              <code className="font-mono">{info.headRef ?? latest.headSha.slice(0, 7)}</code>
              <Icon className="size-3.5" icon="mingcute:arrow-right-line" />
              <code className="font-mono">{info.baseRef}</code>
            </p>
          </div>
          <ButtonLink href={`${serverUrl}/${scope.fullName}/pull/${info.number}`} rel="noreferrer" size="sm" target="_blank" variant="secondary">
            <Icon className="size-3.5" icon="mingcute:github-fill" />
            Open on GitHub
            <Icon className="size-3.5" icon="mingcute:arrow-right-up-line" />
          </ButtonLink>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-background px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <RunStatus run={latest} size="md" />
            <span className="truncate text-sm text-muted-foreground">{latest.title}</span>
          </div>
          <RouterButtonLink size="sm" to={runPath(latest)} variant="ghost">
            Latest run
            <Icon className="size-3.5" icon="mingcute:right-line" />
          </RouterButtonLink>
        </div>
      </Card>

      <section className="space-y-3">
        <SectionHeading description="One run per pushed commit. A newer push supersedes a run still in progress.">
          {pluralize(pull.data.runCount, 'run')}
        </SectionHeading>
        <ListCard dimmed={pull.refreshing}>{pull.data.runs.map(run => <RunRow context="pull" key={run.id} run={run} />)}</ListCard>
        <Pagination onPage={value => setPage(String(value))} page={pull.data} />
      </section>
    </div>
  )
}

export function RepoOverviewPage({ scope }: { scope: RepoScope }) {
  const [days, setDays] = useQueryParam('days', '30')
  const repo = useResource<RepoResponse>(`${apiRepo(scope.host, scope.fullName)}?days=${days}`)
  const pulls = useResource<PullListPage>(`${apiRepo(scope.host, scope.fullName)}/pulls?perPage=5`)
  useLoginRedirect(repo.error)

  if (repo.error && repo.error.status !== 401) {
    return (
      <EmptyState
        description={repo.error.message}
        icon={<Icon icon="mingcute:lock-line" />}
        title="Repository unavailable"
      />
    )
  }

  return (
    <div className="space-y-10">
      {repo.data && <ProviderSummary repo={repo.data} scope={scope} />}

      <section className="space-y-4">
        <SectionHeading actions={<PeriodPicker days={Number(days)} onChange={value => setDays(String(value))} />}>
          Activity
        </SectionHeading>
        <ScopeMetrics showRepositories={false} stats={repo.data?.stats} />
      </section>

      <section className="space-y-3">
        <SectionHeading
          actions={pulls.data && pulls.data.total > pulls.data.pulls.length && (
            <Link className="text-xs text-muted-foreground transition-colors hover:text-foreground" to={repoPath(scope.host, scope.fullName, 'pulls')}>
              View all
              {' '}
              {pulls.data.total}
            </Link>
          )}
        >
          Recent pull requests
        </SectionHeading>
        {!pulls.data
          ? <ListSkeleton rows={3} />
          : pulls.data.pulls.length === 0
            ? <NoRuns repository={scope} />
            : <ListCard>{pulls.data.pulls.map(pull => <PullRow key={pull.pull.number} pull={pull} />)}</ListCard>}
      </section>
    </div>
  )
}

export function RepoPullsPage({ scope }: { scope: RepoScope }) {
  const [page, setPage] = useQueryParam('page', '1')
  const pulls = useResource<PullListPage>(`${apiRepo(scope.host, scope.fullName)}/pulls?page=${page}`)
  useLoginRedirect(pulls.error)

  if (!pulls.data)
    return <ListSkeleton />
  if (pulls.data.pulls.length === 0)
    return <NoRuns repository={scope} />
  return (
    <div className="space-y-3">
      <ListCard dimmed={pulls.refreshing}>{pulls.data.pulls.map(pull => <PullRow key={pull.pull.number} pull={pull} />)}</ListCard>
      <Pagination onPage={value => setPage(String(value))} page={pulls.data} />
    </div>
  )
}

export function RepoRunsPage({ scope }: { scope: RepoScope }) {
  const [page, setPage] = useQueryParam('page', '1')
  const runs = useResource<RunPage>(`${apiRepo(scope.host, scope.fullName)}/runs?page=${page}`)
  useLoginRedirect(runs.error)

  if (!runs.data)
    return <ListSkeleton />
  if (runs.data.runs.length === 0)
    return <NoRuns repository={scope} />
  return (
    <div className="space-y-3">
      <ListCard dimmed={runs.refreshing}>{runs.data.runs.map(run => <RunRow key={run.id} run={run} />)}</ListCard>
      <Pagination onPage={value => setPage(String(value))} page={runs.data} />
    </div>
  )
}

export function RepoSettingsPage({ scope }: { scope: RepoScope }) {
  const repo = useResource<RepoResponse>(`${apiRepo(scope.host, scope.fullName)}?days=7`)
  useLoginRedirect(repo.error)

  if (repo.error && repo.error.status !== 401)
    return <Notice title="Could not load settings" variant="destructive">{repo.error.message}</Notice>
  if (!repo.data)
    return <Card variant="muted"><CardContent><FormSkeleton /></CardContent></Card>
  return <RepoSettingsForm onSaved={provider => repo.setData(prev => ({ ...prev, provider }))} repo={repo.data} scope={scope} />
}

/** One line telling where this repository's provider comes from, and whether it runs at all. */
function ProviderSummary({ repo, scope }: { repo: RepoResponse, scope: RepoScope }) {
  const enabled = repo.provider?.enabled ?? true
  const followsOwner = repo.provider?.useUserDefault ?? true
  const settings = repoPath(scope.host, scope.fullName, 'settings')

  if (!enabled) {
    return (
      <Notice title="alint is turned off for this repository">
        Pull requests are not checked.
        {' '}
        <Link className="font-medium underline underline-offset-4" to={settings}>Change in settings</Link>
      </Notice>
    )
  }
  if (followsOwner && !repo.ownerProviderConfigured) {
    return (
      <Notice title="No provider" variant="warning">
        This repository follows the
        {' '}
        <Link className="font-medium underline underline-offset-4" to={ownerPath(scope.host, scope.owner, 'settings')}>
          {repo.owner.login}
          {' '}
          default provider
        </Link>
        , which is not set up, so runs are skipped.
      </Notice>
    )
  }
  return (
    <p className="flex items-center gap-2 text-xs text-muted-foreground">
      <StatusLabel label="Enabled" status="success" tone={false} />
      <span aria-hidden>·</span>
      {followsOwner
        ? (
            <span>
              Uses the
              {' '}
              <Link className="text-foreground hover:underline" to={ownerPath(scope.host, scope.owner, 'settings')}>
                {repo.owner.login}
                {' '}
                default provider
              </Link>
            </span>
          )
        : <span>Uses its own provider</span>}
    </p>
  )
}

function RepoSettingsForm({ onSaved, repo, scope }: { onSaved: (provider: RepoProviderView) => void, repo: RepoResponse, scope: RepoScope }) {
  const saved = repo.provider
  const [enabled, setEnabled] = useState(saved?.enabled ?? true)
  const [followOwner, setFollowOwner] = useState(saved?.useUserDefault ?? true)
  const [draft, setDraft] = useState<ProviderDraft>(() => ({
    apiKey: '',
    endpoint: saved?.endpoint ?? '',
    models: toModelDrafts(saved?.models, saved?.model),
  }))
  const [dirty, setDirty] = useState(false)
  const save = useSave(`Saved ${scope.fullName}`)
  const ownerSettings = ownerPath(scope.host, scope.owner, 'settings')

  useEffect(() => {
    setDirty(false)
  }, [saved?.updatedAt])

  const touch = () => setDirty(true)
  const handleSave = () => save.run(async () => {
    const { provider } = await putJson<{ provider: RepoProviderView }>(`${apiRepo(scope.host, scope.fullName)}/provider`, {
      apiKey: draft.apiKey.trim() || undefined,
      enabled,
      endpoint: followOwner ? null : draft.endpoint,
      models: followOwner ? null : fromModelDrafts(draft.models),
      useUserDefault: followOwner,
    })
    setDraft(prev => ({ ...prev, apiKey: '' }))
    onSaved(provider)
  })

  return (
    <div className="space-y-6">
      {!repo.canManage && (
        <Notice title="Read only">You need write access to this repository to change its settings.</Notice>
      )}

      <fieldset className="space-y-6" disabled={!repo.canManage}>
        <Card className="gap-0 divide-y divide-border py-0" variant="muted">
          <SettingRow
            checked={enabled}
            description="Run alint and publish a Check Run when pull requests are opened or updated."
            disabled={!repo.canManage}
            label="Run on pull requests"
            onCheckedChange={(value) => {
              setEnabled(value)
              touch()
            }}
          />
          <SettingRow
            checked={followOwner}
            description={repo.ownerProviderConfigured
              ? (
                  <>
                    Use the endpoint and models from the
                    {' '}
                    <Link className="text-foreground hover:underline" to={ownerSettings}>
                      {repo.owner.login}
                      {' '}
                      default provider
                    </Link>
                    .
                  </>
                )
              : (
                  <>
                    The
                    {' '}
                    <Link className="text-foreground hover:underline" to={ownerSettings}>
                      {repo.owner.login}
                      {' '}
                      default provider
                    </Link>
                    {' '}
                    is not set up yet. Turn this off to set a provider for this repository only.
                  </>
                )}
            disabled={!repo.canManage}
            label="Use owner default provider"
            onCheckedChange={(value) => {
              setFollowOwner(value)
              touch()
            }}
          />
        </Card>

        {!followOwner && (
          <section className="space-y-3">
            <SectionHeading description="Only this repository uses it. API keys are encrypted at rest.">Repository provider</SectionHeading>
            <Card variant="muted">
              <CardContent>
                <ProviderFields
                  draft={draft}
                  hasSavedKey={Boolean(saved?.hasApiKey)}
                  onChange={(next) => {
                    setDraft(next)
                    touch()
                  }}
                />
              </CardContent>
            </Card>
          </section>
        )}
      </fieldset>

      <div className="flex items-center justify-between gap-4">
        <span className="text-xs text-muted-foreground">
          {saved?.updatedAt
            ? (
                <>
                  Last saved
                  {' '}
                  <RelativeTime iso={saved.updatedAt} />
                </>
              )
            : 'Using defaults'}
        </span>
        <StatefulButton
          disabled={!repo.canManage || (!dirty && save.state === 'idle')}
          errorText="Try again"
          loadingText="Saving"
          onClick={handleSave}
          state={save.state}
          successText="Saved"
        >
          Save changes
        </StatefulButton>
      </div>
    </div>
  )
}

function SettingRow({
  checked,
  description,
  disabled,
  label,
  onCheckedChange,
}: {
  checked: boolean
  description: ReactNode
  disabled?: boolean
  label: string
  onCheckedChange: (checked: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-5 py-4">
      <div className="min-w-0">
        <div className="text-sm font-medium">{label}</div>
        <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
      </div>
      <Switch ariaLabel={label} checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} />
    </div>
  )
}

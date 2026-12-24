import type { ReactNode } from 'react'

import type { Finding, RunDetailResponse } from '@/app/api'

import type { RepoScope } from './scope'

import { Icon } from '@iconify/react'
import { Link } from 'react-router'

import { useResource } from '@/app/api'
import { countSeverities, formatDuration, formatNumber, groupByPath, pluralize } from '@/app/format'
import { useLoginRedirect } from '@/app/me'
import { apiRepo, pullPath } from '@/app/paths'
import { ButtonLink } from '@/components/motion/button/base'
import { Card } from '@/components/motion/card'
import { StatusIcon } from '@/components/motion/status-icon'
import { TextShimmer } from '@/components/motion/text-shimmer'
import { RelativeTime } from '@/components/relative-time'
import { RunStatus, StatusLabel } from '@/components/status'
import { EmptyState, Notice, PageHeader, Skeleton } from '@/components/ui'

export function RunDetailPage({ id, scope }: { id: string, scope: RepoScope }) {
  const { data, error } = useResource<RunDetailResponse>(`${apiRepo(scope.host, scope.fullName)}/runs/${encodeURIComponent(id)}`)
  useLoginRedirect(error)

  if (error && error.status !== 401) {
    return (
      <EmptyState
        description="It may belong to another repository, or it was recorded before run history was kept in the database."
        icon={<Icon icon="mingcute:search-line" />}
        title="Run not found"
      />
    )
  }
  return data ? <RunDetail {...data} /> : <DetailSkeleton />
}

function DetailSkeleton() {
  return (
    <div className="space-y-8">
      <Skeleton className="h-7 w-72" />
      <Skeleton className="h-16 w-full rounded-xl" />
      <Skeleton className="h-40 w-full rounded-2xl" />
    </div>
  )
}

function FileFindings({ blobUrl, findings, path }: { blobUrl: string, findings: Finding[], path: string }) {
  return (
    <Card className="gap-0 overflow-hidden py-0" variant="muted">
      <a
        className="flex items-center gap-2 border-b border-border bg-foreground/[0.03] px-4 py-2.5 font-mono text-xs transition-colors hover:text-foreground sm:px-5"
        href={blobUrl}
        rel="noreferrer"
        target="_blank"
      >
        <Icon className="size-3.5 shrink-0 text-muted-foreground" icon="mingcute:file-code-line" />
        <span className="min-w-0 truncate">{path}</span>
        <span className="ml-auto shrink-0 font-sans text-muted-foreground">{findings.length}</span>
      </a>
      <ul className="divide-y divide-border">
        {findings.map((finding, index) => (
          <li className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-3 px-4 py-3.5 sm:px-5" key={`${finding.ruleId}:${finding.line}:${index}`}>
            <a
              className="pt-0.5 font-mono text-xs text-muted-foreground tabular-nums hover:text-foreground"
              href={`${blobUrl}#L${finding.line}`}
              rel="noreferrer"
              target="_blank"
            >
              L
              {finding.line}
            </a>
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <StatusLabel
                  label={finding.severity === 'error' ? 'Error' : 'Warning'}
                  status={finding.severity === 'error' ? 'error' : 'warning'}
                />
                <code className="font-mono text-xs text-muted-foreground">{finding.ruleId}</code>
              </div>
              <p className="text-sm leading-relaxed">{finding.message}</p>
              {finding.suggestion && (
                <div className="flex gap-2 rounded-lg bg-background/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                  <Icon className="mt-px size-3.5 shrink-0" icon="mingcute:bulb-line" />
                  <span>{finding.suggestion}</span>
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function Meta({ children, label }: { children: ReactNode, label: string }) {
  return (
    <div className="min-w-0 bg-muted px-4 py-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 truncate text-sm">{children}</dd>
    </div>
  )
}

function RunDetail({ run, serverUrl }: RunDetailResponse) {
  const { errors, warnings } = countSeverities(run.findings)
  const repoUrl = `${serverUrl}/${run.repository}`
  const groups = groupByPath(run.findings)
  // A crashed or unfinished run has no meaningful "no findings" result.
  const showFindings = run.findings.length > 0 || run.status === 'completed'

  return (
    <div className="space-y-8">
      <PageHeader
        actions={(
          <ButtonLink href={`${repoUrl}/pull/${run.pull.number}`} rel="noreferrer" size="sm" target="_blank" variant="secondary">
            <Icon className="size-3.5" icon="mingcute:github-fill" />
            View pull request
            <Icon className="size-3.5" icon="mingcute:arrow-right-up-line" />
          </ButtonLink>
        )}
        description={(
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <RunStatus run={run} />
            <span>{run.title}</span>
          </span>
        )}
        eyebrow={(
          <Link className="hover:text-foreground" to={pullPath(run.host, run.repository, run.pull.number)}>
            Pull request #
            {run.pull.number}
          </Link>
        )}
        title={run.pull.title ?? `Pull request #${run.pull.number}`}
      />

      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-4">
        <Meta label="Commit">
          <a className="font-mono hover:underline" href={`${repoUrl}/commit/${run.headSha}`} rel="noreferrer" target="_blank">
            {run.headSha.slice(0, 7)}
          </a>
        </Meta>
        <Meta label="Started">
          <RelativeTime iso={run.startedAt} />
        </Meta>
        <Meta label="Duration">
          {run.finishedAt ? formatDuration(run.startedAt, run.finishedAt) : run.status === 'in_progress' ? <TextShimmer>Running…</TextShimmer> : '—'}
        </Meta>
        <Meta label="Tokens">
          {run.usage
            ? (
                <span title={`${run.usage.inputTokens.toLocaleString('en')} in · ${run.usage.outputTokens.toLocaleString('en')} out`}>
                  {formatNumber(run.usage.inputTokens + run.usage.outputTokens)}
                  {run.usage.ruleRuns !== undefined && (
                    <span className="text-muted-foreground">
                      {' · '}
                      {pluralize(run.usage.ruleRuns, 'rule')}
                    </span>
                  )}
                </span>
              )
            : '—'}
        </Meta>
      </dl>

      {run.error && (
        <Notice title="The run stopped with an error" variant="destructive">
          <pre className="mt-1 overflow-x-auto font-mono text-xs leading-relaxed whitespace-pre-wrap">{run.error}</pre>
        </Notice>
      )}

      {showFindings && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold">Findings</h2>
            {run.findings.length > 0 && (
              <div className="flex items-center gap-3 text-xs">
                {errors > 0 && <StatusLabel label={pluralize(errors, 'error')} status="error" />}
                {warnings > 0 && <StatusLabel label={pluralize(warnings, 'warning')} status="warning" />}
                <span className="text-muted-foreground">
                  in
                  {' '}
                  {pluralize(groups.length, 'file')}
                </span>
              </div>
            )}
          </div>

          {run.findings.length === 0
            ? (
                <EmptyState
                  description="alint found nothing to report on the changed lines."
                  icon={<StatusIcon decorative size={20} status="success" />}
                  title="No findings"
                />
              )
            : groups.map(([path, findings]) => (
                <FileFindings blobUrl={`${repoUrl}/blob/${run.headSha}/${encodeURI(path)}`} findings={findings} key={path} path={path} />
              ))}
        </section>
      )}
    </div>
  )
}

import type { ReactNode } from 'react'

import type { Paged, PullSummary, RunSummary } from '@/app/api'

import { Icon } from '@iconify/react'
import { Link } from 'react-router'

import { formatAbsolute, formatNumber, formatRelative, pluralize } from '@/app/format'
import { pullPath, repoPath, runPath } from '@/app/paths'
import { Button } from '@/components/motion/button/base'
import { Card } from '@/components/motion/card'
import { RunStatus } from '@/components/status'
import { EmptyState, Skeleton } from '@/components/ui'
import { cn } from '@/lib/utils'

export function ListCard({ children, dimmed = false }: { children: ReactNode, dimmed?: boolean }) {
  return (
    <Card className={cn('gap-0 divide-y divide-border overflow-hidden py-0 transition-opacity', dimmed && 'opacity-60')} variant="muted">
      {children}
    </Card>
  )
}

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <ListCard>
      {Array.from({ length: rows }, (_, i) => (
        <div className="flex items-center gap-3 px-5 py-3.5" key={i}>
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-56" />
            <Skeleton className="h-3 w-40" />
          </div>
          <Skeleton className="h-4 w-20" />
        </div>
      ))}
    </ListCard>
  )
}

export function NoRuns({ repository }: { repository?: { fullName: string, host: 'github' } }) {
  return (
    <EmptyState
      action={repository && (
        <Link className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" to={repoPath(repository.host, repository.fullName, 'settings')}>
          Check repository settings
        </Link>
      )}
      description="Runs appear here after the app checks a pull request on an enabled repository."
      icon={<Icon icon="mingcute:git-pull-request-line" />}
      title="No runs yet"
    />
  )
}

export function Pagination({ onPage, page }: { onPage: (page: number) => void, page: Paged }) {
  const pages = Math.max(1, Math.ceil(page.total / page.perPage))
  if (page.total <= page.perPage)
    return null
  const first = (page.page - 1) * page.perPage + 1
  const last = Math.min(page.total, page.page * page.perPage)
  return (
    <nav aria-label="Pagination" className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
      <span className="tabular-nums">
        {first}
        –
        {last}
        {' of '}
        {page.total.toLocaleString('en')}
      </span>
      <div className="flex items-center gap-1">
        <Button aria-label="Previous page" disabled={page.page <= 1} onClick={() => onPage(page.page - 1)} size="sm" variant="ghost">
          <Icon className="size-4" icon="mingcute:left-line" />
          Previous
        </Button>
        <Button aria-label="Next page" disabled={page.page >= pages} onClick={() => onPage(page.page + 1)} size="sm" variant="ghost">
          Next
          <Icon className="size-4" icon="mingcute:right-line" />
        </Button>
      </div>
    </nav>
  )
}

export function PullRow({ pull }: { pull: PullSummary }) {
  const { latest } = pull
  return (
    <RowLink to={pullPath(latest.host, pull.repository, pull.pull.number)}>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-1.5 text-sm font-medium">
          <span className="truncate">{pull.pull.title ?? `Pull request #${pull.pull.number}`}</span>
          <span className="shrink-0 text-muted-foreground">
            #
            {pull.pull.number}
          </span>
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {pull.pull.author && (
            <>
              <span className="truncate">{pull.pull.author}</span>
              <span aria-hidden>·</span>
            </>
          )}
          <span className="shrink-0">{pluralize(pull.runCount, 'run')}</span>
          <span aria-hidden>·</span>
          <span className="shrink-0">
            last
            {' '}
            <TimeAgo iso={latest.startedAt} />
          </span>
        </div>
      </div>
      <RunStatus run={latest} />
    </RowLink>
  )
}

/**
 * One run. `context` picks the headline: the repository on owner-wide lists,
 * the pull request on repository lists, the commit inside one pull request.
 */
export function RunRow({ context = 'repo', run }: { context?: 'owner' | 'pull' | 'repo', run: RunSummary }) {
  const [owner, name] = run.repository.split('/')
  const sha = <code className="shrink-0 font-mono">{run.headSha.slice(0, 7)}</code>
  return (
    <RowLink to={runPath(run)}>
      <div className="min-w-0 flex-1">
        {context === 'pull'
          ? (
              <div className="flex items-baseline gap-2 text-sm font-medium">
                {sha}
                <span className="truncate font-normal text-muted-foreground">{run.title}</span>
              </div>
            )
          : (
              <div className="flex items-baseline gap-1.5 text-sm font-medium">
                {context === 'owner'
                  ? (
                      <span className="truncate">
                        <span className="text-muted-foreground">
                          {owner}
                          /
                        </span>
                        {name}
                      </span>
                    )
                  : <span className="truncate">{run.pull.title ?? `Pull request #${run.pull.number}`}</span>}
                <span className="shrink-0 text-muted-foreground">
                  #
                  {run.pull.number}
                </span>
              </div>
            )}
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {context !== 'pull' && (
            <>
              <span className="truncate">{run.title}</span>
              <span aria-hidden>·</span>
              {sha}
              <span aria-hidden>·</span>
            </>
          )}
          <TimeAgo className="shrink-0" iso={run.startedAt} />
          {run.usage && (
            <span className="hidden shrink-0 sm:inline">
              {'· '}
              {formatNumber(run.usage.inputTokens + run.usage.outputTokens)}
              {' tokens'}
            </span>
          )}
        </div>
      </div>
      <RunStatus run={run} />
    </RowLink>
  )
}

function RowLink({ children, to }: { children: ReactNode, to: string }) {
  return (
    <Link className="flex items-center gap-4 px-4 py-3 transition-colors hover:bg-foreground/[0.03] sm:px-5" to={to}>
      {children}
      <Icon className="hidden size-4 shrink-0 text-muted-foreground sm:block" icon="mingcute:right-line" />
    </Link>
  )
}

/** Plain timestamp for use inside links, where a focusable tooltip trigger would nest interactive elements. */
function TimeAgo({ className, iso }: { className?: string, iso: string }) {
  return <time className={className} dateTime={iso} title={formatAbsolute(iso)}>{formatRelative(iso)}</time>
}

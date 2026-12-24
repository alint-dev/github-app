import type { ReactNode } from 'react'

import type { Scope } from '@/app/paths'

import { Icon } from '@iconify/react'
import { motion } from 'motion/react'
import { useCallback } from 'react'
import { Link, NavLink, useParams, useSearchParams } from 'react-router'

import { useMe } from '@/app/me'
import { ownerPath, parseScope, repoPath } from '@/app/paths'
import { ButtonLink } from '@/components/motion/button/base'
import { EmptyState, Page, PageHeader } from '@/components/ui'
import { cn } from '@/lib/utils'

import { NotFoundPage } from './not-found'
import { OwnerOverviewPage, OwnerRunsPage, OwnerSettingsPage } from './owner'
import { PullPage, RepoOverviewPage, RepoPullsPage, RepoRunsPage, RepoSettingsPage } from './repo'
import { RunDetailPage } from './run-detail'

export type OwnerScope = Extract<Scope, { kind: 'owner' }>
export type RepoScope = Extract<Scope, { kind: 'repo' }> & { fullName: string }

/** `/:host/*` - resolves the namespace and `/-/` section to a page. */
export function ScopeRoute() {
  const { '*': splat, host } = useParams()
  const scope = parseScope(host, splat)
  if (!scope)
    return <NotFoundPage />

  if (scope.kind === 'owner') {
    const [section, ...rest] = scope.section
    const page = rest.length > 0
      ? undefined
      : section === undefined
        ? <OwnerOverviewPage scope={scope} />
        : section === 'runs'
          ? <OwnerRunsPage scope={scope} />
          : section === 'settings' ? <OwnerSettingsPage scope={scope} /> : undefined
    return page ? <OwnerLayout scope={scope}>{page}</OwnerLayout> : <NotFoundPage />
  }

  const repo: RepoScope = { ...scope, fullName: `${scope.owner}/${scope.repo}` }
  const [section, id, ...rest] = repo.section
  let page: ReactNode
  if (rest.length === 0) {
    if (section === undefined && id === undefined)
      page = <RepoOverviewPage scope={repo} />
    else if (section === 'pulls')
      page = id === undefined ? <RepoPullsPage scope={repo} /> : /^\d+$/.test(id) ? <PullPage number={Number(id)} scope={repo} /> : undefined
    else if (section === 'runs')
      page = id === undefined ? <RepoRunsPage scope={repo} /> : <RunDetailPage id={id} scope={repo} />
    else if (section === 'settings' && id === undefined)
      page = <RepoSettingsPage scope={repo} />
  }
  return page ? <RepoLayout scope={repo}>{page}</RepoLayout> : <NotFoundPage />
}

/** Reads and writes one search param, e.g. `?days=30`. Setting the default removes it. */
export function useQueryParam(key: string, fallback: string): [string, (value: string) => void] {
  const [params, setParams] = useSearchParams()
  const value = params.get(key) ?? fallback
  const setValue = useCallback((next: string) => {
    setParams((prev) => {
      const updated = new URLSearchParams(prev)
      if (next === fallback)
        updated.delete(key)
      else
        updated.set(key, next)
      if (key !== 'page')
        updated.delete('page')
      return updated
    }, { replace: key !== 'page' })
  }, [fallback, key, setParams])
  return [value, setValue]
}

function OwnerLayout({ children, scope }: { children: ReactNode, scope: OwnerScope }) {
  const { data: me } = useMe()
  const owner = me?.owners.find(o => o.login.toLowerCase() === scope.owner.toLowerCase())

  if (me && !owner) {
    return (
      <EmptyState
        action={me.installUrl && (
          <ButtonLink href={me.installUrl} rel="noreferrer" size="sm" target="_blank" variant="secondary">
            Install the app
          </ButtonLink>
        )}
        description={`The alint app is not installed on ${scope.owner}, or you cannot see it.`}
        icon={<Icon icon="mingcute:building-2-line" />}
        title="Owner not found"
      />
    )
  }

  return (
    <Page className="space-y-8">
      <div className="space-y-5">
        <PageHeader
          actions={owner && (
            <ButtonLink href={owner.installationUrl} rel="noreferrer" size="sm" target="_blank" variant="secondary">
              <Icon className="size-3.5" icon="mingcute:settings-3-line" />
              Manage access
              <Icon className="size-3.5" icon="mingcute:arrow-right-up-line" />
            </ButtonLink>
          )}
          description={owner && `${owner.type === 'Organization' ? 'Organization' : 'Personal account'} · ${owner.repositoryCount} ${owner.repositoryCount === 1 ? 'repository' : 'repositories'}`}
          title={(
            <span className="flex items-center gap-2.5">
              <img alt="" className="size-7 rounded-lg bg-muted" src={owner?.avatarUrl || `${me?.serverUrl ?? 'https://github.com'}/${scope.owner}.png?size=56`} />
              {owner?.login ?? scope.owner}
            </span>
          )}
        />
        <ScopeTabs
          items={[
            { end: true, label: 'Overview', to: ownerPath(scope.host, scope.owner) },
            { label: 'Runs', to: ownerPath(scope.host, scope.owner, 'runs') },
            { label: 'Settings', to: ownerPath(scope.host, scope.owner, 'settings') },
          ]}
          layoutId="owner-tabs"
        />
      </div>
      {children}
    </Page>
  )
}

function RepoLayout({ children, scope }: { children: ReactNode, scope: RepoScope }) {
  const { data: me } = useMe()
  const serverUrl = me?.serverUrl ?? 'https://github.com'
  const owner = me?.owners.find(o => o.login.toLowerCase() === scope.owner.toLowerCase())

  return (
    <Page className="space-y-8">
      <div className="space-y-5">
        <PageHeader
          actions={(
            <ButtonLink href={`${serverUrl}/${scope.fullName}`} rel="noreferrer" size="sm" target="_blank" variant="secondary">
              <Icon className="size-3.5" icon="mingcute:github-fill" />
              View on GitHub
              <Icon className="size-3.5" icon="mingcute:arrow-right-up-line" />
            </ButtonLink>
          )}
          title={(
            <span className="flex min-w-0 flex-wrap items-center gap-x-2">
              <Link className="flex items-center gap-2 font-normal text-muted-foreground transition-colors hover:text-foreground" to={ownerPath(scope.host, scope.owner)}>
                <img alt="" className="size-6 rounded-md bg-muted" src={owner?.avatarUrl || `${serverUrl}/${scope.owner}.png?size=48`} />
                {owner?.login ?? scope.owner}
              </Link>
              <span aria-hidden className="font-light text-muted-foreground">/</span>
              <span className="break-all">{scope.repo}</span>
            </span>
          )}
        />
        <ScopeTabs
          items={[
            { end: true, label: 'Overview', to: repoPath(scope.host, scope.fullName) },
            { label: 'Pull requests', to: repoPath(scope.host, scope.fullName, 'pulls') },
            { label: 'Runs', to: repoPath(scope.host, scope.fullName, 'runs') },
            { label: 'Settings', to: repoPath(scope.host, scope.fullName, 'settings') },
          ]}
          layoutId="repo-tabs"
        />
      </div>
      {children}
    </Page>
  )
}

function ScopeTabs({ items, layoutId }: { items: Array<{ end?: boolean, label: string, to: string }>, layoutId: string }) {
  return (
    <nav aria-label="Sections" className="scrollbar-hide -mb-px flex gap-1 overflow-x-auto border-b border-border">
      {items.map(item => (
        <NavLink
          className={({ isActive }) => cn(
            'relative flex h-9 items-center px-2.5 text-sm whitespace-nowrap transition-colors',
            isActive ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
          end={item.end}
          key={item.to}
          to={item.to}
        >
          {({ isActive }) => (
            <>
              {item.label}
              {isActive && (
                <motion.span
                  className="absolute inset-x-2.5 -bottom-px h-0.5 rounded-full bg-foreground"
                  layoutId={layoutId}
                  transition={{ damping: 35, stiffness: 500, type: 'spring' }}
                />
              )}
            </>
          )}
        </NavLink>
      ))}
    </nav>
  )
}

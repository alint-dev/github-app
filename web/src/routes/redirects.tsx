import { Icon } from '@iconify/react'
import { Navigate, useParams, useSearchParams } from 'react-router'

import { useResource } from '@/app/api'
import { useLoginRedirect, useMe } from '@/app/me'
import { ownerPath } from '@/app/paths'
import { useStatus } from '@/app/status'
import { ButtonLink } from '@/components/motion/button/base'
import { EmptyState, RouterButtonLink, Skeleton } from '@/components/ui'

/** `/dashboard` (OAuth and install callbacks land here) → the first owner the user can see. */
export function DashboardRedirect() {
  const { data: status } = useStatus()
  const me = useMe()
  const [searchParams] = useSearchParams()
  const isInstallRequest = searchParams.get('setup_action') === 'request'

  useLoginRedirect(isInstallRequest ? undefined : (me.error ?? (status && !status.user ? { status: 401 } : undefined)))

  if (isInstallRequest) {
    return (
      <EmptyState
        action={status && (
          status.user
            ? (
                <RouterButtonLink size="sm" to="/dashboard" variant="secondary">
                  Continue to dashboard
                </RouterButtonLink>
              )
            : (
                <ButtonLink href="/auth/login" size="sm" variant="secondary">
                  <Icon className="size-3.5" icon="mingcute:github-fill" />
                  Sign in with GitHub
                </ButtonLink>
              )
        )}
        description="You do not have permission to install this GitHub App directly on that organization. Your installation request has been sent to the organization owners for approval."
        icon={<Icon icon="mingcute:lock-line" />}
        title="Organization admin approval required"
      />
    )
  }

  if (!me.data)
    return <Skeleton className="h-40 w-full rounded-2xl" />
  const [first] = me.data.owners
  if (first)
    return <Navigate replace to={ownerPath('github', first.login)} />
  return (
    <EmptyState
      action={me.data.installUrl && (
        <ButtonLink href={me.data.installUrl} rel="noreferrer" size="sm" target="_blank" variant="secondary">
          <Icon className="size-3.5" icon="mingcute:add-line" />
          Install the app
        </ButtonLink>
      )}
      description="Install the GitHub App on an organization or your personal account to see it here."
      icon={<Icon icon="mingcute:building-2-line" />}
      title="No installations yet"
    />
  )
}

/** Check Runs created before the URL scheme change link to `/runs/:id`. */
export function LegacyRunRedirect() {
  const { id = '' } = useParams()
  const target = useResource<{ path: string }>(`/api/runs/${encodeURIComponent(id)}`)
  useLoginRedirect(target.error)

  if (target.data)
    return <Navigate replace to={target.data.path} />
  if (target.error && target.error.status !== 401) {
    return (
      <EmptyState
        description="The run does not exist, or it belongs to a repository you cannot access."
        icon={<Icon icon="mingcute:search-line" />}
        title="Run not found"
      />
    )
  }
  return <Skeleton className="h-40 w-full rounded-2xl" />
}

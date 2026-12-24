import type { App } from 'octokit'

import type { SessionData } from './session'

/** What the signed-in user can see and change. Injected so tests and mocks need no GitHub. */
export interface AccessProvider {
  canManageOwner: (session: SessionData, owner: OwnerAccess) => Promise<boolean>
  canManageRepo: (session: SessionData, fullName: string) => Promise<boolean>
  resolve: (session: SessionData, options?: { refresh?: boolean }) => Promise<UserAccess>
}

export interface OwnerAccess {
  avatarUrl: string
  /** Installation settings page, where repository access is managed. */
  installationUrl: string
  login: string
  repositories: RepoAccess[]
  type: 'Organization' | 'User'
}

export interface RepoAccess {
  description: null | string
  fullName: string
  htmlUrl: string
  name: string
  private: boolean
  pushedAt: null | string
}

export interface UserAccess {
  owners: OwnerAccess[]
}

export function findOwner(access: UserAccess, login: string): OwnerAccess | undefined {
  const wanted = login.toLowerCase()
  return access.owners.find(owner => owner.login.toLowerCase() === wanted)
}

export function findRepo(owner: OwnerAccess, name: string): RepoAccess | undefined {
  const wanted = name.toLowerCase()
  return owner.repositories.find(repo => repo.name.toLowerCase() === wanted)
}

const cacheTtlMs = 60_000

/**
 * Lists the installations and repositories visible to the user through the
 * GitHub App, fully paginated, cached per user for a minute so page loads do
 * not fan out to the GitHub API every time.
 */
export function createGitHubAccess(githubApp: App): AccessProvider {
  const cache = new Map<number, { expiresAt: number, value: Promise<UserAccess> }>()

  const load = async (session: SessionData): Promise<UserAccess> => {
    const octokit = await githubApp.oauth.getUserOctokit({ token: session.token })
    const installations = await octokit.paginate(octokit.rest.apps.listInstallationsForAuthenticatedUser, { per_page: 100 })

    const owners = await Promise.all(installations.map(async (installation) => {
      const repos = await octokit.paginate(octokit.rest.apps.listInstallationReposForAuthenticatedUser, {
        installation_id: installation.id,
        per_page: 100,
      })
      const account = installation.account && 'login' in installation.account ? installation.account : undefined
      return {
        avatarUrl: account?.avatar_url ?? '',
        installationUrl: installation.html_url,
        login: account?.login ?? String(installation.id),
        repositories: repos
          .map(repo => ({
            description: repo.description,
            fullName: repo.full_name,
            htmlUrl: repo.html_url,
            name: repo.name,
            private: repo.private,
            pushedAt: repo.pushed_at ?? null,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        type: account?.type === 'Organization' ? 'Organization' : 'User',
      } satisfies OwnerAccess
    }))

    return { owners: owners.sort((a, b) => a.login.localeCompare(b.login)) }
  }

  return {
    async canManageOwner(session, owner) {
      if (owner.type === 'User')
        return owner.login.toLowerCase() === session.login.toLowerCase()
      const octokit = await githubApp.oauth.getUserOctokit({ token: session.token })
      const membership = await octokit.rest.orgs.getMembershipForAuthenticatedUser({ org: owner.login }).catch(() => undefined)
      return membership?.data.role === 'admin' && membership.data.state === 'active'
    },

    async canManageRepo(session, fullName) {
      const [owner, repo] = fullName.split('/')
      if (!owner || !repo)
        return false
      const octokit = await githubApp.oauth.getUserOctokit({ token: session.token })
      const { data } = await octokit.rest.repos.get({ owner, repo }).catch(() => ({ data: undefined }))
      return Boolean(data?.permissions?.admin || data?.permissions?.maintain || data?.permissions?.push)
    },

    resolve(session, options) {
      const cached = cache.get(session.userId)
      if (cached && cached.expiresAt > Date.now() && !options?.refresh)
        return cached.value
      const value = load(session)
      cache.set(session.userId, { expiresAt: Date.now() + cacheTtlMs, value })
      value.catch(() => cache.delete(session.userId))
      return value
    },
  }
}

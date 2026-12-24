import type { Host } from './api'

/**
 * URL scheme: `/:host/<namespace>[/-/<section>]`.
 *
 * The namespace is the owner (`/github/acme`) or the repository
 * (`/github/acme/api`). The `/-/` separator, borrowed from GitLab, keeps
 * sub-pages apart from the namespace, so nested GitLab groups
 * (`/gitlab/group/sub/project/-/merge_requests/3`) fit the same scheme.
 */
export type Scope
  = | { host: Host, kind: 'owner', owner: string, section: string[] }
    | { host: Host, kind: 'repo', owner: string, repo: string, section: string[] }

const HOSTS = new Set<string>(['github'])

export function apiOwner(host: Host, owner: string): string {
  return `/api/${host}/owners/${encodeURIComponent(owner)}`
}

/** Repository paths are sent URL-encoded (`owner%2Frepo`), as in the GitLab API. */
export function apiRepo(host: Host, fullName: string): string {
  return `/api/${host}/repos/${encodeURIComponent(fullName)}`
}

export function ownerPath(host: Host, owner: string, ...section: Array<number | string>): string {
  return withSection(`/${host}/${owner}`, section)
}

export function parseScope(host: string | undefined, splat: string | undefined): Scope | undefined {
  if (!host || !HOSTS.has(host))
    return undefined
  const path = (splat ?? '').replace(/\/+$/, '')
  const separator = path.indexOf('/-/')
  const namespace = (separator < 0 ? path.replace(/\/-$/, '') : path.slice(0, separator)).split('/').filter(Boolean)
  const section = separator < 0 ? [] : path.slice(separator + 3).split('/').filter(Boolean)

  // GitHub namespaces are exactly `owner` or `owner/repo`.
  if (namespace.length === 1)
    return { host: host as Host, kind: 'owner', owner: namespace[0]!, section }
  if (namespace.length === 2)
    return { host: host as Host, kind: 'repo', owner: namespace[0]!, repo: namespace[1]!, section }
  return undefined
}

export function pullPath(host: Host, fullName: string, number: number): string {
  return repoPath(host, fullName, 'pulls', number)
}

export function repoPath(host: Host, fullName: string, ...section: Array<number | string>): string {
  return withSection(`/${host}/${fullName}`, section)
}

export function runPath(run: { host: Host, id: string, repository: string }): string {
  return repoPath(run.host, run.repository, 'runs', run.id)
}

function withSection(base: string, section: Array<number | string>): string {
  return section.length > 0 ? `${base}/-/${section.map(s => encodeURIComponent(String(s))).join('/')}` : base
}

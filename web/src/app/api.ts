import { useCallback, useEffect, useState } from 'react'

export interface DailyBucket {
  /** UTC day, `YYYY-MM-DD`. */
  date: string
  errorRuns: number
  inputTokens: number
  lintedRuns: number
  outputTokens: number
  problemRuns: number
}

export interface Finding {
  line: number
  message: string
  path: string
  ruleId: string
  severity: 'error' | 'warn'
  suggestion?: string
}

export type Host = 'github'

export interface ManifestResponse {
  actionUrl: string
  baseUrl: string
  githubServerUrl: string
  manifest: Record<string, unknown>
}

export interface MeResponse {
  baseUrl: string
  installUrl: null | string
  oidcAudience: string
  owners: OwnerSummary[]
  serverUrl: string
  user: { login: string }
}

export interface OwnerProviderView {
  endpoint: null | string
  hasApiKey: boolean
  hasProviderConfig: boolean
  host: string
  model: null | string
  models: ProviderModelEntry[]
  ownerLogin: string
  updatedAt: string
}

export interface OwnerResponse {
  canManage: boolean
  days: number
  owner: OwnerSummary
  provider: null | OwnerProviderView
  stats: ScopeStats
}

export interface OwnerSummary {
  avatarUrl: string
  installationUrl: string
  login: string
  repositoryCount: number
  type: 'Organization' | 'User'
}

export interface Paged {
  page: number
  perPage: number
  total: number
}

export interface ProviderModelEntry {
  aliases: string[]
  capabilities: string[]
  id: string
}

export interface PullDetailResponse extends Paged {
  latest: RunRecord
  pull: PullInfo
  runCount: number
  runs: RunSummary[]
}

export interface PullInfo {
  author?: string
  baseRef: string
  headRef?: string
  number: number
  title?: string
}

export interface PullSummary {
  latest: RunSummary
  pull: PullInfo
  repository: string
  runCount: number
}

export interface RepoAccess {
  description: null | string
  fullName: string
  htmlUrl: string
  name: string
  private: boolean
  pushedAt: null | string
}

export interface RepoActivity {
  activeRuns: number
  inputTokens: number
  lastRun?: Pick<RunRecord, 'conclusion' | 'id' | 'startedAt' | 'status'>
  lintedRuns: number
  outputTokens: number
  problemRuns: number
  repository: string
  runs: number
}

export interface RepoListItem extends RepoAccess {
  activity: null | RepoActivity
  enabled: boolean
  providerSource: 'owner' | 'repo'
}

export interface RepoProviderView {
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
  /** The repository follows the owner default; the name predates owner defaults. */
  useUserDefault: boolean
}

export interface RepoResponse {
  canManage: boolean
  days: number
  owner: OwnerSummary
  ownerProviderConfigured: boolean
  provider: null | RepoProviderView
  repository: RepoAccess
  stats: ScopeStats
}

export interface Resource<T> {
  data: T | undefined
  error: ApiError | undefined
  loading: boolean
  /** A newer request is in flight; `data` is from the previous URL. */
  refreshing: boolean
  setData: (update: (prev: T) => T) => void
}

export interface RuleCount {
  count: number
  errors: number
  repositories: number
  ruleId: string
  warnings: number
}

export interface RunDetailResponse {
  run: RunRecord
  serverUrl: string
}

export interface RunRecord {
  conclusion?: 'failure' | 'neutral' | 'success'
  error?: string
  errorCount: number
  findings: Finding[]
  finishedAt?: string
  headSha: string
  host: Host
  id: string
  ownerLogin: string
  pull: PullInfo
  repository: string
  skipReason?: string
  startedAt: string
  status: 'completed' | 'failed' | 'in_progress' | 'superseded'
  /** Check Run title, e.g. "1 error, 2 warnings" or "Skipped (no alint config)". */
  title: string
  usage?: RunUsage
  warningCount: number
}

export type RunSummary = Omit<RunRecord, 'findings'>

export interface RunUsage {
  cachedRules?: number
  inputTokens: number
  outputTokens: number
  ruleRuns?: number
}

export interface ScopeStats {
  daily: DailyBucket[]
  errorRuns: number
  failedRuns: number
  findings: number
  inputTokens: number
  lintedRuns: number
  outputTokens: number
  problemRuns: number
  runs: number
  topRules: RuleCount[]
}

export interface SetupResultResponse {
  appUrl: string
  envSnippet: string
  slug: string
}

export interface StatusResponse {
  appSlug: null | string
  baseUrl: string
  configured: boolean
  githubServerUrl: string
  installUrl: null | string
  oauthEnabled: boolean
  oidcAudience: string
  user: null | { login: string }
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

export function putJson<T>(input: string, body: unknown): Promise<T> {
  return requestJson<T>(input, {
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
    method: 'PUT',
  })
}

export async function requestJson<T>(input: string, init?: RequestInit): Promise<T> {
  const res = await fetch(input, init)
  if (!res.ok) {
    const data = await res.json().catch(() => ({})) as { error?: string }
    throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status)
  }
  return res.json() as Promise<T>
}

/**
 * Fetches JSON for `url`; `null` skips the request. When the URL changes the
 * previous data stays visible (`refreshing`) so paging and filters don't flash.
 */
export function useResource<T>(url: null | string): Resource<T> {
  const [state, setState] = useState<{ data?: T, dataUrl?: string, error?: ApiError }>({})

  useEffect(() => {
    if (!url) {
      return
    }
    let cancelled = false
    setState(prev => ({ data: prev.data, dataUrl: prev.dataUrl }))
    requestJson<T>(url)
      .then((data) => {
        if (!cancelled)
          setState({ data, dataUrl: url })
      })
      .catch((error: unknown) => {
        if (!cancelled)
          setState({ error: error instanceof ApiError ? error : new ApiError(String(error), 0) })
      })
    return () => {
      cancelled = true
    }
  }, [url])

  const setData = useCallback((update: (prev: T) => T) => {
    setState(prev => prev.data === undefined ? prev : { ...prev, data: update(prev.data) })
  }, [])

  return {
    data: state.data,
    error: state.error,
    loading: url !== null && state.data === undefined && state.error === undefined,
    refreshing: url !== null && state.data !== undefined && state.dataUrl !== url,
    setData,
  }
}

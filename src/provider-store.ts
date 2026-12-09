import type { AppConfig, ProviderModelEntry } from './config'
import type { Database } from './db'

import { eq, inArray } from 'drizzle-orm'

import { renderProviderConfig } from './config'
import { decryptSecret, encryptSecret } from './crypto'
import { repoProviders, userProviders } from './db/schema'

export interface ProviderStore {
  bindDefaultReposForUser: (githubUserId: number, repos: readonly { fullName: string, ownerLogin: string }[]) => Promise<void>
  getRepoProvider: (repoFullName: string) => Promise<RepoProviderView | undefined>
  getUserProvider: (githubUserId: number) => Promise<undefined | UserProviderView>
  listRepoProviders: (repoFullNames: readonly string[]) => Promise<Map<string, RepoProviderView>>
  resolveEffectiveProvider: (options: {
    fallback: Pick<AppConfig, 'apiKey' | 'providerConfig' | 'providerEndpoint' | 'providerModel'>
    ownerLogin: string
    repoFullName: string
  }) => Promise<ResolvedProvider>
  upsertRepoProvider: (repoFullName: string, ownerLogin: string, input: RepoProviderInput) => Promise<RepoProviderView>
  upsertUserProvider: (githubUserId: number, login: string, input: UserProviderInput) => Promise<UserProviderView>
}

export interface RepoProviderInput extends UserProviderInput {
  allowForkOidc?: boolean
  configuredByUserId?: number
  enabled?: boolean
  useUserDefault?: boolean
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
  useUserDefault: boolean
}

export interface ResolvedProvider {
  allowForkOidc: boolean
  apiKey?: string
  enabled: boolean
  endpoint?: string
  model: string
  models: ProviderModelEntry[]
  providerConfigToml?: string
  source: 'env' | 'none' | 'repo' | 'user'
}

export interface UserProviderInput {
  apiKey?: null | string
  endpoint?: null | string
  model?: null | string
  models?: null | ProviderModelEntry[]
  providerConfig?: null | string
}

export interface UserProviderView {
  endpoint: null | string
  hasApiKey: boolean
  hasProviderConfig: boolean
  login: string
  model: null | string
  models: ProviderModelEntry[]
  updatedAt: string
}

interface StoredRepoRecord {
  allowForkOidc: boolean
  apiKeyEncrypted: null | string
  configuredByUserId: null | number
  enabled: boolean
  endpoint: null | string
  model: null | string
  modelsJson: null | string
  ownerLogin: string
  providerConfigEncrypted: null | string
  repoFullName: string
  updatedAt: Date
  useUserDefault: boolean
}

interface StoredUserRecord {
  apiKeyEncrypted: null | string
  endpoint: null | string
  githubUserId: number
  login: string
  model: null | string
  modelsJson: null | string
  providerConfigEncrypted: null | string
  updatedAt: Date
}

export class MemoryProviderStore implements ProviderStore {
  private readonly repos = new Map<string, StoredRepoRecord>()
  private readonly users = new Map<number, StoredUserRecord>()

  constructor(private readonly encryptionKey: string) {}

  async bindDefaultReposForUser(githubUserId: number, repos: readonly { fullName: string, ownerLogin: string }[]): Promise<void> {
    for (const repo of repos) {
      if (this.repos.has(repo.fullName)) {
        continue
      }
      this.repos.set(repo.fullName, {
        allowForkOidc: false,
        apiKeyEncrypted: null,
        configuredByUserId: githubUserId,
        enabled: true,
        endpoint: null,
        model: null,
        modelsJson: null,
        ownerLogin: repo.ownerLogin,
        providerConfigEncrypted: null,
        repoFullName: repo.fullName,
        updatedAt: new Date(),
        useUserDefault: true,
      })
    }
  }

  async getRepoProvider(repoFullName: string): Promise<RepoProviderView | undefined> {
    const row = this.repos.get(repoFullName)
    return row ? toRepoView(row) : undefined
  }

  async getUserProvider(githubUserId: number): Promise<undefined | UserProviderView> {
    const row = this.users.get(githubUserId)
    return row ? toUserView(row) : undefined
  }

  async listRepoProviders(repoFullNames: readonly string[]): Promise<Map<string, RepoProviderView>> {
    const map = new Map<string, RepoProviderView>()
    for (const name of repoFullNames) {
      const row = this.repos.get(name)
      if (row) {
        map.set(name, toRepoView(row))
      }
    }
    return map
  }

  async resolveEffectiveProvider(options: {
    fallback: Pick<AppConfig, 'apiKey' | 'providerConfig' | 'providerEndpoint' | 'providerModel'>
    ownerLogin: string
    repoFullName: string
  }): Promise<ResolvedProvider> {
    const repoRow = this.repos.get(options.repoFullName)
    const userRow = (repoRow?.configuredByUserId ? this.users.get(repoRow.configuredByUserId) : undefined)
      ?? [...this.users.values()].find(u => u.login.toLowerCase() === options.ownerLogin.toLowerCase())
    return resolveRecords(repoRow, userRow, options.fallback, this.encryptionKey)
  }

  async upsertRepoProvider(repoFullName: string, ownerLogin: string, input: RepoProviderInput): Promise<RepoProviderView> {
    const existing = this.repos.get(repoFullName)
    const next = mergeRepoRecord(repoFullName, ownerLogin, existing, input, this.encryptionKey)
    this.repos.set(repoFullName, next)
    return toRepoView(next)
  }

  async upsertUserProvider(githubUserId: number, login: string, input: UserProviderInput): Promise<UserProviderView> {
    const existing = this.users.get(githubUserId)
    const next = mergeUserRecord(githubUserId, login, existing, input, this.encryptionKey)
    this.users.set(githubUserId, next)
    return toUserView(next)
  }
}

export class PostgresProviderStore implements ProviderStore {
  constructor(
    private readonly db: Database,
    private readonly encryptionKey: string,
  ) {}

  async bindDefaultReposForUser(githubUserId: number, repos: readonly { fullName: string, ownerLogin: string }[]): Promise<void> {
    for (const repo of repos) {
      await this.db
        .insert(repoProviders)
        .values({
          allowForkOidc: false,
          apiKeyEncrypted: null,
          configuredByUserId: githubUserId,
          enabled: true,
          endpoint: null,
          model: null,
          modelsJson: null,
          ownerLogin: repo.ownerLogin,
          providerConfigEncrypted: null,
          repoFullName: repo.fullName,
          updatedAt: new Date(),
          useUserDefault: true,
        })
        .onConflictDoNothing({ target: repoProviders.repoFullName })
    }
  }

  async getRepoProvider(repoFullName: string): Promise<RepoProviderView | undefined> {
    const rows = await this.db.select().from(repoProviders).where(eq(repoProviders.repoFullName, repoFullName)).limit(1)
    return rows[0] ? toRepoView(rows[0]) : undefined
  }

  async getUserProvider(githubUserId: number): Promise<undefined | UserProviderView> {
    const rows = await this.db.select().from(userProviders).where(eq(userProviders.githubUserId, githubUserId)).limit(1)
    return rows[0] ? toUserView(rows[0]) : undefined
  }

  async listRepoProviders(repoFullNames: readonly string[]): Promise<Map<string, RepoProviderView>> {
    const map = new Map<string, RepoProviderView>()
    if (repoFullNames.length === 0) {
      return map
    }

    const rows = await this.db.select().from(repoProviders).where(inArray(repoProviders.repoFullName, [...repoFullNames]))
    for (const row of rows) {
      map.set(row.repoFullName, toRepoView(row))
    }
    return map
  }

  async resolveEffectiveProvider(options: {
    fallback: Pick<AppConfig, 'apiKey' | 'providerConfig' | 'providerEndpoint' | 'providerModel'>
    ownerLogin: string
    repoFullName: string
  }): Promise<ResolvedProvider> {
    const repoRows = await this.db
      .select()
      .from(repoProviders)
      .where(eq(repoProviders.repoFullName, options.repoFullName))
      .limit(1)
    const repoRow = repoRows[0]

    let userRow: StoredUserRecord | undefined
    if (repoRow?.configuredByUserId) {
      const byId = await this.db
        .select()
        .from(userProviders)
        .where(eq(userProviders.githubUserId, repoRow.configuredByUserId))
        .limit(1)
      userRow = byId[0]
    }

    if (!userRow) {
      const byOwner = await this.db
        .select()
        .from(userProviders)
        .where(eq(userProviders.login, options.ownerLogin))
        .limit(1)
      userRow = byOwner[0]
    }

    return resolveRecords(repoRow, userRow, options.fallback, this.encryptionKey)
  }

  async upsertRepoProvider(repoFullName: string, ownerLogin: string, input: RepoProviderInput): Promise<RepoProviderView> {
    const existingRows = await this.db.select().from(repoProviders).where(eq(repoProviders.repoFullName, repoFullName)).limit(1)
    const existing = existingRows[0]

    const next = mergeRepoRecord(repoFullName, ownerLogin, existing, input, this.encryptionKey)

    await this.db
      .insert(repoProviders)
      .values(next)
      .onConflictDoUpdate({
        set: {
          allowForkOidc: next.allowForkOidc,
          apiKeyEncrypted: next.apiKeyEncrypted,
          configuredByUserId: next.configuredByUserId,
          enabled: next.enabled,
          endpoint: next.endpoint,
          model: next.model,
          modelsJson: next.modelsJson,
          ownerLogin: next.ownerLogin,
          providerConfigEncrypted: next.providerConfigEncrypted,
          updatedAt: next.updatedAt,
          useUserDefault: next.useUserDefault,
        },
        target: repoProviders.repoFullName,
      })

    return toRepoView(next)
  }

  async upsertUserProvider(githubUserId: number, login: string, input: UserProviderInput): Promise<UserProviderView> {
    const existingRows = await this.db.select().from(userProviders).where(eq(userProviders.githubUserId, githubUserId)).limit(1)
    const existing = existingRows[0]

    const next = mergeUserRecord(githubUserId, login, existing, input, this.encryptionKey)

    await this.db
      .insert(userProviders)
      .values(next)
      .onConflictDoUpdate({
        set: {
          apiKeyEncrypted: next.apiKeyEncrypted,
          endpoint: next.endpoint,
          login: next.login,
          model: next.model,
          modelsJson: next.modelsJson,
          providerConfigEncrypted: next.providerConfigEncrypted,
          updatedAt: next.updatedAt,
        },
        target: userProviders.githubUserId,
      })

    return toUserView(next)
  }
}

function mergeModelsJson(previous: null | string, incoming: null | ProviderModelEntry[] | undefined): null | string {
  if (incoming === undefined) {
    return previous
  }
  if (incoming === null) {
    return null
  }
  const normalized = normalizeModels(incoming)
  return normalized.length > 0 ? JSON.stringify(normalized) : null
}

function mergeOptionalString(previous: null | string, incoming: null | string | undefined): null | string {
  if (incoming === undefined) {
    return previous
  }
  if (incoming === null) {
    return null
  }
  const trimmed = incoming.trim()
  return trimmed || null
}

function mergeRepoRecord(
  repoFullName: string,
  ownerLogin: string,
  existing: StoredRepoRecord | undefined,
  input: RepoProviderInput,
  encryptionKey: string,
): StoredRepoRecord {
  const modelsJson = mergeModelsJson(existing?.modelsJson ?? null, input.models)
  const firstModel = parseModelsJson(modelsJson, null)[0]?.id ?? null

  return {
    allowForkOidc: input.allowForkOidc ?? existing?.allowForkOidc ?? false,
    apiKeyEncrypted: mergeSecret(existing?.apiKeyEncrypted ?? null, input.apiKey, encryptionKey),
    configuredByUserId: input.configuredByUserId ?? existing?.configuredByUserId ?? null,
    enabled: input.enabled ?? existing?.enabled ?? true,
    endpoint: mergeOptionalString(existing?.endpoint ?? null, input.endpoint)?.replace(/\/+$/u, '') ?? null,
    model: input.models !== undefined ? firstModel : mergeOptionalString(existing?.model ?? null, input.model),
    modelsJson,
    ownerLogin,
    providerConfigEncrypted: mergeSecret(existing?.providerConfigEncrypted ?? null, input.providerConfig, encryptionKey),
    repoFullName,
    updatedAt: new Date(),
    useUserDefault: input.useUserDefault ?? existing?.useUserDefault ?? true,
  }
}

function mergeSecret(previous: null | string, incoming: null | string | undefined, encryptionKey: string): null | string {
  if (incoming === undefined) {
    return previous
  }
  if (incoming === null || incoming.trim() === '') {
    return null
  }
  return encryptSecret(incoming.trim(), encryptionKey)
}

function mergeUserRecord(
  githubUserId: number,
  login: string,
  existing: StoredUserRecord | undefined,
  input: UserProviderInput,
  encryptionKey: string,
): StoredUserRecord {
  const modelsJson = mergeModelsJson(existing?.modelsJson ?? null, input.models)
  const firstModel = parseModelsJson(modelsJson, null)[0]?.id ?? null

  return {
    apiKeyEncrypted: mergeSecret(existing?.apiKeyEncrypted ?? null, input.apiKey, encryptionKey),
    endpoint: mergeOptionalString(existing?.endpoint ?? null, input.endpoint)?.replace(/\/+$/u, '') ?? null,
    githubUserId,
    login,
    model: input.models !== undefined ? firstModel : mergeOptionalString(existing?.model ?? null, input.model),
    modelsJson,
    providerConfigEncrypted: mergeSecret(existing?.providerConfigEncrypted ?? null, input.providerConfig, encryptionKey),
    updatedAt: new Date(),
  }
}

function normalizeModels(models: null | readonly ProviderModelEntry[] | undefined): ProviderModelEntry[] {
  if (!models) {
    return []
  }

  return models
    .map(m => ({
      aliases: m.aliases.map(a => a.trim()).filter(Boolean),
      capabilities: m.capabilities.map(c => c.trim()).filter(Boolean),
      id: m.id.trim(),
    }))
    .filter(m => m.id.length > 0)
}

function parseModelsJson(modelsJson: null | string, fallbackModel: null | string): ProviderModelEntry[] {
  if (modelsJson) {
    try {
      const parsed = JSON.parse(modelsJson) as ProviderModelEntry[]
      const normalized = normalizeModels(parsed)
      if (normalized.length > 0) {
        return normalized
      }
    }
    catch {}
  }

  if (fallbackModel?.trim()) {
    return [{ aliases: ['default'], capabilities: ['tool-call'], id: fallbackModel.trim() }]
  }

  return []
}

function resolveRecords(
  repoRow: StoredRepoRecord | undefined,
  userRow: StoredUserRecord | undefined,
  fallback: Pick<AppConfig, 'apiKey' | 'providerConfig' | 'providerEndpoint' | 'providerModel'>,
  encryptionKey: string,
): ResolvedProvider {
  const enabled = repoRow?.enabled ?? true
  const allowForkOidc = repoRow?.allowForkOidc ?? false

  if (repoRow && !repoRow.useUserDefault) {
    const apiKey = repoRow.apiKeyEncrypted ? decryptSecret(repoRow.apiKeyEncrypted, encryptionKey) : undefined
    const providerConfig = repoRow.providerConfigEncrypted ? decryptSecret(repoRow.providerConfigEncrypted, encryptionKey) : undefined
    const models = parseModelsJson(repoRow.modelsJson, repoRow.model)
    const model = models[0]?.id || repoRow.model || fallback.providerModel
    const endpoint = repoRow.endpoint || undefined
    const providerConfigToml = renderProviderConfig({
      apiKey,
      models,
      providerConfig,
      providerEndpoint: endpoint,
      providerModel: model,
    })

    if (providerConfigToml) {
      return { allowForkOidc, apiKey, enabled, endpoint, model, models, providerConfigToml, source: 'repo' }
    }
  }

  if (userRow) {
    const apiKey = userRow.apiKeyEncrypted ? decryptSecret(userRow.apiKeyEncrypted, encryptionKey) : undefined
    const providerConfig = userRow.providerConfigEncrypted ? decryptSecret(userRow.providerConfigEncrypted, encryptionKey) : undefined
    const models = parseModelsJson(userRow.modelsJson, userRow.model)
    const model = models[0]?.id || userRow.model || fallback.providerModel
    const endpoint = userRow.endpoint || undefined
    const providerConfigToml = renderProviderConfig({
      apiKey,
      models,
      providerConfig,
      providerEndpoint: endpoint,
      providerModel: model,
    })

    if (providerConfigToml) {
      return { allowForkOidc, apiKey, enabled, endpoint, model, models, providerConfigToml, source: 'user' }
    }
  }

  const envToml = renderProviderConfig(fallback)
  if (envToml) {
    const models: ProviderModelEntry[] = [{ aliases: ['default'], capabilities: ['tool-call'], id: fallback.providerModel }]
    return {
      allowForkOidc,
      apiKey: fallback.apiKey,
      enabled,
      endpoint: fallback.providerEndpoint,
      model: fallback.providerModel,
      models,
      providerConfigToml: envToml,
      source: 'env',
    }
  }

  return {
    allowForkOidc,
    enabled,
    model: fallback.providerModel,
    models: [],
    source: 'none',
  }
}

function toRepoView(row: StoredRepoRecord): RepoProviderView {
  return {
    allowForkOidc: row.allowForkOidc,
    enabled: row.enabled,
    endpoint: row.endpoint,
    hasApiKey: Boolean(row.apiKeyEncrypted),
    hasProviderConfig: Boolean(row.providerConfigEncrypted),
    model: row.model,
    models: parseModelsJson(row.modelsJson, row.model),
    ownerLogin: row.ownerLogin,
    repoFullName: row.repoFullName,
    updatedAt: row.updatedAt.toISOString(),
    useUserDefault: row.useUserDefault,
  }
}

function toUserView(row: StoredUserRecord): UserProviderView {
  return {
    endpoint: row.endpoint,
    hasApiKey: Boolean(row.apiKeyEncrypted),
    hasProviderConfig: Boolean(row.providerConfigEncrypted),
    login: row.login,
    model: row.model,
    models: parseModelsJson(row.modelsJson, row.model),
    updatedAt: row.updatedAt.toISOString(),
  }
}

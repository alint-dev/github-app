import type { SetupConfig } from '@alint-js/config'

import process from 'node:process'

import { Buffer } from 'node:buffer'
import { mkdir } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'

import { parseSetupConfigToml, stringifySetupConfigToml, writeSetupConfig } from '@alint-js/config'
import { join, resolve } from 'pathe'
import { object, optional, parse, pipe, string, transform } from 'valibot'

export interface AppConfig {
  alintCommand: string
  apiKey?: string
  appBaseUrl?: string
  checkName: string
  databaseUrl?: string
  encryptionKey: string
  github?: GitHubAppCredentials
  githubApiUrl: string
  githubServerUrl: string
  host: string
  oidcAudience?: string
  port: number
  providerConfig?: string
  providerEndpoint?: string
  providerModel: string
  sessionSecret?: string
  workRoot: string
}

export interface GitHubAppCredentials {
  appId: string
  appSlug?: string
  clientId?: string
  clientSecret?: string
  privateKey: string
  webhookSecret: string
}

const envSchema = object({
  ALINT_API_KEY: optional(string()),
  ALINT_CHECK_NAME: optional(string()),
  ALINT_COMMAND: optional(string()),
  ALINT_PROVIDER_CONFIG: optional(string()),
  ALINT_PROVIDER_ENDPOINT: optional(string()),
  ALINT_PROVIDER_MODEL: optional(string()),
  ALINT_WORK_ROOT: optional(string()),
  APP_BASE_URL: optional(string()),
  DATABASE_URL: optional(string()),
  ENCRYPTION_KEY: optional(string()),
  GITHUB_API_URL: optional(string()),
  GITHUB_APP_ID: optional(string()),
  GITHUB_APP_SLUG: optional(string()),
  GITHUB_CLIENT_ID: optional(string()),
  GITHUB_CLIENT_SECRET: optional(string()),
  GITHUB_PRIVATE_KEY: optional(string()),
  GITHUB_SERVER_URL: optional(string()),
  GITHUB_WEBHOOK_SECRET: optional(string()),
  HOST: optional(string()),
  OIDC_AUDIENCE: optional(string()),
  PORT: optional(pipe(string(), transform(v => Number(v)))),
  SESSION_SECRET: optional(string()),
})

export interface ProviderModelEntry {
  aliases: string[]
  capabilities: string[]
  id: string
}

export function buildSetupConfig(config: Pick<AppConfig, 'apiKey' | 'providerConfig' | 'providerEndpoint' | 'providerModel'> & { models?: readonly ProviderModelEntry[] }): SetupConfig | undefined {
  if (config.providerConfig) {
    return parseSetupConfigToml(config.providerConfig)
  }

  if (!config.providerEndpoint || !config.apiKey) {
    return undefined
  }

  const models: readonly ProviderModelEntry[] = config.models && config.models.length > 0
    ? config.models
    : [{ aliases: ['default'], capabilities: ['tool-call'], id: config.providerModel }]

  return {
    providers: [
      {
        endpoint: config.providerEndpoint,
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
        },
        id: 'ci',
        models: models.map(model => ({
          ...(model.aliases.length > 0 ? { aliases: model.aliases } : {}),
          ...(model.capabilities.length > 0 ? { capabilities: model.capabilities } : {}),
          id: model.id,
        })),
        type: 'openai-compatible',
      },
    ],
    version: 1,
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = parse(envSchema, env)
  const port = parsed.PORT ?? 3000

  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid PORT: ${env.PORT}`)
  }

  const appId = nonEmpty(parsed.GITHUB_APP_ID)
  const privateKey = nonEmpty(parsed.GITHUB_PRIVATE_KEY)
  const webhookSecret = nonEmpty(parsed.GITHUB_WEBHOOK_SECRET)
  const appBaseUrl = nonEmpty(parsed.APP_BASE_URL)?.replace(/\/+$/u, '')
  const sessionSecret = nonEmpty(parsed.SESSION_SECRET) ?? webhookSecret

  const github: GitHubAppCredentials | undefined = appId && privateKey && webhookSecret
    ? {
        appId,
        appSlug: nonEmpty(parsed.GITHUB_APP_SLUG),
        clientId: nonEmpty(parsed.GITHUB_CLIENT_ID),
        clientSecret: nonEmpty(parsed.GITHUB_CLIENT_SECRET),
        privateKey: normalizePrivateKey(privateKey),
        webhookSecret,
      }
    : undefined

  return {
    alintCommand: nonEmpty(parsed.ALINT_COMMAND) ?? resolve(process.cwd(), 'node_modules/.bin/alint'),
    apiKey: nonEmpty(parsed.ALINT_API_KEY),
    appBaseUrl,
    checkName: nonEmpty(parsed.ALINT_CHECK_NAME) ?? 'alint',
    databaseUrl: nonEmpty(parsed.DATABASE_URL),
    encryptionKey: nonEmpty(parsed.ENCRYPTION_KEY) ?? sessionSecret ?? 'alint-dev-insecure-key',
    github,
    githubApiUrl: (nonEmpty(parsed.GITHUB_API_URL) ?? 'https://api.github.com').replace(/\/+$/u, ''),
    githubServerUrl: (nonEmpty(parsed.GITHUB_SERVER_URL) ?? 'https://github.com').replace(/\/+$/u, ''),
    host: nonEmpty(parsed.HOST) ?? '0.0.0.0',
    oidcAudience: nonEmpty(parsed.OIDC_AUDIENCE) ?? appBaseUrl,
    port,
    providerConfig: nonEmpty(parsed.ALINT_PROVIDER_CONFIG),
    providerEndpoint: nonEmpty(parsed.ALINT_PROVIDER_ENDPOINT)?.replace(/\/+$/u, ''),
    providerModel: nonEmpty(parsed.ALINT_PROVIDER_MODEL) ?? 'qwen/qwen4-35b-a3b',
    sessionSecret,
    workRoot: nonEmpty(parsed.ALINT_WORK_ROOT) ?? join(tmpdir(), 'alint-github-app'),
  }
}

/** Decodes a PEM key supplied directly, with escaped newlines, or as base64. */
export function normalizePrivateKey(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.includes('BEGIN') && trimmed.includes('PRIVATE KEY')) {
    return trimmed.replaceAll('\\n', '\n')
  }

  const decoded = Buffer.from(trimmed, 'base64').toString('utf8').trim()
  if (decoded.includes('BEGIN') && decoded.includes('PRIVATE KEY')) {
    return decoded
  }

  return trimmed
}

export function renderProviderConfig(config: Pick<AppConfig, 'apiKey' | 'providerConfig' | 'providerEndpoint' | 'providerModel'> & { models?: readonly ProviderModelEntry[] }): string | undefined {
  const setupConfig = buildSetupConfig(config)
  if (!setupConfig) {
    return undefined
  }

  return stringifySetupConfigToml(setupConfig)
}

export async function writeProviderConfig(config: AppConfig, env: NodeJS.ProcessEnv = process.env): Promise<string | undefined> {
  const rendered = renderProviderConfig(config)
  if (!rendered) {
    return undefined
  }

  const baseDir = env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return writeProviderConfigFile(rendered, baseDir)
}

export async function writeProviderConfigFile(toml: string, xdgConfigHome: string): Promise<string> {
  const configDir = join(xdgConfigHome, 'alint')
  const configPath = join(configDir, 'config.toml')

  await mkdir(configDir, { recursive: true })
  await writeSetupConfig(configPath, parseSetupConfigToml(toml))

  return configPath
}

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed || undefined
}

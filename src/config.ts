import process from 'node:process'

import { Buffer } from 'node:buffer'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'

import { join, resolve } from 'pathe'
import { minLength, nonEmpty, object, optional, parse, pipe, string, transform } from 'valibot'

export interface AppConfig {
  alintCommand: string
  apiKey: string
  appId: string
  checkName: string
  githubApiUrl: string
  githubServerUrl: string
  host: string
  port: number
  privateKey: string
  providerConfig?: string
  providerEndpoint: string
  providerModel: string
  webhookSecret: string
  workRoot: string
}

const envSchema = object({
  ALINT_API_KEY: pipe(string(), nonEmpty()),
  ALINT_CHECK_NAME: optional(string()),
  ALINT_COMMAND: optional(string()),
  ALINT_PROVIDER_CONFIG: optional(string()),
  ALINT_PROVIDER_ENDPOINT: pipe(string(), nonEmpty()),
  ALINT_PROVIDER_MODEL: optional(string()),
  ALINT_WORK_ROOT: optional(string()),
  GITHUB_API_URL: optional(string()),
  GITHUB_APP_ID: pipe(string(), nonEmpty()),
  GITHUB_PRIVATE_KEY: pipe(string(), minLength(1)),
  GITHUB_SERVER_URL: optional(string()),
  GITHUB_WEBHOOK_SECRET: pipe(string(), nonEmpty()),
  HOST: optional(string()),
  PORT: optional(pipe(string(), transform(v => Number(v)))),
})

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = parse(envSchema, env)
  const port = parsed.PORT ?? 3000

  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid PORT: ${env.PORT}`)
  }

  return {
    alintCommand: parsed.ALINT_COMMAND?.trim() || resolve(process.cwd(), 'node_modules/.bin/alint'),
    apiKey: parsed.ALINT_API_KEY.trim(),
    appId: parsed.GITHUB_APP_ID.trim(),
    checkName: parsed.ALINT_CHECK_NAME?.trim() || 'alint',
    githubApiUrl: (parsed.GITHUB_API_URL?.trim() || 'https://api.github.com').replace(/\/+$/u, ''),
    githubServerUrl: (parsed.GITHUB_SERVER_URL?.trim() || 'https://github.com').replace(/\/+$/u, ''),
    host: parsed.HOST?.trim() || '0.0.0.0',
    port,
    privateKey: normalizePrivateKey(parsed.GITHUB_PRIVATE_KEY),
    providerConfig: parsed.ALINT_PROVIDER_CONFIG?.trim() || undefined,
    providerEndpoint: parsed.ALINT_PROVIDER_ENDPOINT.trim().replace(/\/+$/u, ''),
    providerModel: parsed.ALINT_PROVIDER_MODEL?.trim() || 'qwen/qwen4-35b-a3b',
    webhookSecret: parsed.GITHUB_WEBHOOK_SECRET.trim(),
    workRoot: parsed.ALINT_WORK_ROOT?.trim() || join(tmpdir(), 'alint-github-app'),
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

export function renderProviderConfig(config: Pick<AppConfig, 'apiKey' | 'providerConfig' | 'providerEndpoint' | 'providerModel'>): string {
  if (config.providerConfig) {
    return `${config.providerConfig}\n`
  }

  return [
    'version = 1',
    '',
    '[[providers]]',
    'id = "ci"',
    'type = "openai-compatible"',
    `endpoint = ${JSON.stringify(config.providerEndpoint)}`,
    '',
    '[providers.headers]',
    `Authorization = ${JSON.stringify(`Bearer ${config.apiKey}`)}`,
    '',
    '[[providers.models]]',
    `id = ${JSON.stringify(config.providerModel)}`,
    'aliases = ["default"]',
    'capabilities = ["tool-call"]',
    '',
  ].join('\n')
}

export async function writeProviderConfig(config: AppConfig, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const baseDir = env.XDG_CONFIG_HOME || join(homedir(), '.config')
  const configDir = join(baseDir, 'alint')
  const configPath = join(configDir, 'config.toml')

  await mkdir(configDir, { recursive: true })
  await writeFile(configPath, renderProviderConfig(config), { mode: 0o600 })

  return configPath
}

import { bigint, boolean, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'

export const userProviders = pgTable('user_providers', {
  apiKeyEncrypted: text('api_key_encrypted'),
  endpoint: text('endpoint'),
  githubUserId: bigint('github_user_id', { mode: 'number' }).primaryKey(),
  login: text('login').notNull(),
  model: text('model'),
  modelsJson: text('models_json'),
  providerConfigEncrypted: text('provider_config_encrypted'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

export const repoProviders = pgTable('repo_providers', {
  allowForkOidc: boolean('allow_fork_oidc').default(false).notNull(),
  apiKeyEncrypted: text('api_key_encrypted'),
  configuredByUserId: bigint('configured_by_user_id', { mode: 'number' }),
  enabled: boolean('enabled').default(true).notNull(),
  endpoint: text('endpoint'),
  model: text('model'),
  modelsJson: text('models_json'),
  ownerLogin: text('owner_login').notNull(),
  providerConfigEncrypted: text('provider_config_encrypted'),
  repoFullName: text('repo_full_name').primaryKey(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  useUserDefault: boolean('use_user_default').default(true).notNull(),
})

export const ownerProviders = pgTable('owner_providers', {
  apiKeyEncrypted: text('api_key_encrypted'),
  configuredByUserId: bigint('configured_by_user_id', { mode: 'number' }),
  endpoint: text('endpoint'),
  host: text('host').notNull(),
  model: text('model'),
  modelsJson: text('models_json'),
  ownerLogin: text('owner_login').notNull(),
  providerConfigEncrypted: text('provider_config_encrypted'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, table => [primaryKey({ columns: [table.host, table.ownerLogin] })])

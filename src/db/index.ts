import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { Sql } from 'postgres'

import postgres from 'postgres'

import { drizzle } from 'drizzle-orm/postgres-js'

import { ensureRunSchema } from '../run-store'

import * as schema from './schema'

export type Database = PostgresJsDatabase<typeof schema>

export interface DatabaseHandle {
  close: () => Promise<void>
  db: Database
  ensureSchema: () => Promise<void>
  sql: Sql
}

export function createDatabase(databaseUrl: string): DatabaseHandle {
  const sql = postgres(databaseUrl, { max: 10 })
  const db = drizzle(sql, { schema })

  return {
    close: async () => {
      await sql.end()
    },
    db,
    ensureSchema: async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS user_providers (
          github_user_id BIGINT PRIMARY KEY,
          login TEXT NOT NULL,
          endpoint TEXT,
          api_key_encrypted TEXT,
          model TEXT,
          models_json TEXT,
          provider_config_encrypted TEXT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `

      await sql`
        CREATE TABLE IF NOT EXISTS repo_providers (
          repo_full_name TEXT PRIMARY KEY,
          owner_login TEXT NOT NULL,
          configured_by_user_id BIGINT,
          enabled BOOLEAN NOT NULL DEFAULT TRUE,
          allow_fork_oidc BOOLEAN NOT NULL DEFAULT FALSE,
          use_user_default BOOLEAN NOT NULL DEFAULT TRUE,
          endpoint TEXT,
          api_key_encrypted TEXT,
          model TEXT,
          models_json TEXT,
          provider_config_encrypted TEXT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `

      await sql`ALTER TABLE user_providers ADD COLUMN IF NOT EXISTS models_json TEXT`
      await sql`ALTER TABLE repo_providers ADD COLUMN IF NOT EXISTS models_json TEXT`
      await sql`ALTER TABLE repo_providers ADD COLUMN IF NOT EXISTS configured_by_user_id BIGINT`

      await sql`
        CREATE TABLE IF NOT EXISTS owner_providers (
          host TEXT NOT NULL,
          owner_login TEXT NOT NULL,
          configured_by_user_id BIGINT,
          endpoint TEXT,
          api_key_encrypted TEXT,
          model TEXT,
          models_json TEXT,
          provider_config_encrypted TEXT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (host, owner_login)
        )
      `

      await ensureRunSchema(sql)
    },
    sql,
  }
}

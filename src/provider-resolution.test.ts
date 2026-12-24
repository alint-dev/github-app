import type { DatabaseHandle } from './db'
import type { ProviderStore } from './provider-store'

import process from 'node:process'

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createDatabase } from './db'
import { MemoryProviderStore, PostgresProviderStore } from './provider-store'

const secret = 'test-encryption-key'
const fallback = { apiKey: 'env-key', providerEndpoint: 'https://env.example/v1', providerModel: 'env-model' }
const resolve = (store: ProviderStore) => store.resolveEffectiveProvider({ fallback, host: 'github', ownerLogin: 'Acme', repoFullName: 'Acme/api' })

function suite(name: string, create: () => Promise<ProviderStore>) {
  describe(name, () => {
    let store: ProviderStore

    beforeEach(async () => {
      store = await create()
    })

    it('falls back to the environment when nothing is configured', async () => {
      expect(await resolve(store)).toMatchObject({ endpoint: 'https://env.example/v1', source: 'env' })
    })

    it('prefers the owner default over the configuring user default', async () => {
      await store.upsertUserProvider(7, 'neko', { apiKey: 'user-key', endpoint: 'https://user.example/v1', model: 'user-model' })
      await store.bindDefaultReposForUser(7, [{ fullName: 'Acme/api', ownerLogin: 'Acme' }])
      expect(await resolve(store)).toMatchObject({ apiKey: 'user-key', source: 'user' })

      // Owner logins are matched case-insensitively.
      await store.upsertOwnerProvider('github', 'acme', { apiKey: 'owner-key', endpoint: 'https://owner.example/v1', model: 'owner-model' })
      expect(await resolve(store)).toMatchObject({ apiKey: 'owner-key', endpoint: 'https://owner.example/v1', source: 'owner' })
      expect((await store.getOwnerProvider('github', 'ACME'))?.hasApiKey).toBe(true)
    })

    it('uses a repository override only when it opts out of the default', async () => {
      await store.upsertOwnerProvider('github', 'Acme', { apiKey: 'owner-key', endpoint: 'https://owner.example/v1', model: 'owner-model' })
      await store.upsertRepoProvider('Acme/api', 'Acme', { apiKey: 'repo-key', endpoint: 'https://repo.example/v1', model: 'repo-model', useUserDefault: true })
      expect(await resolve(store)).toMatchObject({ source: 'owner' })

      await store.upsertRepoProvider('Acme/api', 'Acme', { useUserDefault: false })
      expect(await resolve(store)).toMatchObject({ endpoint: 'https://repo.example/v1', model: 'repo-model', source: 'repo' })
    })
  })
}

suite('MemoryProviderStore', async () => new MemoryProviderStore(secret))

const pgUrl = process.env.PG_TEST_URL
if (pgUrl) {
  let handle: DatabaseHandle
  beforeAll(async () => {
    handle = createDatabase(pgUrl)
    await handle.ensureSchema()
  })
  afterAll(async () => {
    await handle.close()
  })
  suite('PostgresProviderStore', async () => {
    await handle.sql`TRUNCATE owner_providers, repo_providers, user_providers`
    return new PostgresProviderStore(handle.db, secret)
  })
}

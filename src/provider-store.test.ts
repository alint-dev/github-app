import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { describe, expect, it } from 'vitest'

import { createApp } from './app'
import { githubOidcIssuer } from './oidc'
import { MemoryProviderStore } from './provider-store'

describe('provider store and GitHub Actions OIDC endpoint', () => {
  it('resolves repo override -> user default -> env fallback', async () => {
    const store = new MemoryProviderStore('enc-secret')
    const fallback = {
      apiKey: 'env-key',
      providerEndpoint: 'https://env.example.com/v1',
      providerModel: 'qwen/qwen4-35b-a3b',
    }

    const fromEnv = await store.resolveEffectiveProvider({
      fallback,
      ownerLogin: 'moeru-ai',
      repoFullName: 'moeru-ai/airi',
    })
    expect(fromEnv.source).toBe('env')
    expect(fromEnv.endpoint).toBe('https://env.example.com/v1')

    await store.upsertUserProvider(1, 'moeru-ai', {
      apiKey: 'user-key',
      endpoint: 'https://user.example.com/v1',
      model: 'user-model',
    })

    const fromUser = await store.resolveEffectiveProvider({
      fallback,
      ownerLogin: 'moeru-ai',
      repoFullName: 'moeru-ai/airi',
    })
    expect(fromUser.source).toBe('user')
    expect(fromUser.model).toBe('user-model')
    expect(fromUser.providerConfigToml).toContain('https://user.example.com/v1')

    await store.upsertRepoProvider('moeru-ai/airi', 'moeru-ai', {
      apiKey: 'repo-key',
      enabled: true,
      endpoint: 'https://repo.example.com/v1',
      models: [
        { aliases: ['default'], capabilities: ['tool-call'], id: 'repo-model' },
        { aliases: ['fast'], capabilities: ['tool-call'], id: 'repo-fast-model' },
      ],
      useUserDefault: false,
    })

    const fromRepo = await store.resolveEffectiveProvider({
      fallback,
      ownerLogin: 'moeru-ai',
      repoFullName: 'moeru-ai/airi',
    })
    expect(fromRepo.source).toBe('repo')
    expect(fromRepo.model).toBe('repo-model')
    expect(fromRepo.models).toHaveLength(2)
    expect(fromRepo.providerConfigToml).toContain('https://repo.example.com/v1')
    expect(fromRepo.providerConfigToml).toContain('Bearer repo-key')
    expect(fromRepo.providerConfigToml).toContain('repo-fast-model')
  })

  it('resolves org repo to configuring user default provider via configuredByUserId', async () => {
    const store = new MemoryProviderStore('enc-secret')
    await store.upsertUserProvider(42, 'nekomeowww', {
      apiKey: 'personal-key',
      endpoint: 'https://modal.example.com/v1',
      models: [{ aliases: ['default'], capabilities: ['tool-call'], id: 'qwen/qwen4-35b-a3b' }],
    })
    await store.bindDefaultReposForUser(42, [{ fullName: 'moeru-ai/airi', ownerLogin: 'moeru-ai' }])

    const resolved = await store.resolveEffectiveProvider({
      fallback: { providerModel: 'qwen/qwen4-35b-a3b' },
      ownerLogin: 'moeru-ai',
      repoFullName: 'moeru-ai/airi',
    })
    expect(resolved.source).toBe('user')
    expect(resolved.providerConfigToml).toContain('https://modal.example.com/v1')
  })

  it('serves repository provider TOML to verified GitHub Actions OIDC JWTs', async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256')
    const publicJwk = await exportJWK(publicKey)
    publicJwk.kid = 'test-key-1'
    const jwks = createLocalJWKSet({ keys: [publicJwk] })

    const store = new MemoryProviderStore('enc-secret')
    await store.upsertRepoProvider('moeru-ai/airi', 'moeru-ai', {
      apiKey: 'repo-secret-key',
      enabled: true,
      endpoint: 'https://modal.example.com/v1',
      model: 'qwen/qwen4-35b-a3b',
      useUserDefault: false,
    })

    const app = createApp(
      {
        alintCommand: 'alint',
        appBaseUrl: 'https://alint.example.com',
        checkName: 'alint',
        encryptionKey: 'enc-secret',
        githubApiUrl: 'https://api.github.com',
        githubServerUrl: 'https://github.com',
        host: '0.0.0.0',
        oidcAudience: 'https://alint.example.com',
        port: 3000,
        providerModel: 'qwen/qwen4-35b-a3b',
        workRoot: '/tmp/alint-test',
      },
      {
        oidcVerifyOptions: { jwks },
        providerStore: store,
      },
    )

    const jwt = await new SignJWT({
      actor: 'nekomeowww',
      event_name: 'pull_request',
      repository: 'moeru-ai/airi',
      repository_owner: 'moeru-ai',
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
      .setIssuer(githubOidcIssuer)
      .setAudience('https://alint.example.com')
      .setSubject('repo:moeru-ai/airi:pull_request')
      .setExpirationTime('5m')
      .sign(privateKey)

    const res = await app.request('/api/v1/actions/provider-config?format=toml', {
      headers: { Authorization: `Bearer ${jwt}` },
    })

    expect(res.status).toBe(200)
    const toml = await res.text()
    expect(toml).toContain('endpoint = "https://modal.example.com/v1"')
    expect(toml).toContain('Authorization = "Bearer repo-secret-key"')
  })
})

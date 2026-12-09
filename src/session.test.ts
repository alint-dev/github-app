import { describe, expect, it } from 'vitest'

import { createOAuthState, sealSession, unsealSession, verifyOAuthState } from './session'

describe('session cookie sealing', () => {
  it('round-trips encrypted session data', () => {
    const secret = 'test-session-secret'
    const sealed = sealSession({ login: 'octocat', token: 'ghu_test_token', userId: 1 }, secret)

    expect(sealed).not.toContain('ghu_test_token')
    expect(unsealSession(sealed, secret)).toEqual({
      login: 'octocat',
      token: 'ghu_test_token',
      userId: 1,
    })
  })

  it('rejects tampered or wrong-secret cookies', () => {
    const sealed = sealSession({ login: 'octocat', token: 'ghu_test_token', userId: 1 }, 'secret-a')

    expect(unsealSession(sealed, 'secret-b')).toBeUndefined()
    expect(unsealSession(`${sealed}x`, 'secret-a')).toBeUndefined()
    expect(unsealSession(undefined, 'secret-a')).toBeUndefined()
  })
})

describe('oauth state verification', () => {
  it('matches identical states and rejects mismatches', () => {
    const state = createOAuthState()

    expect(verifyOAuthState(state, state)).toBe(true)
    expect(verifyOAuthState(state, 'other-state')).toBe(false)
    expect(verifyOAuthState(undefined, state)).toBe(false)
  })
})

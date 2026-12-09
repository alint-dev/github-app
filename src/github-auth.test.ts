import { Buffer } from 'node:buffer'
import { createHmac, generateKeyPairSync, verify } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { createAppJwt, verifyWebhookSignature } from './github-auth'

describe('verifyWebhookSignature', () => {
  it('accepts a valid sha256 signature', () => {
    const secret = 'test-secret'
    const body = '{"action":"opened"}'
    const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`

    expect(verifyWebhookSignature(body, signature, secret)).toBe(true)
  })

  it('rejects a tampered body or wrong prefix', () => {
    const secret = 'test-secret'
    const signature = `sha256=${createHmac('sha256', secret).update('original').digest('hex')}`

    expect(verifyWebhookSignature('tampered', signature, secret)).toBe(false)
    expect(verifyWebhookSignature('original', undefined, secret)).toBe(false)
    expect(verifyWebhookSignature('original', 'sha1=abc', secret)).toBe(false)
  })
})

describe('createAppJwt', () => {
  it('signs a valid RS256 JWT with issuer and expiration', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { format: 'pem', type: 'pkcs1' },
      publicKeyEncoding: { format: 'pem', type: 'spki' },
    })

    const jwt = createAppJwt('42', privateKey, 1_700_000_000)
    const [headerB64, payloadB64, sigB64] = jwt.split('.')

    expect(headerB64).toBeDefined()
    expect(payloadB64).toBeDefined()
    expect(sigB64).toBeDefined()

    const payload = JSON.parse(Buffer.from(payloadB64!, 'base64url').toString('utf8'))
    expect(payload).toEqual({
      exp: 1_700_000_540,
      iat: 1_699_999_940,
      iss: '42',
    })

    const valid = verify('RSA-SHA256', Buffer.from(`${headerB64}.${payloadB64}`), publicKey, Buffer.from(sigB64!, 'base64url'))
    expect(valid).toBe(true)
  })
})

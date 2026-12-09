import { Buffer } from 'node:buffer'
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto'

import { object, parse, string } from 'valibot'

export interface SessionData {
  login: string
  token: string
}

const sessionSchema = object({
  login: string(),
  token: string(),
})

export function createOAuthState(): string {
  return randomBytes(24).toString('base64url')
}

export function sealSession(data: SessionData, secret: string): string {
  const key = deriveKey(secret)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const plaintext = Buffer.from(JSON.stringify(data), 'utf8')
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const authTag = cipher.getAuthTag()

  return `${iv.toString('base64url')}.${authTag.toString('base64url')}.${ciphertext.toString('base64url')}`
}

export function unsealSession(cookieValue: string | undefined, secret: string): SessionData | undefined {
  if (!cookieValue) {
    return undefined
  }

  const parts = cookieValue.split('.')
  if (parts.length !== 3) {
    return undefined
  }

  try {
    const [ivB64, tagB64, dataB64] = parts
    const key = deriveKey(secret)
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64!, 'base64url'))
    decipher.setAuthTag(Buffer.from(tagB64!, 'base64url'))
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64!, 'base64url')),
      decipher.final(),
    ]).toString('utf8')

    return parse(sessionSchema, JSON.parse(decrypted))
  }
  catch {
    return undefined
  }
}

export function verifyOAuthState(expected: string | undefined, actual: string | undefined): boolean {
  if (!expected || !actual) {
    return false
  }

  const expectedBuf = Buffer.from(expected, 'utf8')
  const actualBuf = Buffer.from(actual, 'utf8')

  if (expectedBuf.length !== actualBuf.length) {
    return false
  }

  return timingSafeEqual(expectedBuf, actualBuf)
}

function deriveKey(secret: string): Buffer {
  return createHash('sha256').update(secret).digest()
}

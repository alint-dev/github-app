import { Buffer } from 'node:buffer'
import { randomBytes, timingSafeEqual } from 'node:crypto'

import { number, object, parse, string } from 'valibot'

import { decryptSecret, encryptSecret } from './crypto'

export interface SessionData {
  login: string
  token: string
  userId: number
}

const sessionSchema = object({
  login: string(),
  token: string(),
  userId: number(),
})

export function createOAuthState(): string {
  return randomBytes(24).toString('base64url')
}

export function sealSession(data: SessionData, secret: string): string {
  return encryptSecret(JSON.stringify(data), secret)
}

export function unsealSession(cookieValue: string | undefined, secret: string): SessionData | undefined {
  if (!cookieValue) {
    return undefined
  }

  try {
    return parse(sessionSchema, JSON.parse(decryptSecret(cookieValue, secret)))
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

  return timingSafeEqual(actualBuf, expectedBuf)
}

import { Buffer } from 'node:buffer'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

export function decryptSecret(sealed: string, secret: string): string {
  const parts = sealed.split('.')
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted secret.')
  }

  const [ivB64, tagB64, dataB64] = parts
  const key = deriveKey(secret)
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64!, 'base64url'))
  decipher.setAuthTag(Buffer.from(tagB64!, 'base64url'))

  return Buffer.concat([
    decipher.update(Buffer.from(dataB64!, 'base64url')),
    decipher.final(),
  ]).toString('utf8')
}

export function encryptSecret(plaintext: string, secret: string): string {
  const key = deriveKey(secret)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(plaintext, 'utf8')), cipher.final()])
  const authTag = cipher.getAuthTag()

  return `${iv.toString('base64url')}.${authTag.toString('base64url')}.${ciphertext.toString('base64url')}`
}

function deriveKey(secret: string): Buffer {
  return createHash('sha256').update(secret).digest()
}

import { Buffer } from 'node:buffer'
import { createHmac, createSign, timingSafeEqual } from 'node:crypto'

import { object, parse, string } from 'valibot'

const installationTokenSchema = object({
  expires_at: string(),
  token: string(),
})

/** Signs a short-lived RS256 JWT for authenticating as a GitHub App. */
export function createAppJwt(appId: string, privateKey: string, nowSeconds = Math.floor(Date.now() / 1000)): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const payload = base64UrlEncode(JSON.stringify({
    exp: nowSeconds + 9 * 60,
    iat: nowSeconds - 60,
    iss: appId,
  }))
  const signingInput = `${header}.${payload}`
  const signature = createSign('RSA-SHA256').update(signingInput).sign(privateKey)

  return `${signingInput}.${base64UrlEncode(signature)}`
}

/** Exchanges a GitHub App JWT for a scoped installation access token. */
export async function createInstallationToken(
  apiUrl: string,
  appId: string,
  privateKey: string,
  installationId: number,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const jwt = createAppJwt(appId, privateKey)
  const response = await fetchImpl(`${apiUrl}/app/installations/${installationId}/access_tokens`, {
    headers: {
      'Accept': 'application/vnd.github+json',
      'Authorization': `Bearer ${jwt}`,
      'X-GitHub-Api-Version': '2022-11-28',
    },
    method: 'POST',
  })

  if (!response.ok) {
    throw new Error(`Failed to create installation token (${response.status}): ${await response.text()}`)
  }

  const parsed = parse(installationTokenSchema, await response.json())
  return parsed.token
}

/** Verifies GitHub's `X-Hub-Signature-256` webhook header against the raw request payload. */
export function verifyWebhookSignature(rawBody: string | Uint8Array, signatureHeader: string | undefined, secret: string): boolean {
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false
  }

  const expected = `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`
  const actualBuf = Buffer.from(signatureHeader, 'utf8')
  const expectedBuf = Buffer.from(expected, 'utf8')

  if (actualBuf.length !== expectedBuf.length) {
    return false
  }

  return timingSafeEqual(actualBuf, expectedBuf)
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url')
}

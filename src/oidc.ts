import type { JWTVerifyGetKey } from 'jose'

import { createRemoteJWKSet, jwtVerify } from 'jose'
import { object, optional, parse, string } from 'valibot'

export const githubOidcIssuer = 'https://token.actions.githubusercontent.com'
const defaultJwksUrl = new URL(`${githubOidcIssuer}/.well-known/jwks`)

const claimsSchema = object({
  actor: optional(string()),
  event_name: optional(string()),
  head_ref: optional(string()),
  job_workflow_ref: optional(string()),
  ref: optional(string()),
  repository: string(),
  repository_owner: string(),
  sha: optional(string()),
  sub: string(),
})

export interface GitHubActionsClaims {
  actor?: string
  eventName?: string
  headRef?: string
  jobWorkflowRef?: string
  ref?: string
  repository: string
  repositoryOwner: string
  sha?: string
  sub: string
}

export interface VerifyOidcOptions {
  audience?: string
  jwks?: JWTVerifyGetKey
}

let cachedJwks: JWTVerifyGetKey | undefined

/** Verifies a GitHub Actions OIDC JWT and extracts repository identity claims. */
export async function verifyGitHubActionsOidc(
  token: string,
  options: VerifyOidcOptions = {},
): Promise<GitHubActionsClaims> {
  const jwks = options.jwks ?? getDefaultJwks()
  const { payload } = await jwtVerify(token, jwks, {
    audience: options.audience,
    issuer: githubOidcIssuer,
  })

  const parsed = parse(claimsSchema, payload)

  return {
    actor: parsed.actor,
    eventName: parsed.event_name,
    headRef: parsed.head_ref,
    jobWorkflowRef: parsed.job_workflow_ref,
    ref: parsed.ref,
    repository: parsed.repository,
    repositoryOwner: parsed.repository_owner,
    sha: parsed.sha,
    sub: parsed.sub,
  }
}

function getDefaultJwks(): JWTVerifyGetKey {
  if (!cachedJwks) {
    cachedJwks = createRemoteJWKSet(defaultJwksUrl)
  }
  return cachedJwks
}

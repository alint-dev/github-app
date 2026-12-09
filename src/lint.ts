import type { RunResult } from './output'

import process from 'node:process'

import { x } from 'tinyexec'

import { parseRunResult } from './output'

const warmupTimeoutMs = 300_000

/** Runs `alint --format json` on the target paths and parses the JSON output. */
export async function runAlint(
  command: string,
  targets: readonly string[],
  cwd: string,
  options: { signal?: AbortSignal, xdgConfigHome?: string } = {},
): Promise<RunResult> {
  const result = await x(command, ['--format', 'json', ...targets], {
    nodeOptions: {
      cwd,
      env: options.xdgConfigHome
        ? { ...process.env, XDG_CONFIG_HOME: options.xdgConfigHome }
        : process.env,
    },
    signal: options.signal,
  })

  if (result.exitCode !== 0 && result.exitCode !== 1) {
    throw new Error(`alint exited with code ${result.exitCode}.\n${result.stderr || result.stdout}`)
  }

  return parseRunResult(result.stdout)
}

/** Warms up an OpenAI-compatible serverless model endpoint before concurrent lint calls. */
export async function warmupModelEndpoint(
  endpoint: string,
  apiKey: string,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const timeoutSignal = AbortSignal.timeout(warmupTimeoutMs)
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal

  const response = await fetchImpl(`${endpoint.replace(/\/+$/u, '')}/models`, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    method: 'GET',
    signal: combinedSignal,
  })

  if (!response.ok) {
    throw new Error(`Model warmup failed with HTTP ${response.status}: ${await response.text()}`)
  }
}

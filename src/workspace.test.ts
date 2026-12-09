import { describe, expect, it } from 'vitest'

import { isSafeOverlayPath } from './workspace'

describe('isSafeOverlayPath', () => {
  it('allows regular JS and TS source files', () => {
    expect(isSafeOverlayPath('src/index.ts')).toBe(true)
    expect(isSafeOverlayPath('packages/stage-ui/src/foo.tsx')).toBe(true)
    expect(isSafeOverlayPath('scripts/check.mjs')).toBe(true)
  })

  it('blocks alint configs, workflows, dependencies, traversal, and non-JS/TS files', () => {
    expect(isSafeOverlayPath('alint.config.ts')).toBe(false)
    expect(isSafeOverlayPath('packages/foo/alint.config.mjs')).toBe(false)
    expect(isSafeOverlayPath('.alint/rules.ts')).toBe(false)
    expect(isSafeOverlayPath('.github/workflows/alint.yml')).toBe(false)
    expect(isSafeOverlayPath('.github/scripts/evil.ts')).toBe(false)
    expect(isSafeOverlayPath('node_modules/pkg/index.js')).toBe(false)
    expect(isSafeOverlayPath('../escape.ts')).toBe(false)
    expect(isSafeOverlayPath('/etc/passwd.ts')).toBe(false)
    expect(isSafeOverlayPath('package.json')).toBe(false)
    expect(isSafeOverlayPath('README.md')).toBe(false)
  })
})

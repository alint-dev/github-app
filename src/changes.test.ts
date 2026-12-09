import { describe, expect, it } from 'vitest'

import { filterToChangedLines, parsePatch, toChangedLines } from './changes'

describe('parsePatch', () => {
  it('extracts new-file line ranges and skips pure deletions', () => {
    const patch = [
      '@@ -10,3 +10,5 @@ function foo() {',
      '@@ -30,2 +32,0 @@',
      '@@ -40 +40 @@',
    ].join('\n')

    expect(parsePatch(patch)).toEqual([
      { endLine: 14, startLine: 10 },
      { endLine: 40, startLine: 40 },
    ])
  })
})

describe('filterToChangedLines', () => {
  it('keeps diagnostics on changed lines and file-wide diagnostics', () => {
    const changedLines = toChangedLines([
      { filename: 'src/a.ts', patch: '@@ -1,1 +10,3 @@', status: 'modified' },
      { filename: 'src/removed.ts', patch: '@@ -1,2 +0,0 @@', status: 'removed' },
    ])

    const kept = filterToChangedLines(
      [
        { filePath: '/repo/src/a.ts', loc: { start: { column: 1, line: 11 } }, message: 'hit', ruleId: 'r1', severity: 'error' },
        { filePath: '/repo/src/a.ts', loc: { start: { column: 1, line: 50 } }, message: 'miss', ruleId: 'r1', severity: 'error' },
        { filePath: '/repo/src/a.ts', message: 'file-wide', ruleId: 'r2', severity: 'warn' },
      ],
      changedLines,
      p => p.replace('/repo/', ''),
    )

    expect(kept.map(d => d.message)).toEqual(['hit', 'file-wide'])
  })
})

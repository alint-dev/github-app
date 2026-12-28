import { describe, expect, it } from 'vitest'

import { filterToChangedLines, parsePatch, toChangedLines } from './changes'

describe('parsePatch', () => {
  it('excludes unchanged context around replacements and deletions', () => {
    const patch = [
      '@@ -10,4 +10,5 @@',
      ' before()',
      '-old()',
      '+first()',
      '+second()',
      ' unchanged()',
      '-removed()',
      '+third()',
      '@@ -30,3 +31,2 @@',
      ' keep()',
      '-obsolete()',
      ' after()',
    ].join('\n')

    expect(parsePatch(patch)).toEqual([
      { endLine: 12, startLine: 11 },
      { endLine: 14, startLine: 14 },
    ])
  })

  it('extracts new-file line ranges and skips pure deletions', () => {
    const patch = [
      '@@ -10,3 +10,5 @@ function foo() {',
      '-a',
      '-b',
      '-c',
      '+one',
      '+two',
      '+three',
      '+four',
      '+five',
      '@@ -30,2 +32,0 @@',
      '-d',
      '-e',
      '@@ -40 +40 @@',
      '-old',
      '+new',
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
      { filename: 'src/a.ts', patch: '@@ -10 +10,3 @@\n-old\n+a\n+b\n+c', status: 'modified' },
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

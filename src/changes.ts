import type { Diagnostic } from './output'

export interface ChangedFile {
  filename: string
  patch?: string
  status: string
}

export type ChangedLines = ReadonlyMap<string, 'all' | readonly LineRange[]>

export interface LineRange {
  endLine: number
  startLine: number
}

const hunkHeader = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/u

export function filterToChangedLines(
  diagnostics: readonly Diagnostic[],
  changedLines: ChangedLines,
  toRepositoryPath: (filePath: string) => string,
): Diagnostic[] {
  return diagnostics.filter((diagnostic) => {
    const ranges = changedLines.get(toRepositoryPath(diagnostic.filePath))

    if (ranges === undefined) {
      return false
    }

    if (ranges === 'all' || diagnostic.loc === undefined) {
      return true
    }

    const startLine = diagnostic.loc.start.line
    const endLine = diagnostic.loc.end?.line ?? startLine

    return ranges.some(range => startLine <= range.endLine && endLine >= range.startLine)
  })
}

export function parsePatch(patch: string): LineRange[] {
  const ranges: LineRange[] = []

  for (const line of patch.split('\n')) {
    const match = hunkHeader.exec(line)

    if (match === null) {
      continue
    }

    const startLine = Number(match[1])
    const count = match[2] === undefined ? 1 : Number(match[2])

    if (count > 0) {
      ranges.push({ endLine: startLine + count - 1, startLine })
    }
  }

  return ranges
}

export function toChangedLines(files: readonly ChangedFile[]): ChangedLines {
  return new Map(
    files
      .filter(file => file.status !== 'removed')
      .map(file => [file.filename, file.patch === undefined ? 'all' : parsePatch(file.patch)]),
  )
}

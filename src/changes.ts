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

const hunkHeader = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/u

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
  let newLine: number | undefined

  for (const line of patch.split('\n')) {
    const match = hunkHeader.exec(line)
    if (match) {
      newLine = Number(match[1])
      continue
    }

    // Only context and additions consume lines in the new file.
    if (newLine === undefined || (!line.startsWith(' ') && !line.startsWith('+'))) {
      continue
    }

    if (line.startsWith('+')) {
      const last = ranges.at(-1)
      if (last && last.endLine + 1 === newLine) {
        last.endLine = newLine
      }
      else {
        ranges.push({ endLine: newLine, startLine: newLine })
      }
    }
    newLine++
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

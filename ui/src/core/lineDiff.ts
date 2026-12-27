import { parseDiff, type ChangeData, type HunkData } from 'react-diff-view'

// Two long texts with almost nothing in common would hold up the page.
const MAX_PAIRS = 4_000_000

/** lineDiff compares two texts line by line and returns the whole text as one
 *  hunk, removed lines before added ones, as Git shows them. Only the lines
 *  between the first and the last difference are compared.
 *  shortcut: compares every pair of those lines, and past MAX_PAIRS shows them
 *  all as replaced; use a linear-space algorithm if that shows up. */
export function lineDiff(before: string[], after: string[]): HunkData {
  let head = 0
  while (
    head < Math.min(before.length, after.length) &&
    before[head] === after[head]
  )
    head++
  let tail = 0
  while (
    tail < Math.min(before.length, after.length) - head &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail++
  const cut = before.length - tail
  const grown = after.length - tail

  // common[i][j] is how many lines are the same from here to the end.
  const rows = (cut - head) * (grown - head) > MAX_PAIRS ? 0 : cut - head + 1
  const common = Array.from({ length: rows }, () =>
    new Array<number>(grown - head + 1).fill(0),
  )
  for (let i = rows - 2; i >= 0; i--)
    for (let j = grown - head - 1; j >= 0; j--)
      common[i][j] =
        before[head + i] === after[head + j]
          ? common[i + 1][j + 1] + 1
          : Math.max(common[i + 1][j], common[i][j + 1])

  const changes: ChangeData[] = []
  let i = 0
  let j = 0
  const keep = () =>
    changes.push({
      type: 'normal',
      isNormal: true,
      content: before[i],
      oldLineNumber: ++i,
      newLineNumber: ++j,
    })
  while (i < head) keep()
  while (i < cut || j < grown) {
    if (rows > 0 && i < cut && j < grown && before[i] === after[j]) keep()
    else if (
      i < cut &&
      (j === grown ||
        rows === 0 ||
        common[i - head + 1][j - head] >= common[i - head][j - head + 1])
    )
      changes.push({
        type: 'delete',
        isDelete: true,
        content: before[i],
        lineNumber: ++i,
      })
    else
      changes.push({
        type: 'insert',
        isInsert: true,
        content: after[j],
        lineNumber: ++j,
      })
  }
  while (i < before.length) keep()
  return {
    content: '',
    oldStart: 1,
    newStart: 1,
    oldLines: before.length,
    newLines: after.length,
    changes,
  }
}

/** The changed parts of a text with a few lines around each, as Git shows them. */
export function textHunks(
  before: string,
  after: string,
  context = 3,
): HunkData[] {
  const { changes } = lineDiff(
    before ? before.split('\n') : [],
    after ? after.split('\n') : [],
  )
  const changed = changes.flatMap((c, i) => (c.type === 'normal' ? [] : [i]))
  const parts: [from: number, to: number][] = []
  for (const i of changed) {
    const last = parts.at(-1)
    const to = Math.min(i + context + 1, changes.length)
    if (last && i - context <= last[1]) last[1] = to
    else parts.push([Math.max(i - context, 0), to])
  }
  return parts.map(([from, to]) => {
    const part = changes.slice(from, to)
    const old = part.flatMap((c) =>
      c.type === 'normal'
        ? [c.oldLineNumber]
        : c.type === 'delete'
          ? [c.lineNumber]
          : [],
    )
    const now = part.flatMap((c) =>
      c.type === 'normal'
        ? [c.newLineNumber]
        : c.type === 'insert'
          ? [c.lineNumber]
          : [],
    )
    const oldStart = old[0] ?? 0
    const newStart = now[0] ?? 0
    return {
      content: `@@ -${oldStart},${old.length} +${newStart},${now.length} @@`,
      oldStart,
      newStart,
      oldLines: old.length,
      newLines: now.length,
      changes: part,
    }
  })
}

const marks = { normal: ' ', insert: '+', delete: '-' }

/** The change of one file, in the shape Git gives it. */
export function fileDiff(name: string, before: string, after: string) {
  // The line end of the last line is not a line.
  const ends = before.endsWith('\n') && after.endsWith('\n')
  const [old, now] = ends ? [before.slice(0, -1), after.slice(0, -1)] : [before, after]
  return [
    `--- a/${name}`,
    `+++ b/${name}`,
    ...textHunks(old, now).flatMap(({ content, changes }) => [
      content,
      ...changes.map((c) => marks[c.type] + c.content),
    ]),
    '',
  ].join('\n')
}

const side = (hunk: HunkData, without: 'insert' | 'delete') =>
  hunk.changes.flatMap((c) => (c.type === without ? [] : [c.content]))

/** The lines a hunk covers, before and after the change. */
export const oldLines = (hunk: HunkData) => side(hunk, 'insert')
export const newLines = (hunk: HunkData) => side(hunk, 'delete')

/** The changed text with other lines where a hunk is. */
export function replaceHunk(after: string, hunk: HunkData, lines: string[]) {
  const all = after ? after.split('\n') : []
  const at = hunk.newLines > 0 ? hunk.newStart - 1 : hunk.newStart
  all.splice(at, hunk.newLines, ...lines)
  return all.join('\n')
}

/** The text before a change, from the text after it. From the last hunk to the
 *  first, so the line numbers of the others still hold. */
export const beforeChange = (after: string, hunks: HunkData[]) =>
  hunks
    .toReversed()
    .reduce((text, hunk) => replaceHunk(text, hunk, oldLines(hunk)), after)

/** Text with the changes of files, but not a history of several commits. */
export const looksLikeDiff = (text: string) =>
  (text.startsWith('diff --git ') ||
    /(^|\n)--- .*\n\+\+\+ .*\n@@ /.test(text)) &&
  !/\ncommit [0-9a-f]{40}/.test(text)

/** The first diff anywhere in a recorded value, such as a tool's result. */
export function diffIn(value: unknown): string | undefined {
  if (typeof value === 'string') return looksLikeDiff(value) ? value : undefined
  if (value === null || typeof value !== 'object') return undefined
  for (const item of Object.values(value)) {
    const found = diffIn(item)
    if (found) return found
  }
  return undefined
}

export function countChanges(hunks: HunkData[]) {
  const changes = hunks.flatMap((hunk) => hunk.changes)
  return {
    added: changes.filter((change) => change.type === 'insert').length,
    removed: changes.filter((change) => change.type === 'delete').length,
  }
}

/** The files of a diff, or none when the text cannot be read as one. */
export function filesInDiff(text: string) {
  try {
    return parseDiff(withGitHeaders(text)).filter(
      (file) => file.oldPath || file.newPath,
    )
  } catch {
    return []
  }
}

// The parser names a file only after the line Git writes above it, which a file
// write and `diff -u` do not have. What comes before the first file is left out.
function withGitHeaders(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  let named = false
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('diff --git ')) named = true
    if (
      lines[i].startsWith('--- ') &&
      lines[i + 1]?.startsWith('+++ ') &&
      lines[i + 2]?.startsWith('@@ ')
    ) {
      if (!named) out.push('diff --git a/file b/file')
      named = false
      out.push(withSide(lines[i], 'a'), withSide(lines[++i], 'b'))
    } else if (named || out.length > 0) out.push(lines[i])
  }
  return out.join('\n')
}

const withSide = (line: string, side: string) =>
  line
    .replace(/\t.*$/, '')
    .replace(/^(.{4})(?!\/dev\/null$|[ab]\/)/, `$1${side}/`)

/** How many lines a diff adds and removes. */
export const diffStat = (text: string) =>
  countChanges(filesInDiff(text).flatMap((file) => file.hunks))

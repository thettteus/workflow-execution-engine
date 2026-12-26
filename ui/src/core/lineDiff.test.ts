import { describe, expect, it } from 'vitest'

import {
  beforeChange,
  countChanges,
  diffIn,
  filesInDiff,
  lineDiff,
  looksLikeDiff,
  newLines,
  oldLines,
  replaceHunk,
  textHunks,
} from './lineDiff'

const marks = (before: string[], after: string[]) =>
  lineDiff(before, after).changes.map(
    (c) => `${{ insert: '+', delete: '-', normal: ' ' }[c.type]}${c.content}`,
  )

describe('lineDiff', () => {
  it('keeps what did not change and puts removed lines before added ones', () => {
    expect(marks(['a', 'b', 'c'], ['a', 'B', 'c', 'd'])).toEqual([
      ' a',
      '-b',
      '+B',
      ' c',
      '+d',
    ])
  })

  it('numbers the lines of each side on its own', () => {
    const hunk = lineDiff(['a', 'b'], ['x', 'a', 'b'])
    expect(hunk.changes).toMatchObject([
      { type: 'insert', lineNumber: 1 },
      { type: 'normal', oldLineNumber: 1, newLineNumber: 2 },
      { type: 'normal', oldLineNumber: 2, newLineNumber: 3 },
    ])
    expect(countChanges([hunk])).toEqual({ added: 1, removed: 0 })
  })

  it('handles a text that is new, or gone', () => {
    expect(marks([], ['a'])).toEqual(['+a'])
    expect(marks(['a'], [])).toEqual(['-a'])
  })
})

describe('diffIn', () => {
  it('finds a diff inside a recorded value, and nothing in plain text', () => {
    const diff = '--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n'
    expect(diffIn({ output: { status: 200, body: diff } })).toBe(diff)
    expect(diffIn({ output: 'a\n--- not a diff', n: [1, null] })).toBeUndefined()
  })
})

describe('filesInDiff', () => {
  const hunk = '@@ -1 +1 @@\n-old\n+new\n'
  const read = (text: string) =>
    filesInDiff(text).map((file) => [
      file.type,
      file.oldPath,
      file.newPath,
      file.hunks.flatMap((h) => h.changes.map((c) => c.content)),
    ])

  it.each([
    ['Git', `diff --git a/x.go b/x.go\n--- a/x.go\n+++ b/x.go\n${hunk}`],
    ['a file write', `--- a/x.go\n+++ b/x.go\n${hunk}`],
    ['diff -u', `--- x.go\t2026-12-01 10:00\n+++ x.go\t2026-12-02 10:00\n${hunk}`],
    ['git show', `commit abc\nAuthor: a\n\n    Why\n\ndiff --git a/x.go b/x.go\n--- a/x.go\n+++ b/x.go\n${hunk}`],
    ['Windows', `--- a/x.go\n+++ b/x.go\n${hunk}`.replaceAll('\n', '\r\n')],
  ])('names the file of a diff from %s', (_, text) => {
    expect(read(text)).toEqual([['modify', 'x.go', 'x.go', ['old', 'new']]])
  })

  it('keeps files apart, and tells a new one from a deleted one', () => {
    const text =
      '--- /dev/null\n+++ b/new.sql\n@@ -0,0 +1,2 @@\n+a\n+-- b\n' +
      '--- a/old.sql\n+++ /dev/null\n@@ -1,2 +0,0 @@\n--- a\n-b\n'
    expect(read(text)).toEqual([
      ['add', '/dev/null', 'new.sql', ['a', '-- b']],
      ['delete', 'old.sql', '/dev/null', ['-- a', 'b']],
    ])
  })

  it('leaves a history of commits as text', () => {
    const commit = `commit ${'a'.repeat(40)}\n\n    Why\n\ndiff --git a/x b/x\n--- a/x\n+++ b/x\n${hunk}`
    expect(looksLikeDiff(commit)).toBe(true)
    expect(looksLikeDiff(commit + commit)).toBe(false)
  })
})

describe('editing a change', () => {
  const before = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n')
  const after = before.replace('line 4', 'line four').replace('line 20\n', '').replace('line 28', 'line 28\nnew line')
  const hunks = textHunks(before, after)

  it('finds the text before from the text after', () => {
    expect(hunks).toHaveLength(3)
    expect(beforeChange(after, hunks)).toBe(before)
    expect(beforeChange('only\nnew', textHunks('', 'only\nnew'))).toBe('')
    expect(beforeChange('', textHunks('gone', ''))).toBe('gone')
  })

  it('puts other lines where a hunk is, and leaves the rest', () => {
    const edited = replaceHunk(after, hunks[0], newLines(hunks[0]).map((l) => l.replace('four', '4!')))
    expect(edited).toBe(after.replace('line four', 'line 4!'))
    expect(replaceHunk(after, hunks[1], oldLines(hunks[1]))).toBe(after.replace('line 19\n', 'line 19\nline 20\n'))
  })

  it('stays quick on two long texts with nothing in common', () => {
    const { changes } = lineDiff(
      ['same', ...Array.from({ length: 5000 }, (_, i) => `a${i}`), 'end'],
      ['same', ...Array.from({ length: 5000 }, (_, i) => `b${i}`), 'end'],
    )
    expect(changes).toHaveLength(10_002)
    expect(changes[0].type).toBe('normal')
    expect(changes.at(-1)?.type).toBe('normal')
  })
})

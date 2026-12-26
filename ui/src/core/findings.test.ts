import { expect, it } from 'vitest'
import { codeAt, placesOf, samePlace } from './findings'
import { filesInDiff } from './lineDiff'

it('groups findings by the line they point at, in order', () => {
  const places = placesOf([
    { line: 9, message: 'a' },
    { line: 4, message: 'b' },
    { line: 9, message: 'c' },
    { line: 9, file: 'x.go', message: 'd' },
    'loose',
    'loose',
  ])
  expect(places.map(({ line, file, findings }) => [line, file, findings.length])).toEqual([
    [9, undefined, 2],
    [4, undefined, 1],
    [9, 'x.go', 1],
    [undefined, undefined, 1],
    [undefined, undefined, 1],
  ])
})

it('matches places a few lines apart, in the same file when both name one', () => {
  const at = (line?: number, file?: string) => ({ line, file, findings: [] })
  expect(samePlace(at(966), at(968))).toBe(true)
  expect(samePlace(at(966), at(970))).toBe(false)
  expect(samePlace(at(966, 'a.go'), at(966))).toBe(true)
  expect(samePlace(at(966, 'a.go'), at(966, 'b.go'))).toBe(false)
  expect(samePlace(at(), at())).toBe(false)
})

it('shows the code of a finding only when one place can be it', () => {
  const file = (name: string) =>
    `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1,2 +1,2 @@\n one\n-two\n+second\n`
  const files = filesInDiff(file('src/a.go') + file('src/b.go'))
  expect(codeAt(files, { line: 2 })).toBeUndefined()
  expect(codeAt(files, { line: 2, file: 'b.go' })?.name).toBe('src/b.go')
  expect(codeAt(files, { line: 2, file: 'src/a.go' })?.changes.map((c) => c.content)).toEqual([
    'one',
    'two',
    'second',
  ])
  expect(codeAt(files, { line: 90, file: 'b.go' })).toBeUndefined()
  expect(codeAt(files, { line: 2, file: 'other/b.go' })).toBeUndefined()
})

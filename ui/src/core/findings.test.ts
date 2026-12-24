import { expect, it } from 'vitest'
import { placesOf, samePlace } from './findings'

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

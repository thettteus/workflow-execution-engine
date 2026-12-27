import { describe, expect, it } from 'vitest'

import { mentions } from './mentions'

const known = { steps: ['read-issue', 'save'], files: ['docs/format.md', 'format.md'], runs: ['exec-12'] }
const marked = (text: string) =>
  mentions(text, known)
    .map((p) => (p.open ? `[${p.open.kind} ${p.open.name}]` : p.text))
    .join('')

describe('mentions (REQ-AUTHOR-13)', () => {
  it.each([
    ['Look at docs/format.md.', 'Look at [file docs/format.md].'],
    ['In `read-issue` and Read Issue, run exec-12 failed', 'In [step read-issue] and [step read-issue], run [run exec-12] failed'],
    ['I save it before "save" and `save`.', 'I save it before "[step save]" and [step save].'],
    ['Not exec-123, read-issues, my/docs/format.md or format.mdx', 'Not exec-123, read-issues, my/docs/format.md or format.mdx'],
    ['(exec-12), exec-12', '([run exec-12]), [run exec-12]'],
  ])('%s', (text, want) => expect(marked(text)).toBe(want))

  it('leaves a text alone when nothing is known', () => {
    expect(mentions('a.b', { steps: [], files: [], runs: [] })).toEqual([{ text: 'a.b' }])
  })
})

import { describe, expect, it } from 'vitest'

import { readPartial } from './partialAnswer'

const answer = JSON.stringify({
  reply: 'Shorter "rules", one per line.\nNothing else é.',
  workers: [
    { id: 'reviewer', version: '1.0.0', contract: { goal: 'a {brace} and a [bracket]', successCriteria: ['One, two'] } },
    { id: 'fixer', objective: 'Fix it' },
  ],
  workflow: { nodes: [{ id: 'apply-fix', tool: { toolName: 'git' } }], edges: [] },
})

const upTo = (mark: string) => readPartial(answer.slice(0, answer.indexOf(mark) + mark.length))

describe('readPartial', () => {
  it('reads the reply while it is written', () => {
    expect(upTo('Shorter').reply).toBe('Shorter')
    expect(upTo('Shorter').part).toBe('reply')
    expect(readPartial(answer).reply).toBe('Shorter "rules", one per line.\nNothing else é.')
  })

  it('names the part being written', () => {
    expect(upTo('"One')).toMatchObject({ part: 'workers', id: 'reviewer', field: 'contract' })
    expect(upTo('"Fix')).toMatchObject({ part: 'workers', id: 'fixer', field: 'objective' })
    expect(upTo('"toolName"')).toMatchObject({ part: 'nodes', id: 'apply-fix', field: 'tool' })
    expect(upTo('"edges":[')).toMatchObject({ part: 'edges', id: undefined })
  })

  it('never fails on a cut or a wrapped answer', () => {
    for (let n = 0; n <= answer.length; n++) expect(() => readPartial(answer.slice(0, n))).not.toThrow()
    expect(readPartial('{"reply":"caf\\u00').reply).toBe('caf')
    expect(readPartial('{"reply":"a \\\\').reply).toBe('a \\')
    expect(readPartial('```json\n{"reply":"Done').reply).toBe('Done')
    expect(readPartial('Let me think')).toEqual({ reply: '', part: undefined, id: undefined, field: undefined })
  })
})

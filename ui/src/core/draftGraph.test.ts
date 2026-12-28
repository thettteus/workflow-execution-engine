import { describe, expect, it } from 'vitest'

import { draftGraph } from './draftGraph'
import type { Workflow } from './model'

const flow = (...edges: [string, string][]) => {
  const ids = [...new Set(edges.flat())]
  return {
    id: 'w', version: '1', budget: {},
    nodes: ids.map((id) => ({ id, worker: `${id}@1` })),
    edges: edges.map(([from, to]) => ({ from, to })),
  } as unknown as Workflow
}
const at = { a: { x: 7, y: 7 }, b: { x: 900, y: 7 }, c: { x: 1800, y: 7 } }

describe('draftGraph (REQ-UI-70)', () => {
  it('keeps the steps where they are when none comes, goes or is connected in another way', () => {
    const g = draftGraph(flow(['a', 'b']), flow(['a', 'b']), ['b'], at)
    expect(g.nodes.map((n) => n.position)).toEqual([at.a, at.b])
    expect(g.marks).toEqual({ b: 'changed' })
    expect(g.edges.map((e) => e.data.mark)).toEqual([undefined])
  })

  it('shows what is new and what goes, with no step over another', () => {
    const g = draftGraph(flow(['a', 'b'], ['b', 'c']), flow(['a', 'n'], ['n', 'c']), ['n'], at)
    expect(g.marks).toEqual({ n: 'new', b: 'gone' })
    expect(Object.fromEntries(g.edges.map((e) => [`${e.source}>${e.target}`, e.data.mark]))).toEqual({
      'a>n': 'new', 'n>c': 'new', 'a>b': 'gone', 'b>c': 'gone',
    })
    const places = g.nodes.map((n) => `${n.position.x},${n.position.y}`)
    expect(new Set(places).size).toBe(4)
  })

  it('draws a connection that only turned around without a circle', () => {
    const g = draftGraph(flow(['a', 'b']), flow(['b', 'a']), [], at)
    const x = Object.fromEntries(g.nodes.map((n) => [n.id, n.position.x]))
    expect(x.b).toBeLessThan(x.a)
    expect(g.edges.map((e) => e.data.mark)).toEqual(['new', 'gone'])
  })

  it('has no marks in a new workflow', () => {
    const g = draftGraph(undefined, flow(['a', 'b']), ['a', 'b'], {})
    expect(g.marks).toEqual({})
    expect(g.edges[0].data.mark).toBeUndefined()
  })
})

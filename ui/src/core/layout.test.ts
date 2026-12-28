import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { toGraph, type CanvasEdge, type CanvasNode } from './graph'
import { arrangeGraph } from './layout'
import type { Workflow } from './model'

function step(id: string): CanvasNode {
  return {
    id,
    data: { node: { id, worker: 'worker@1.0.0' } },
    position: { x: 0, y: 0 },
  }
}

function edge(source: string, target: string): CanvasEdge {
  return { id: `${source}-${target}`, source, target }
}

describe('a workflow with steps that have a place', () => {
  const chain = (...ids: string[]) =>
    ({
      id: 'w', version: '1', budget: {},
      nodes: ids.map((id) => ({ id, worker: `${id}@1` })),
      edges: ids.slice(1).map((to, i) => ({ from: ids[i], to })),
    }) as unknown as Workflow
  const places = (graph: ReturnType<typeof toGraph>) =>
    Object.fromEntries(graph.nodes.map((n) => [n.id, n.position]))

  it('lays all of them out again when a new step would cover one', () => {
    const before = places(toGraph(chain('read', 'classify')))
    const after = places(toGraph(chain('read', 'check', 'classify'), before))
    expect(after.check).toEqual(before.classify)
    expect(after.classify.x).toBeGreaterThan(after.check.x)
  })

  it('keeps their places when the new step has room', () => {
    const own = { read: { x: 3, y: 5 }, classify: { x: 40, y: 700 } }
    expect(places(toGraph(chain('read', 'classify', 'save'), own))).toMatchObject(own)
  })
})

describe('canvas arrangement', () => {
  beforeEach(() => vi.stubGlobal('innerWidth', 1800))
  afterEach(() => vi.unstubAllGlobals())

  it('centers a fork and join around the parallel branch lanes', () => {
    const [start, first, second, end] = arrangeGraph(
      ['start', 'first', 'second', 'end'].map(step),
      [
        edge('start', 'first'),
        edge('start', 'second'),
        edge('first', 'end'),
        edge('second', 'end'),
      ],
    )
    expect(first.position.x).toBe(second.position.x)
    expect(first.position.y).toBeLessThan(second.position.y)
    expect(start.position.y).toBe((first.position.y + second.position.y) / 2)
    expect(end.position.y).toBe(start.position.y)
    expect(start.position.x).toBeLessThan(first.position.x)
    expect(second.position.x).toBeLessThan(end.position.x)
  })

  it('continues a long workflow on the next band, always left to right', () => {
    const nodes = Array.from({ length: 14 }, (_, index) => step(String(index)))
    const edges = nodes
      .slice(1)
      .map((node, index) => edge(nodes[index].id, node.id))
    const layout = arrangeGraph([...nodes].reverse(), edges).reverse()
    const bands = [layout.slice(0, 5), layout.slice(5, 10), layout.slice(10)]
    expect(new Set(layout.map((node) => node.position.y)).size).toBe(3)
    for (const band of bands)
      expect(band.map((node) => node.position.x)).toEqual(
        band.map((_, index) => index * layout[1].position.x),
      )
  })

  it('takes the next band when the window cannot show every step', () => {
    const nodes = ['a', 'b', 'c', 'd', 'e'].map(step)
    const edges = nodes.slice(1).map((node, i) => edge(nodes[i].id, node.id))
    const bands = (width: number, height: number) => {
      vi.stubGlobal('innerWidth', width)
      vi.stubGlobal('innerHeight', height)
      return new Set(arrangeGraph(nodes, edges).map((node) => node.position.y)).size
    }
    expect([bands(1500, 800), bands(1360, 800), bands(380, 800)]).toEqual([1, 2, 3])
    // No arrangement shows them all here. One row shows them largest.
    expect(bands(1360, 260)).toBe(1)
  })

  it('leaves room to write a condition between the cards', () => {
    const nodes = ['a', 'b'].map(step)
    const gap = (edges: CanvasEdge[]) => arrangeGraph(nodes, edges)[1].position.x
    const plain = edge('a', 'b')
    const when = (path: string) =>
      gap([{ ...plain, data: { condition: { path, op: 'truthy' } } }])
    expect(when('approved')).toBeGreaterThan(gap([plain]))
    expect(when('approved-by-owner')).toBeGreaterThan(when('approved'))
    expect(when('x'.repeat(200))).toBe(when('x'.repeat(100)))
    // and only there
    const [, b, c] = arrangeGraph(['a', 'b', 'c'].map(step), [
      { ...plain, data: { condition: { path: 'approved-by-owner', op: 'truthy' } } },
      edge('b', 'c'),
    ])
    expect(c.position.x - b.position.x).toBe(gap([plain]))
  })

  it('packs disconnected components and keeps malformed cycles editable', () => {
    const nodes = ['a', 'b', 'c', 'd', 'e'].map(step)
    const edges = [edge('a', 'b'), edge('b', 'a'), edge('d', 'missing')]
    const layout = arrangeGraph(nodes, edges)
    expect(layout.map((node) => node.id)).toEqual(nodes.map((node) => node.id))
    expect(
      new Set(layout.map(({ position }) => `${position.x}:${position.y}`)).size,
    ).toBe(5)
    expect(Math.max(...layout.map(({ position }) => position.x))).toBeLessThan(
      900,
    )
  })
})

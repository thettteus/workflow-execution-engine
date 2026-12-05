import { describe, expect, it } from 'vitest'

import type { CanvasEdge, CanvasNode } from './graph'
import { arrangeGraph } from './layout'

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

describe('canvas arrangement', () => {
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

  it('folds a long chain with handles facing the next step at each turn', () => {
    const nodes = Array.from({ length: 12 }, (_, index) => step(String(index)))
    const edges = nodes
      .slice(1)
      .map((node, index) => edge(nodes[index].id, node.id))
    const layout = arrangeGraph([...nodes].reverse(), edges).reverse()
    expect(Math.max(...layout.map((node) => node.position.x))).toBe(600)
    expect(layout[2].position.x).toBe(layout[3].position.x)
    expect(layout[2].position.y).toBeLessThan(layout[3].position.y)
    expect(layout[2].sourcePosition).toBe('bottom')
    expect(layout[3].targetPosition).toBe('top')
    expect(layout[3].sourcePosition).toBe('left')
    expect(layout[3].position.x).toBeGreaterThan(layout[4].position.x)
  })

  it('keeps forward shortcuts in dependency layers instead of folding them', () => {
    const nodes = Array.from({ length: 8 }, (_, index) => step(String(index)))
    const edges = nodes
      .slice(1)
      .map((node, index) => edge(nodes[index].id, node.id))
    const layout = arrangeGraph(nodes, [...edges, edge('0', '7')])
    expect(layout.every((node) => node.targetPosition === 'top')).toBe(true)
    expect(layout[7].position.y).toBeGreaterThan(layout[6].position.y)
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

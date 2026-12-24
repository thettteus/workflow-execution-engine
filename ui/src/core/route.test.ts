import { describe, expect, it } from 'vitest'

import type { CanvasEdge, CanvasNode } from './graph'
import { arrangeGraph, COMPACT_HEIGHT, STEP_WIDTH } from './layout'
import { impliedEdges, routeEdges, type Box } from './route'
import { behind } from './route.testing'

const card = (x: number, y: number, height = 100): Box => ({ x, y, width: 200, height })
const link = (source: string, target: string) => ({ id: `${source}-${target}`, source, target })

describe('connection routes', () => {
  it('joins cards in a row with a straight line, whatever their heights', () => {
    const boxes = new Map([['a', card(0, 0, 80)], ['b', card(280, 0, 200)]])
    expect(routeEdges(boxes, [link('a', 'b')]).get('a-b')!.path).toBe('M200,30 L280,30')
  })

  it('runs a connection that skips a card around it', () => {
    const boxes = new Map([['a', card(0, 0)], ['b', card(280, 0)], ['c', card(560, 0)]])
    const route = routeEdges(boxes, [link('a', 'b'), link('b', 'c'), link('a', 'c')]).get('a-c')!
    expect(behind(route.path, boxes.get('b')!)).toBe(false)
    const [x, y] = route.label
    expect(x > 200 && x < 560 && (y < 0 || y > 100)).toBe(true)
  })

  it('runs straight ahead, then into the target, when the way is free', () => {
    const boxes = new Map([['a', card(0, 0)], ['b', card(280, 160)], ['c', card(560, 160)]])
    const { path } = routeEdges(boxes, [link('a', 'c')]).get('a-c')!
    expect(path).toMatch(/^M200,30 L530,30 /)
    expect(behind(path, boxes.get('b')!)).toBe(false)
  })

  it('returns to the start of the next row between the rows', () => {
    const boxes = new Map([['a', card(560, 0)], ['b', card(0, 160)], ['c', card(280, 0)]])
    const { path } = routeEdges(boxes, [link('a', 'b')]).get('a-b')!
    expect([...boxes.values()].some((box) => behind(path, box))).toBe(false)
  })

  it('keeps lines of different cards apart in a shared gap', () => {
    const boxes = new Map([
      ['a', card(0, 0)], ['b', card(280, 0)], ['c', card(560, 0)], ['d', card(840, 0)],
    ])
    const routes = routeEdges(boxes, [link('a', 'c'), link('b', 'd')])
    expect(routes.get('a-c')!.label[1]).not.toBe(routes.get('b-d')!.label[1])
  })

  it('tells connections that only hand over data from those that set the order', () => {
    const links = [link('a', 'b'), link('b', 'c'), link('a', 'c'), link('a', 'd'), link('c', 'a')]
    expect([...impliedEdges(links)]).toEqual(['a-c'])
  })

  it('still draws a connection when no way is free, and skips missing steps', () => {
    const boxes = new Map([['a', card(0, 0)], ['b', card(100, 20)]])
    const routes = routeEdges(boxes, [link('a', 'b'), link('a', 'gone')])
    expect(routes.get('a-b')!.path).toMatch(/^M/)
    expect(routes.size).toBe(1)
  })

  it('keeps every line of a dense 200-step graph off the cards, fast enough to drag', () => {
    const nodes: CanvasNode[] = Array.from({ length: 200 }, (_, i) => ({
      id: `n${i}`, position: { x: 0, y: 0 }, data: { node: { id: `n${i}`, worker: 'w@1.0.0' } },
    }))
    const edges: CanvasEdge[] = nodes.slice(1).flatMap((n, i) => [
      { id: `c${i}`, source: `n${Math.floor(i / 3)}`, target: n.id },
      ...(i > 40 && i % 5 === 0 ? [{ id: `s${i}`, source: `n${i % 11}`, target: n.id }] : []),
    ])
    const boxes = new Map(
      arrangeGraph(nodes, edges).map((n) => [n.id, { ...n.position, width: STEP_WIDTH, height: COMPACT_HEIGHT }]),
    )
    const start = performance.now()
    const routes = routeEdges(boxes, edges)
    expect(performance.now() - start).toBeLessThan(200)
    const crossed = edges.filter((e) => [...boxes.values()].some((box) => behind(routes.get(e.id)!.path, box)))
    expect(crossed.map((e) => e.id)).toEqual([])
  })
})

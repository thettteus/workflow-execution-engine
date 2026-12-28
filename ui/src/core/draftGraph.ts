import { toGraph, type CanvasEdge, type CanvasEdgeData, type CanvasNode, type XY } from './graph'
import type { Edge, Workflow } from './model'

/** What a draft does to a step or a connection. */
export type Mark = 'new' | 'changed' | 'gone'

const nameOf = ({ from, to, condition }: Edge) => JSON.stringify([from, to, condition ?? null])

/** A draft as a graph, with what it takes away still in it. A new workflow has no
 *  marks: all of it is new. The steps stay where the person has them, unless some
 *  come, go or are connected in another way. */
export function draftGraph(
  base: Workflow | undefined,
  draft: Workflow,
  changed: string[],
  positions: Record<string, XY>,
): {
  nodes: CanvasNode[]
  edges: (CanvasEdge & { data: CanvasEdgeData })[]
  marks: Record<string, Mark>
} {
  const has = (wf: Workflow, id: string) => wf.nodes.some((n) => n.id === id)
  const gone = (base?.nodes ?? []).filter((n) => !has(draft, n.id))
  const now = draft.edges.map(nameOf)
  const before = base?.edges.map(nameOf) ?? []
  const cut = (base?.edges ?? []).filter((e) => !now.includes(nameOf(e)))
  const marks: Record<string, Mark> = {}
  for (const { id } of base ? draft.nodes : [])
    if (!has(base!, id)) marks[id] = 'new'
    else if (changed.includes(id)) marks[id] = 'changed'
  for (const { id } of gone) marks[id] = 'gone'

  const moved =
    Object.values(marks).some((m) => m !== 'changed') ||
    cut.length > 0 ||
    now.some((name) => !before.includes(name))
  // The order comes from the draft: a connection it removes can point backwards.
  // Only the ones of a removed step help to place it.
  const kept = cut.filter((e) => !has(draft, e.from) || !has(draft, e.to))
  const graph = toGraph(
    { ...draft, nodes: [...draft.nodes, ...gone], edges: [...draft.edges, ...kept] },
    moved ? undefined : positions,
  )
  const mark = (at: number): Mark | undefined =>
    at >= draft.edges.length ? 'gone' : base && !before.includes(now[at]) ? 'new' : undefined
  return {
    nodes: graph.nodes,
    edges: [
      ...graph.edges.map((e, at) => ({ ...e, data: { ...e.data, still: true, mark: mark(at) } })),
      ...cut
        .filter((e) => !kept.includes(e))
        .map((e) => ({
          id: `cut:${nameOf(e)}`,
          source: e.from,
          target: e.to,
          data: { condition: e.condition, still: true, mark: 'gone' as const },
        })),
    ],
    marks,
  }
}

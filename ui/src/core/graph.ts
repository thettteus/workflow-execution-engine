// Map the canonical Workflow onto a React Flow graph and back. The canvas adds
// exactly one thing the definition doesn't have — node positions — and this
// module keeps that strictly UI-side: fromGraph drops positions, so nothing the
// user drags ever changes the exported definition. Everything else (node
// bodies, edge conditions, order) survives the round-trip untouched, which is
// what makes REQ-UI-01's "zero drift" true by construction.

import type { Edge as RFEdge, Node as RFNode } from '@xyflow/react'
import { arrangeGraph, COMPACT_HEIGHT, STEP_WIDTH } from './layout'
import type { Route } from './route'
import type {
  Condition,
  Edge as WFEdge,
  Node as WFNode,
  Workflow,
} from './model'

export interface XY {
  x: number
  y: number
}

// React Flow constrains node/edge data to Record<string, unknown>, so the
// canonical node/edge are carried inside a data wrapper that satisfies it.
export interface CanvasNodeData extends Record<string, unknown> {
  node: WFNode
  compact?: boolean
}
export interface CanvasEdgeData extends Record<string, unknown> {
  condition?: Condition
  // Drawn, never saved: where the line goes and what the run on screen did.
  route?: Route
  run?: 'taken' | 'not-taken'
  /** Adds no order of its own; shown with the steps it joins. */
  quiet?: boolean
  /** Whether it joins the step a person points at or has open. */
  focus?: 'on' | 'off'
  /** In a draft: nothing can be added on it, and what the draft does to it. */
  still?: boolean
  mark?: 'new' | 'changed' | 'gone'
}

export type CanvasNode = RFNode<CanvasNodeData>
export type CanvasEdge = RFEdge<CanvasEdgeData>

export interface CanvasGraph {
  nodes: CanvasNode[]
  edges: CanvasEdge[]
}

/** Workflow-level fields the canvas graph does not carry, needed to rebuild a
 *  Workflow from it. */
export interface WorkflowMeta {
  id: string
  version: string
  budget: Workflow['budget']
  defaults?: Workflow['defaults']
  inputs?: Workflow['inputs']
}

/** toGraph renders a Workflow as React Flow nodes/edges. Positions come from the
 *  optional canvas map, with dependency-based layout for unplaced nodes. */
export function toGraph(
  wf: Workflow,
  positions?: Record<string, XY>,
): CanvasGraph {
  const nodes: CanvasNode[] = wf.nodes.map((node) => ({
    id: node.id,
    position: { x: 0, y: 0 },
    data: { node },
  }))
  const edges: CanvasEdge[] = wf.edges.map((e, i) => ({
    id: `e${i}:${e.from}->${e.to}`,
    source: e.from,
    target: e.to,
    data: e.condition ? { condition: e.condition } : undefined,
  }))
  const arranged = arrangeGraph(nodes, edges)
  const kept = arranged.map((node) => ({
    ...node,
    position: positions?.[node.id] ?? node.position,
  }))
  // A step with no place yet can land on one that has its own. Then all of them
  // are laid out again, so none hides another.
  const hidden = kept.some(
    (node) =>
      !positions?.[node.id] &&
      kept.some(
        (other) =>
          other !== node &&
          Math.abs(other.position.x - node.position.x) < STEP_WIDTH &&
          Math.abs(other.position.y - node.position.y) < COMPACT_HEIGHT,
      ),
  )
  return { nodes: hidden ? arranged : kept, edges }
}

/** fromGraph rebuilds the canonical Workflow from the canvas. Positions are
 *  discarded; node bodies and edge conditions are preserved; node/edge order
 *  follows the canvas arrays. `meta` supplies the workflow-level fields. */
export function fromGraph(graph: CanvasGraph, meta: WorkflowMeta): Workflow {
  const nodes: WFNode[] = graph.nodes.map((n) => n.data.node)
  const edges: WFEdge[] = graph.edges.map((e) => {
    const edge: WFEdge = { from: e.source, to: e.target }
    if (e.data?.condition) edge.condition = e.data.condition
    return edge
  })
  const wf: Workflow = {
    id: meta.id,
    version: meta.version,
    nodes,
    edges,
    budget: meta.budget,
  }
  if (meta.defaults) wf.defaults = meta.defaults
  if (meta.inputs) wf.inputs = meta.inputs
  return wf
}

/** metaOf extracts the workflow-level fields toGraph/fromGraph don't carry. */
export function metaOf(wf: Workflow): WorkflowMeta {
  const meta: WorkflowMeta = { id: wf.id, version: wf.version, budget: wf.budget }
  if (wf.defaults) meta.defaults = wf.defaults
  if (wf.inputs) meta.inputs = wf.inputs
  return meta
}

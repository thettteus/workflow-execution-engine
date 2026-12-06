import { Position } from '@xyflow/react'

import type { CanvasEdge, CanvasNode } from './graph'

// The existing card is 256px wide. Compact cards reserve room for a live
// status, a single error line and the output control.
export const STEP_WIDTH = 256
export const COMPACT_HEIGHT = 170
export const PREVIEW_HEIGHT = 252
const COLUMN_GAP = 44
const ROW_GAP = 28
const GROUP_GAP = 48
const ROW_LENGTH = 3

type Layout = Pick<CanvasNode, 'position' | 'sourcePosition' | 'targetPosition'>

function columnsFor(count: number) {
  return Math.max(ROW_LENGTH, Math.ceil(Math.sqrt(count / 2)))
}

/** Lay out connected steps by dependency, then pack independent groups. */
export function arrangeGraph(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
): CanvasNode[] {
  const links = new Map(
    nodes.map((node) => [
      node.id,
      { parents: new Set<string>(), children: new Set<string>() },
    ]),
  )
  for (const edge of edges) {
    if (!links.has(edge.source) || !links.has(edge.target)) continue
    links.get(edge.source)!.children.add(edge.target)
    links.get(edge.target)!.parents.add(edge.source)
  }

  const visited = new Set<string>()
  const groups: string[][] = []
  for (const node of nodes) {
    if (visited.has(node.id)) continue
    const group = [node.id]
    visited.add(node.id)
    for (const id of group) {
      const { parents, children } = links.get(id)!
      for (const neighbor of [...parents, ...children]) {
        if (visited.has(neighbor)) continue
        visited.add(neighbor)
        group.push(neighbor)
      }
    }
    groups.push(group)
  }

  const placements = new Map<string, Layout & { compact: boolean }>()
  const shelfWidth = columnsFor(groups.length) * (STEP_WIDTH + GROUP_GAP)
  let groupX = 0
  let groupY = 0
  let shelfHeight = 0
  for (const group of groups) {
    const pending = new Map(
      group.map((id) => [id, links.get(id)!.parents.size]),
    )
    const queue = group.filter((id) => pending.get(id) === 0)
    const depth = new Map<string, number>()
    const layers: string[][] = []
    for (const id of queue) {
      const rank = depth.get(id) ?? 0
      const layer = (layers[rank] ??= [])
      layer.push(id)
      for (const child of links.get(id)!.children) {
        depth.set(child, Math.max(depth.get(child) ?? 0, rank + 1))
        const remaining = pending.get(child)! - 1
        pending.set(child, remaining)
        if (remaining === 0) queue.push(child)
      }
    }

    const widthInSteps = Math.max(0, ...layers.map((layer) => layer.length))
    const cyclic = queue.length !== group.length
    const folded =
      !cyclic &&
      layers.length > ROW_LENGTH * 2 &&
      group.every((id) => {
        const { parents, children } = links.get(id)!
        return parents.size <= 1 && children.size <= 1
      })
    const vertical =
      !cyclic && !folded && layers.length > Math.max(3, widthInSteps * 2)
    const compact =
      vertical || folded || (group.length === 1 && groups.length > ROW_LENGTH)
    const stepHeight = compact ? COMPACT_HEIGHT : PREVIEW_HEIGHT
    const column = STEP_WIDTH + COLUMN_GAP
    const row = stepHeight + ROW_GAP
    const layout = new Map<string, Layout>()

    if (folded || cyclic) {
      const ordered = folded ? queue : group
      const columns = columnsFor(group.length)
      ordered.forEach((id, index) => {
        const line = Math.floor(index / columns)
        const offset = index % columns
        const reversed = folded && line % 2 === 1
        const across = reversed ? Position.Left : Position.Right
        layout.set(id, {
          position: {
            x: (reversed ? columns - offset - 1 : offset) * column,
            y: line * row,
          },
          sourcePosition:
            folded && offset === columns - 1 ? Position.Bottom : across,
          targetPosition:
            folded && index > 0 && offset === 0
              ? Position.Top
              : reversed
                ? Position.Right
                : Position.Left,
        })
      })
    } else {
      // Order each stage by the lanes it feeds in the following stage.
      // Stable ties preserve traversal order when the dependency gives no cue.
      for (let rank = layers.length - 2; rank >= 0; rank--) {
        const lanes = new Map(layers[rank + 1].map((id, index) => [id, index]))
        const center = new Map(
          layers[rank].map((id, index) => {
            const adjacent = [...links.get(id)!.children].flatMap((child) => {
              const lane = lanes.get(child)
              return lane === undefined ? [] : [lane]
            })
            const average =
              adjacent.length > 0
                ? adjacent.reduce((sum, lane) => sum + lane, 0) /
                  adjacent.length
                : index
            return [id, average]
          }),
        )
        layers[rank].sort((a, b) => center.get(a)! - center.get(b)!)
      }
      layers.forEach((layer, rank) => {
        layer.forEach((id, index) => {
          const lane = index + (widthInSteps - layer.length) / 2
          layout.set(id, {
            position: vertical
              ? { x: lane * column, y: rank * row }
              : { x: rank * column, y: lane * row },
            sourcePosition: vertical ? Position.Bottom : Position.Right,
            targetPosition: vertical ? Position.Top : Position.Left,
          })
        })
      })
    }

    const width =
      Math.max(...Array.from(layout.values(), ({ position }) => position.x)) +
      STEP_WIDTH
    const height =
      Math.max(...Array.from(layout.values(), ({ position }) => position.y)) +
      stepHeight
    if (groupX > 0 && groupX + width > shelfWidth) {
      groupX = 0
      groupY += shelfHeight + GROUP_GAP
      shelfHeight = 0
    }
    for (const [id, step] of layout) {
      placements.set(id, {
        ...step,
        position: { x: groupX + step.position.x, y: groupY + step.position.y },
        compact,
      })
    }
    groupX += width + GROUP_GAP
    shelfHeight = Math.max(shelfHeight, height)
  }

  return nodes.map((node) => {
    const { compact, ...placement } = placements.get(node.id)!
    if (
      node.position.x === placement.position.x &&
      node.position.y === placement.position.y &&
      node.sourcePosition === placement.sourcePosition &&
      node.targetPosition === placement.targetPosition &&
      (node.data.compact ?? false) === compact
    )
      return node
    return { ...node, ...placement, data: { ...node.data, compact } }
  })
}

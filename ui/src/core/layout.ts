import type { CanvasEdge, CanvasNode } from './graph'
import { conditionLabel } from './labels'

// A compact card reserves room for a live status, a single error line and the
// output control; a full one also shows the start of its output.
export const STEP_WIDTH = 240
export const COMPACT_HEIGHT = 132
export const PREVIEW_HEIGHT = 200
// Room for the lines between cards.
const COLUMN_GAP = 72
const ROW_GAP = 32
const BAND_GAP = 28
const GROUP_GAP = 56
const ROW_LENGTH = 3
const STAGES_PER_BAND = 6

/** Room for a condition written on a line. The label is 11px text and stops
 *  growing at 160px (.step-edge-condition). */
const conditionGap = (label: string) =>
  32 + Math.min(160, 16 + label.length * 5.5)

function columnsFor(count: number) {
  return Math.max(ROW_LENGTH, Math.ceil(Math.sqrt(count / 2)))
}

/** Lay out connected steps by dependency, left to right, then pack independent
 *  groups. A long workflow continues on the next band, like text. */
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

  const placements = new Map<
    string,
    Pick<CanvasNode, 'position'> & { compact: boolean }
  >()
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

    const cyclic = queue.length !== group.length
    const compact =
      layers.length > ROW_LENGTH ||
      (group.length === 1 && groups.length > ROW_LENGTH)
    const stepHeight = compact ? COMPACT_HEIGHT : PREVIEW_HEIGHT
    const column =
      STEP_WIDTH +
      Math.max(
        COLUMN_GAP,
        ...edges.map(({ target, data }) =>
          data?.condition && depth.has(target)
            ? conditionGap(conditionLabel(data.condition))
            : 0,
        ),
      )
    const row = stepHeight + ROW_GAP
    const layout = new Map<string, CanvasNode['position']>()

    if (cyclic) {
      const columns = columnsFor(group.length)
      group.forEach((id, index) =>
        layout.set(id, {
          x: (index % columns) * column,
          y: Math.floor(index / columns) * row,
        }),
      )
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
      // Bands of similar length, so the last one is not a lone step.
      const bands = Math.ceil(layers.length / STAGES_PER_BAND)
      const stages = Math.ceil(layers.length / bands)
      let top = 0
      for (let first = 0; first < layers.length; first += stages) {
        const band = layers.slice(first, first + stages)
        const lanes = Math.max(...band.map((layer) => layer.length))
        band.forEach((layer, stage) =>
          layer.forEach((id, index) =>
            layout.set(id, {
              x: stage * column,
              y: top + (index + (lanes - layer.length) / 2) * row,
            }),
          ),
        )
        top += lanes * row + BAND_GAP
      }
    }

    const width =
      Math.max(...Array.from(layout.values(), ({ x }) => x)) +
      STEP_WIDTH
    const height =
      Math.max(...Array.from(layout.values(), ({ y }) => y)) +
      stepHeight
    if (groupX > 0 && groupX + width > shelfWidth) {
      groupX = 0
      groupY += shelfHeight + GROUP_GAP
      shelfHeight = 0
    }
    for (const [id, step] of layout) {
      placements.set(id, {
        position: { x: groupX + step.x, y: groupY + step.y },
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
      (node.data.compact ?? false) === compact
    )
      return node
    return { ...node, ...placement, data: { ...node.data, compact } }
  })
}

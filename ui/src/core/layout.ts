import type { CanvasEdge, CanvasNode } from './graph'
import { conditionLabel } from './labels'

// The heights of a card while a run is on it (.step-card): a compact one says how
// the step went, a full one also shows what it made.
export const STEP_WIDTH = 240
export const COMPACT_HEIGHT = 132
export const PREVIEW_HEIGHT = 246
// Room for the lines between cards.
const COLUMN_GAP = 72
const ROW_GAP = 32
const BAND_GAP = 28
const GROUP_GAP = 56
const ROW_LENGTH = 3
const STAGES_PER_BAND = 6
// Wide graphs should pan instead of shrinking their cards past legibility.
// The opening view keeps this reading floor. "Show every step" can go smaller.
export const READABLE_ZOOM = 0.8

/** What an open Run activity leaves is too low for the canvas tools, and for
 *  cards to read: there the canvas shows where the run is. */
export const isLow = (height: number) => height < 420

/** Space the floating islands take from each side of the canvas, asked again
 *  each time: they move when the window changes size. */
export function room(height: number, width = window.innerWidth) {
  const phone = window.innerWidth < 720
  const low = isLow(height)
  // The canvas tools stand one row up from Run activity and Ask AI.
  const raised = width < 800 || window.innerWidth < 992
  return {
    left: phone ? 20 : 92,
    right: phone ? 20 : 96,
    top: low ? 74 : 112,
    bottom: low ? 12 : phone ? 184 : raised ? 128 : 76,
  }
}

/** How large steps that take this much room are when all of them are in view. */
export function wholeZoom(
  wide: number,
  tall: number,
  width = window.innerWidth,
  height = window.innerHeight,
) {
  const { left, right, top, bottom } = room(height, width)
  return Math.min(1, (width - left - right) / wide, (height - top - bottom) / tall)
}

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
    // A step and the room before the next column, wider where a condition is written.
    const column = (next: (id: string) => boolean) =>
      STEP_WIDTH +
      Math.max(
        COLUMN_GAP,
        ...edges.map(({ target, data }) =>
          data?.condition && next(target)
            ? conditionGap(conditionLabel(data.condition))
            : 0,
        ),
      )
    const row = stepHeight + ROW_GAP
    let layout = new Map<string, CanvasNode['position']>()

    if (cyclic) {
      const columns = columnsFor(group.length)
      const width = column((id) => depth.has(id))
      group.forEach((id, index) =>
        layout.set(id, {
          x: (index % columns) * width,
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
      const inBands = (bands: number) => {
        const stages = Math.ceil(layers.length / bands)
        const places = new Map<string, CanvasNode['position']>()
        // The columns are the same in every band, so that a line fits between them.
        const lefts = [0]
        while (lefts.length < stages) {
          const width = column((id) => depth.get(id)! % stages === lefts.length)
          lefts.push(lefts.at(-1)! + width)
        }
        let top = 0
        for (let first = 0; first < layers.length; first += stages) {
          const band = layers.slice(first, first + stages)
          const lanes = Math.max(...band.map((layer) => layer.length))
          band.forEach((layer, stage) =>
            layer.forEach((id, index) =>
              places.set(id, {
                x: lefts[stage],
                y: top + (index + (lanes - layer.length) / 2) * row,
              }),
            ),
          )
          top += lanes * row + BAND_GAP
        }
        const zoom = wholeZoom(lefts.at(-1)! + STEP_WIDTH, top - BAND_GAP - ROW_GAP)
        return { places, zoom }
      }
      // As few bands as this window shows whole and readable, or else the ones
      // that show the steps largest.
      let bands = Math.ceil(layers.length / STAGES_PER_BAND)
      let best = inBands(bands)
      while (best.zoom < READABLE_ZOOM && ++bands <= layers.length) {
        const next = inBands(bands)
        if (next.zoom > best.zoom) best = next
      }
      layout = best.places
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

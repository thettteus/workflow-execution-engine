import type { FitViewOptions, Viewport } from '@xyflow/react'
import type { CanvasNode } from './graph'
import {
  COMPACT_HEIGHT,
  isLow,
  READABLE_ZOOM,
  room,
  STEP_WIDTH,
  wholeZoom,
} from './layout'

export const OVERVIEW_MIN_ZOOM = 0.12
const LOW_ZOOM = 0.4

/** Every step, as large as it fits. */
export function wholeWorkflow(height: number): FitViewOptions {
  const { left, right, top, bottom } = room(height)
  return {
    padding: { left: `${left}px`, right: `${right}px`, top: `${top}px`, bottom: `${bottom}px` },
    minZoom: OVERVIEW_MIN_ZOOM,
    maxZoom: 1,
  }
}

/** openingViewport shows the whole workflow when it stays readable. A larger
 *  one opens at its first steps, from the left. */
export function openingViewport(
  nodes: CanvasNode[],
  width: number,
  height: number,
): Viewport {
  const boxes = nodes.map(({ position, measured }) => ({
    ...position,
    right: position.x + STEP_WIDTH,
    bottom: position.y + (measured?.height ?? COMPACT_HEIGHT),
  }))
  const x = Math.min(...boxes.map((b) => b.x))
  const y = Math.min(...boxes.map((b) => b.y))
  const wide = Math.max(...boxes.map((b) => b.right)) - x
  const tall = Math.max(...boxes.map((b) => b.bottom)) - y
  const { left, right, top, bottom } = room(height, width)
  const across = width - left - right
  const down = height - top - bottom
  const zoom = Math.max(
    isLow(height) ? LOW_ZOOM : READABLE_ZOOM,
    wholeZoom(wide, tall, width, height),
  )
  return {
    x: left + spare(across, wide * zoom) - x * zoom,
    y: top + spare(down, tall * zoom) - y * zoom,
    zoom,
  }
}

/** The view as it is when the step is clear of the islands, else moved no
 *  further than it takes, so the steps before it stay beside it. */
export function viewWithStep(
  { position, measured }: CanvasNode,
  view: Viewport,
  width: number,
  height: number,
): Viewport {
  const { zoom } = view
  const { left, right, top, bottom } = room(height, width)
  const wide = STEP_WIDTH * zoom
  const tall = (measured?.height ?? COMPACT_HEIGHT) * zoom
  const x = position.x * zoom
  const y = position.y * zoom
  if (
    x + view.x >= left - 12 &&
    x + view.x + wide <= width - 12 &&
    y + view.y >= 64 &&
    y + view.y + tall <= height - bottom + 12
  )
    return view
  // In a space smaller than the step, its start is what shows.
  const clear = (at: number, from: number, to: number) =>
    Math.max(from, Math.min(at, to))
  return {
    x: clear(x + view.x, left, width - right - wide) - x,
    y: clear(y + view.y, top, height - bottom - tall) - y,
    zoom,
  }
}

const spare = (space: number, size: number) => Math.max(0, (space - size) / 2)

/** Whether a place on the canvas shows any step. */
export function showsAStep(
  nodes: CanvasNode[],
  { x, y, zoom }: Viewport,
  width: number,
  height: number,
) {
  return nodes.some(({ position, measured }) => {
    const left = position.x * zoom + x
    const top = position.y * zoom + y
    return (
      left < width &&
      top < height &&
      left + STEP_WIDTH * zoom > 0 &&
      top + (measured?.height ?? COMPACT_HEIGHT) * zoom > 0
    )
  })
}

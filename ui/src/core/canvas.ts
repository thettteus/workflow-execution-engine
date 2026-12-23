import type { FitViewOptions, Viewport } from '@xyflow/react'
import type { CanvasNode } from './graph'
import { COMPACT_HEIGHT, STEP_WIDTH } from './layout'

// Wide graphs should pan instead of shrinking their cards past legibility.
// The opening view keeps this reading floor. "Show every step" can go smaller.
export const READABLE_FIT_VIEW = {
  // Clear of the dock, which is at the left except on a phone, and of the
  // islands above and below.
  padding: {
    left: window.innerWidth < 720 ? '20px' : '92px',
    right: '20px',
    top: '112px',
    bottom: '72px',
  },
  minZoom: 0.8,
  maxZoom: 1,
} as const satisfies FitViewOptions

export const OVERVIEW_MIN_ZOOM = 0.12

// Space the floating islands take from each side of the canvas.
const ROOM = {
  left: window.innerWidth < 720 ? 20 : 92,
  right: window.innerWidth < 720 ? 20 : 96,
  top: 112,
  bottom: 76,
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
  const across = width - ROOM.left - ROOM.right
  const down = height - ROOM.top - ROOM.bottom
  const { minZoom, maxZoom } = READABLE_FIT_VIEW
  const zoom = Math.max(
    minZoom,
    Math.min(maxZoom, across / wide, down / tall),
  )
  const spare = (room: number, size: number) =>
    Math.max(0, (room - size * zoom) / 2)
  return {
    x: ROOM.left + spare(across, wide) - x * zoom,
    y: ROOM.top + spare(down, tall) - y * zoom,
    zoom,
  }
}

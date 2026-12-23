import type { FitViewOptions } from '@xyflow/react'
import type { CanvasNode } from './graph'

// Wide graphs should pan instead of shrinking their cards past legibility.
// The initial camera preserves this reading floor. The fit control can show
// the full graph at a smaller scale on demand.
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

export function initialFitView(nodes: CanvasNode[]): FitViewOptions {
  if (nodes.length === 0) return READABLE_FIT_VIEW
  const x = nodes.map(({ position }) => position.x)
  const y = nodes.map(({ position }) => position.y)
  const left = Math.min(...x)
  const top = Math.min(...y)
  const wide = Math.max(...x) - left > 720
  const tall = Math.max(...y) - top > 480
  if (!wide && !tall) return READABLE_FIT_VIEW

  const initialSteps = tall
    ? nodes.filter(({ position }) => position.y - top <= 360)
    : nodes.filter(({ position }) => position.x - left <= 600)
  return {
    ...READABLE_FIT_VIEW,
    nodes: initialSteps,
  }
}

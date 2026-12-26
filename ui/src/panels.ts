// The panels around the canvas: the settings of a step, the review of a run, the
// AI assistant and Run activity. The one opened last is in front. Where two have
// no room, the one behind waits as it is and comes back when the other closes.

import { useEffectEvent, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { shallow } from 'zustand/shallow'

import type { PendingApproval } from './core/approvals'
import { transition } from './core/transition'

export type Panel = 'review' | 'details' | 'assistant'

export const usePanels = create<{ front: Panel[] }>(() => ({
  front: ['review', 'details', 'assistant'],
}))

/** Puts a panel before the others. */
export const raise = (panel: Panel) =>
  usePanels.setState((s) =>
    s.front[0] === panel
      ? s
      : { front: [panel, ...s.front.filter((other) => other !== panel)] },
  )

/** Which of the open panels are on screen. */
export function inFront(
  front: Panel[],
  open: Record<Panel, boolean>,
  /** Whether the assistant fits beside this panel and the canvas. */
  fits: (side: 'review' | 'details') => boolean,
): { side: 'review' | 'details' | null; assistant: boolean } {
  const shown = front.filter((panel) => open[panel])
  const side = shown.find((panel) => panel !== 'assistant') ?? null
  if (!side || !open.assistant || fits(side)) return { side, assistant: open.assistant }
  const assistant = shown[0] === 'assistant'
  return { side: assistant ? null : side, assistant }
}

// What is left has to show a step and the ones beside it.
const LEAST_CANVAS = 600
const GAP = 12

/** Whether the window has room for the canvas, a panel of this width and the
 *  assistant, which lies over the work in a window under 62rem (index.css). */
export function fitsBeside(window: number, side: number) {
  const assistant = Math.min(400, Math.max(320, window * 0.26))
  return window >= 992 && window - assistant - side - 2 * GAP >= LEAST_CANVAS
}

const onResize = (then: () => void) => {
  window.addEventListener('resize', then)
  return () => window.removeEventListener('resize', then)
}
export const useWindowWidth = () =>
  useSyncExternalStore(onResize, () => window.innerWidth)

export interface Arrangement {
  /** The workflow or view it belongs to. Another one is there at once. */
  place: string
  side: 'review' | 'details' | null
  wide: boolean
  assistant: boolean
  run: 'closed' | 'open' | 'maximized'
  /** What the side panel is about. */
  details: boolean
  step: string | null
  pending: PendingApproval | null
}

const layoutOf = ({ side, wide, assistant, run, pending }: Arrangement) =>
  [side, wide, assistant, run, side === 'review' && pending?.id].join()

/** The arrangement on screen. When a panel opens, closes or gives its place to
 *  another, it follows in one movement, with the panel that leaves still showing
 *  what it was about. `answered` is how long a review stays after its answer,
 *  in ms. */
export function useArrangement(want: Arrangement, answered = 0): Arrangement {
  const [shown, setShown] = useState(want)
  const layout = layoutOf(want)
  const moves = shown.place === want.place && layoutOf(shown) !== layout
  if (!moves && !shallow(shown, want)) setShown(want)
  const after =
    shown.side === 'review' && want.pending?.id !== shown.pending?.id ? answered : 0
  const follow = useEffectEvent(() => setShown(want))
  useLayoutEffect(() => {
    if (!moves) return
    const move = () => void transition(() => follow(), 'panel')
    if (!after) return move()
    const timer = window.setTimeout(move, after)
    return () => window.clearTimeout(timer)
  }, [moves, layout, after])
  return moves ? shown : want
}

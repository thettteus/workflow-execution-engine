// The browser's Back and Forward go through what the person opened, and a
// reload stays on it: the view, the workflow, the page of a run, and what is
// open inside a view. The address never changes.

import { useEffect, useEffectEvent, useRef, useState } from 'react'

import { transition } from './core/transition'
import type { WorkspaceView } from './core/views'
import { useKeptValues } from './kept'
import { leavePage, loadRun, showPage, useSessions } from './sessions'
import { useWorkspace } from './store'

interface Place {
  view: WorkspaceView
  doc: string | null
  page?: string
  detail?: unknown
}

/** Where a view keeps what is open inside it, for useKept. */
export const detailOf = (view: WorkspaceView) => `detail ${view}`

const openDetail = ({ view, detail }: Place) =>
  useKeptValues.setState({ [detailOf(view)]: detail })

/** The view of the workspace on screen, and how to change it. */
export function useWorkspaceView() {
  const [first] = useState(() => {
    const place = window.history.state as Place | null
    if (place?.view) openDetail(place)
    return place?.view ? place : undefined
  })
  const [view, show] = useState<WorkspaceView>(first?.view ?? 'workflow')
  const doc = useWorkspace((s) => s.activeDocumentId)
  const page = useSessions((s) => s.page)
  const detail = useKeptValues((s) => s[detailOf(view)])
  // While it goes to a place, what changes is that place and not a new one.
  const going = useRef(0)

  const go = useEffectEvent(async (place: Place) => {
    going.current++
    // A run may be gone from the server by now.
    const run = place.page && (await loadRun(place.page)) ? place.page : undefined
    await transition(() => {
      const { documents, activeDocumentId, switchDocument } = useWorkspace.getState()
      if (place.doc !== activeDocumentId && documents.some(({ id }) => id === place.doc))
        switchDocument(place.doc!)
      openDetail(place)
      if (run) showPage(run)
      else leavePage()
      show(place.view)
    })
    going.current--
  })

  useEffect(() => {
    if (first?.page) void go(first)
    const onPop = ({ state }: PopStateEvent) => {
      if (state?.view) void go(state as Place)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [first])

  useEffect(() => {
    // Read now: the workflows of the last visit were opened by an earlier effect.
    const place: Place = {
      view,
      doc: useWorkspace.getState().activeDocumentId,
      page: useSessions.getState().page,
      detail,
    }
    const { history } = window
    if (JSON.stringify(history.state) === JSON.stringify(place)) return
    if (!history.state?.view || going.current > 0) history.replaceState(place, '')
    else history.pushState(place, '')
  }, [view, doc, page, detail])

  return [view, show] as const
}

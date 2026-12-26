// What is open for each workflow: the run in its panel, which view of it, and
// the step and place on its canvas. Going to another workflow changes all of it
// together, and a reload brings it back. A run of a workflow that is not on
// screen opens on a page of its own.

import type { Viewport } from '@xyflow/react'
import { create } from 'zustand'

import { transition } from './core/transition'
import { useLive, type RunTab } from './liveStore'
import { useWorkspace, type WorkspaceDocument } from './store'

export type ActivityView = 'timeline' | 'logs' | 'metrics' | 'history'

export interface Session {
  /** The run in the panel. */
  run?: string
  open: boolean
  maximized: boolean
  view: ActivityView
  /** The step whose settings are open. */
  selected?: string | null
  /** Set once the person moves the canvas. */
  viewport?: Viewport
  /** How the canvas framed the steps until then, and for which space and steps. */
  framed?: { view: Viewport; space: string }
}

interface Sessions {
  /** By document. The empty name is the Editor with no workflow open. */
  byDocument: Record<string, Session | undefined>
  /** The run that fills the Editor, instead of the open workflow. */
  page?: string
  /** Every run opened that way, each with its tab. */
  pages: string[]
}

const fresh: Session = { open: false, maximized: false, view: 'timeline' }

export const useSessions = create<Sessions>(() => ({ byDocument: {}, pages: [] }))

const activeDocument = () => useWorkspace.getState().activeDocumentId ?? ''

/** The session of the open workflow. */
export function useSession(): Session {
  const id = useWorkspace((s) => s.activeDocumentId) ?? ''
  return useSessions((s) => s.byDocument[id] ?? fresh)
}

export const sessionOf = (id = activeDocument()) =>
  useSessions.getState().byDocument[id] ?? fresh

export function editSession(change: Partial<Session>, id = activeDocument()) {
  useSessions.setState((s) => ({
    byDocument: {
      ...s.byDocument,
      [id]: { ...(s.byDocument[id] ?? fresh), ...change },
    },
  }))
}

/** Arranges the steps, and frames them again wherever the canvas was. */
export function arrangeSteps() {
  editSession({ viewport: undefined, framed: undefined })
  useWorkspace.getState().relayout()
}

export function isRunOf(
  tab: RunTab,
  doc: Pick<WorkspaceDocument, 'fileName' | 'meta'>,
) {
  return tab.workflowRef
    ? tab.workflowRef === doc.fileName
    : (tab.live.workflow || tab.audit?.workflow.id) === doc.meta.id
}

const tabOf = (id: string) => useLive.getState().tabs.find((t) => t.id === id)

/** The open workflow that has this run in its panel. */
export const workflowOf = (run: string) =>
  Object.entries(useSessions.getState().byDocument).find(
    ([, own]) => own?.run === run,
  )?.[0]

/** Reads a recorded run, and follows it while it is still going. */
async function load(id: string) {
  if (tabOf(id)) return
  await useLive.getState().loadHistorical(id, true)
  const tab = tabOf(id)
  if (tab?.live.state === 'running')
    useLive.getState().watch(id, tab.audit?.workflow.nodes.map((n) => n.id) ?? [])
}

/** Gets a run ready to be shown. Says whether it could. */
export async function loadRun(id: string) {
  try {
    await load(id)
  } catch (e) {
    useLive.setState({ error: e instanceof Error ? e.message : String(e) })
  }
  return tabOf(id) !== undefined
}

/** Stops following a run that no panel and no page shows. It goes on. */
function letGo(run: string | undefined) {
  if (!run) return
  const { byDocument, pages } = useSessions.getState()
  if (pages.includes(run) || Object.values(byDocument).some((s) => s?.run === run))
    return
  useLive.getState().closeTab(run)
}

/** Puts a run in the panel of a workflow. The panel stays as the person left it,
 *  open or not, but the list of runs gives way to the one that was chosen. */
export function placeRun(id: string, documentId = activeDocument()) {
  const { run: before, view } = sessionOf(documentId)
  editSession({ run: id, view: view === 'history' ? 'timeline' : view }, documentId)
  if (before !== id) letGo(before)
}

export function showPage(id: string) {
  useSessions.setState(({ pages }) => ({
    page: id,
    pages: pages.includes(id) ? pages : [...pages, id],
  }))
}

/** Opens a run beside the one on screen: in the panel of the open workflow when
 *  it is one of its runs, else on a page of its own. */
export async function openRun(id: string) {
  const documentId = activeDocument()
  const onPage = useSessions.getState().page !== undefined
  if (!(await loadRun(id))) return
  const doc = useWorkspace.getState().documents.find((d) => d.id === documentId)
  if (!onPage && doc && isRunOf(tabOf(id)!, doc)) placeRun(id, documentId)
  else void transition(() => showPage(id), onPage ? undefined : 'forward')
}

/** A run started again takes the place of the one it repeats. */
export function replaceRun(old: string, id: string) {
  const { byDocument, pages } = useSessions.getState()
  for (const [documentId, own] of Object.entries(byDocument))
    if (own?.run === old) placeRun(id, documentId)
  if (!pages.includes(old)) return
  useSessions.setState((s) => ({
    page: s.page === old ? id : s.page,
    pages: s.pages.map((page) => (page === old ? id : page)),
  }))
  letGo(old)
}

export const leavePage = () => useSessions.setState({ page: undefined })

export function closePage(id: string) {
  useSessions.setState((s) => {
    const pages = s.pages.filter((page) => page !== id)
    return { pages, page: s.page === id ? undefined : s.page }
  })
  letGo(id)
}

/** The run on screen is always the page's, or the open workflow's own. */
function show() {
  const wanted = useSessions.getState().page ?? sessionOf().run ?? null
  if (useLive.getState().activeTabId !== wanted)
    useLive.getState().switchTab(wanted)
}

/** Opens the settings of the step that were open in this workflow. */
function select() {
  const { nodes, selectedNodeId, selectNode } = useWorkspace.getState()
  const { selected } = sessionOf()
  if (selected && !selectedNodeId && nodes.some((n) => n.id === selected))
    selectNode(selected)
}

/** Keeps the sessions of one server, from the open documents it finds. */
export function connectSessions(server: string) {
  const key = `wee.sessions:${server}`
  let stored: Sessions['byDocument'] = {}
  try {
    stored = JSON.parse(localStorage.getItem(key) ?? '{}')
  } catch {
    // The panels start closed.
  }
  const { documents } = useWorkspace.getState()
  const kept = Object.entries(stored).filter(
    ([id]) => id === '' || documents.some((doc) => doc.id === id),
  )
  useSessions.setState({
    byDocument: Object.fromEntries(kept),
    page: undefined,
    pages: [],
  })
  for (const [id, session] of kept)
    if (session?.run)
      // It may be gone from the server.
      void load(session.run).catch(
        () => sessionOf(id).run === session.run && editSession({ run: undefined }, id),
      )
  select()
  show()

  const stops = [
    useSessions.subscribe(({ byDocument }) => {
      show()
      try {
        localStorage.setItem(key, JSON.stringify(byDocument))
      } catch {
        // They last until the page closes.
      }
    }),
    useWorkspace.subscribe((now, before) => {
      const moved = now.activeDocumentId !== before.activeDocumentId
      if (now.documents !== before.documents)
        for (const [id, own] of Object.entries(useSessions.getState().byDocument)) {
          if (id === '' || now.documents.some((doc) => doc.id === id)) continue
          useSessions.setState((s) => ({
            byDocument: Object.fromEntries(
              Object.entries(s.byDocument).filter(([open]) => open !== id),
            ),
          }))
          letGo(own?.run)
        }
      if (moved) {
        leavePage()
        select()
      } else if (now.selectedNodeId !== before.selectedNodeId)
        editSession({ selected: now.selectedNodeId })
    }),
  ]
  return () => stops.forEach((stop) => stop())
}

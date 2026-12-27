import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'

import type { StandingApproval } from './core/audit'
import { asksFirst } from './core/steps'
import { askAgain, fetchLibraryWorkflow, type ToolAccess } from './liveClient'
import { useLive } from './liveStore'
import { useWorkspace } from './store'
import { libraryChanged, useSaveFeedback } from './workspacePersistence'

const useStanding = create<{ workflow?: string; steps: string[] }>(() => ({ steps: [] }))
const none: string[] = []

/** The steps of the open workflow that ask a person before they act (REQ-UI-69):
 *  those that change something and have no approval that answers in later runs. */
export function useAskingSteps(): string[] {
  const id = useWorkspace(
    (s) => s.documents.find((doc) => doc.id === s.activeDocumentId)?.libraryId,
  )
  const allowed = useStanding((s) => (s.workflow === id ? s.steps : none))
  return useWorkspace(
    useShallow((s) =>
      s.nodes
        .filter((n) => asksFirst(n.data.node) && !allowed.includes(n.id))
        .map((n) => n.id),
    ),
  )
}

/** useToolAccess reads what the open workflow's tools may reach, and what its
 *  steps may do without asking. It reads again when the workflow changes and
 *  when the person comes back from editing wee.yaml. Empty while unknown. */
export function useToolAccess(): {
  access?: ToolAccess
  standing: StandingApproval[]
  askAgain: (key: string) => void
} {
  const server = useLive((s) => s.serverUrl)
  const id = useWorkspace(
    (s) => s.documents.find((doc) => doc.id === s.activeDocumentId)?.libraryId,
  )
  const hasTools = useWorkspace((s) => s.nodes.some((n) => n.data.node.tool))
  const changed = useSaveFeedback((s) => s.libraryRevision)
  const key = server && id && hasTools ? `${server}|${id}` : ''
  const [known, setKnown] = useState<{
    key: string
    access?: ToolAccess
    standing?: StandingApproval[]
  }>()
  useEffect(() => {
    if (!key || !id) return
    let live = true
    const read = () =>
      void fetchLibraryWorkflow(server, id).then(
        ({ access, entry }) => {
          if (!live) return
          setKnown({ key, access, standing: entry.standing })
          useStanding.setState({
            workflow: id,
            steps: (entry.standing ?? []).map(({ nodeId }) => nodeId),
          })
        },
        () => {},
      )
    read()
    window.addEventListener('focus', read)
    return () => {
      live = false
      window.removeEventListener('focus', read)
    }
  }, [key, server, id, changed])
  const current = key && known?.key === key ? known : undefined
  return {
    access: current?.access,
    standing: current?.standing ?? [],
    askAgain: (approval) =>
      void askAgain(server, id ?? '', approval).then(libraryChanged, (e: Error) =>
        useLive.setState({ error: e.message }),
      ),
  }
}

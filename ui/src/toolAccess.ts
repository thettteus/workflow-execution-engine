import { useEffect, useState } from 'react'

import type { StandingApproval } from './core/audit'
import { askAgain, fetchLibraryWorkflow, type ToolAccess } from './liveClient'
import { useLive } from './liveStore'
import { useWorkspace } from './store'
import { libraryChanged, useSaveFeedback } from './workspacePersistence'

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
        ({ access, entry }) =>
          live && setKnown({ key, access, standing: entry.standing }),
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

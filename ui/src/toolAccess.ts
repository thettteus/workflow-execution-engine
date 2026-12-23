import { useEffect, useState } from 'react'

import { fetchLibraryWorkflow, type ToolAccess } from './liveClient'
import { useLive } from './liveStore'
import { useWorkspace } from './store'

/** useToolAccess reads what the open workflow's tools may reach, again when the
 *  person comes back from editing wee.yaml. Undefined while unknown. */
export function useToolAccess(): ToolAccess | undefined {
  const server = useLive((s) => s.serverUrl)
  const id = useWorkspace(
    (s) => s.documents.find((doc) => doc.id === s.activeDocumentId)?.libraryId,
  )
  const hasTools = useWorkspace((s) => s.nodes.some((n) => n.data.node.tool))
  const key = server && id && hasTools ? `${server}|${id}` : ''
  const [known, setKnown] = useState<{ key: string; access?: ToolAccess }>()
  useEffect(() => {
    if (!key || !id) return
    let live = true
    const read = () =>
      void fetchLibraryWorkflow(server, id).then(
        ({ access }) => live && setKnown({ key, access }),
        () => {},
      )
    read()
    window.addEventListener('focus', read)
    return () => {
      live = false
      window.removeEventListener('focus', read)
    }
  }, [key, server, id])
  return key && known?.key === key ? known.access : undefined
}

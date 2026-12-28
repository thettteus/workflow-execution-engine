import { conversationOf, pendingTurn, useAssistant } from './assistantStore'
import { useLive } from './liveStore'
import { useWorkspace } from './store'
import { useWatchedRun } from './watchedRun'

/** The draft that waits for the workflow on the canvas. A draft of a new workflow
 *  shows only where there is no workflow yet, and none does over a run at work. */
export function useCanvasDraft() {
  const server = useLive((s) => s.serverUrl)
  const document = useWorkspace((s) => s.documents.find((d) => d.id === s.activeDocumentId))
  const empty = useWorkspace((s) => s.nodes.length === 0)
  const state = useLive((s) => s.live.state)
  const watching = useWatchedRun()
  const libraryId = document?.libraryId
  const turn = useAssistant((s) => pendingTurn(conversationOf(s, server, libraryId)))
  const aside = useAssistant((s) => s.aside)
  if (!turn?.result?.draft || (!libraryId && !empty)) return undefined
  if (watching && (state === 'running' || state === 'paused')) return undefined
  return { turn, libraryId, shown: aside !== turn.id }
}

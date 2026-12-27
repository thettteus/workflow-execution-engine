import { deepEquals } from '@rjsf/utils'
import { useMemo } from 'react'

import { propose } from './assistantStore'
import { limitStop } from './core/budget'
import { errorParts } from './core/live'
import { useLive } from './liveStore'
import { useWorkspace } from './store'
import { useWatchedRun } from './watchedRun'

/** Whether the run on screen can go on from where it stopped, and the limit it
 *  stopped at. The engine keeps a rejection: resuming would be rejected again. */
export function useStoppedRun() {
  const connected = useLive((s) => s.connected)
  const live = useLive((s) => s.live)
  return useMemo(() => {
    const resumable =
      !connected &&
      (live.state === 'failed' || live.state === 'cancelled') &&
      !Object.values(live.nodes).some((n) => n.rejected)
    return { resumable, limit: resumable ? limitStop(live) : undefined }
  }, [connected, live])
}

/** Whether the open workflow has another version of the step than the run on
 *  screen: a run keeps the workflow it started with (ADR 0030). Without a step,
 *  whether that is so for one that failed. */
export function useChangedSinceRun(stepId?: string) {
  const watched = useWatchedRun()
  const ran = useLive((s) => s.audit?.workflow.nodes)
  const steps = useLive((s) => s.live.nodes)
  return useWorkspace(
    (s) =>
      watched &&
      s.nodes.some(({ id, data: { node: now } }) => {
        if (stepId ? id !== stepId : steps[id]?.status !== 'failed') return false
        const before = ran?.find((n) => n.id === id)
        return before && !(before.worker === now.worker && deepEquals(before.tool, now.tool))
      }),
  )
}

// A key, an address or a model that does not answer is set by the person, not
// in the definition AI writes. A tool step says it in the words of its error: the
// step is right when a resume is enough, and wee.yaml has what it may reach.
const notInTheDefinition = ['provider', 'budget', 'cancellation']
const stepIsRight = /resume the run|is not on the workflow|http: request failed/

/** Puts the request to fix a failed step in the assistant's message, for the
 *  person to read and send. Unset when AI cannot change the workflow, or the
 *  problem is not in it. */
export function useFixWithAI(stepId: string) {
  const server = useLive((s) => s.serverUrl)
  const error = useLive((s) => s.live.nodes[stepId]?.error)
  const kind = useLive(
    (s) =>
      (
        s.live.events.findLast((e) => e.type === 'Failure' && e.nodeId === stepId)
          ?.payload?.diagnostic as { kind?: string } | undefined
      )?.kind,
  )
  const watched = useWatchedRun()
  const libraryId = useWorkspace(
    (s) => s.documents.find((d) => d.id === s.activeDocumentId)?.libraryId,
  )
  const exists = useWorkspace((s) => s.nodes.some(({ id }) => id === stepId))
  if (!watched || !libraryId || !exists || !error) return undefined
  if ((kind && notInTheDefinition.includes(kind)) || stepIsRight.test(error)) return undefined
  return () =>
    propose(server, libraryId, {
      step: stepId,
      text: `Fix this step. It failed in the last run:\n${errorParts(error).what}`,
    })
}

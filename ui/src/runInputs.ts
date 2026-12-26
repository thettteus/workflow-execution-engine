import { useMemo } from 'react'

import { useLive } from './liveStore'
import { useWorkspace } from './store'
import { useWatchedRun } from './watchedRun'

/** useInputValues is what each run input holds: in the run on screen, or else
 *  what the next run starts with. */
export function useInputValues(): Record<string, string> {
  const watching = useWatchedRun()
  const ran = useLive((s) => s.audit?.inputs)
  const saved = useWorkspace(
    (s) => s.documents.find((doc) => doc.id === s.activeDocumentId)?.runSetup?.inputs,
  )
  const declared = useWorkspace((s) => s.meta.inputs)
  return useMemo(
    () =>
      (watching && ran) || {
        ...Object.fromEntries((declared ?? []).map((d) => [d.name, d.default ?? ''])),
        ...saved,
      },
    [watching, ran, saved, declared],
  )
}

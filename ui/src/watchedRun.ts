import { create } from 'zustand'

import { useLive } from './liveStore'
import { useWorkspace } from './store'

/** useWatchedRun says whether the run on screen is a run of the open workflow,
 *  so the canvas never shows the state of another workflow's run. */
export function useWatchedRun(): boolean {
  const idle = useLive((s) => s.live.state === 'idle')
  const workflow = useLive((s) => s.live.workflow)
  const ref = useLive(
    (s) => s.tabs.find((tab) => tab.id === s.activeTabId)?.workflowRef,
  )
  const path = useWorkspace((s) => s.fileName)
  const workspaceId = useWorkspace((s) => s.meta.id)
  return !idle && (ref ? ref === path : !workflow || workflow === workspaceId)
}

/** The step the log points at. The canvas outlines its card, and brings it into
 *  view when its group was opened. */
export const usePointedStep = create<{ id: string | null; bring?: boolean }>(
  () => ({ id: null }),
)

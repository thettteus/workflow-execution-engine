import { useEffect, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { conversationOf, edit, useAssistant } from './assistantStore'
import { contentText, type Audit } from './core/audit'
import { workflowLabel } from './core/labels'
import type { LiveState } from './core/live'
import type { Node, Worker } from './core/model'
import { useLive } from './liveStore'
import { useWorkspace } from './store'
import { useWatchedRun } from './watchedRun'
import { unsavedKeyOf, useUnsavedSteps } from './workerModels'

// Enough of one output to see what is wrong with it.
const MOST = 4000

const states: Partial<Record<LiveState['state'], string>> = {
  succeeded: 'Last run: worked',
  cancelled: 'Last run: cancelled',
  paused: 'Run: waiting for review',
  running: 'Run: in progress',
}

const failedNode = (live: LiveState) =>
  Object.values(live.nodes).find((n) => n.status === 'failed')

/** What a run says in words: how each step ended, and what the step being
 *  changed, or the one that failed, returned. */
export function runNote(live: LiveState, audit: Audit | null, step?: string) {
  const steps = audit?.workflow.nodes.map((n) => n.id) ?? Object.keys(live.nodes)
  const of = step ?? failedNode(live)?.id
  const output = of ? contentText(audit?.nodes?.[of]) : undefined
  return [
    `Run ${live.executionId}${live.version ? ` of version ${live.version}` : ''}: ${live.state}.`,
    ...steps.map((id) => {
      const node = live.nodes[id]
      const status =
        !node || (node.status === 'pending' && live.endedAt) ? 'did not run' : node.status
      return `- ${id}: ${status}${node?.error ? `. ${node.error}` : ''}`
    }),
    output &&
      `\n${of} returned${output.length > MOST ? `, first ${MOST} characters` : ''}:\n${output.slice(0, MOST)}`,
  ]
    .filter(Boolean)
    .join('\n')
}

export interface OnScreen {
  nodes: Node[]
  /** The run shown for this workflow. */
  run?: { label: string; note: (step?: string) => string }
  /** AI steps changed and not saved yet. */
  edits: { step: string; worker: Worker }[]
}

/** What else the person is looking at in the open workflow, which a request can
 *  use. */
export function useOnScreen(): OnScreen {
  const nodes = useWorkspace(useShallow((s) => s.nodes.map((n) => n.data.node)))
  // A recording says nothing about the person's own workflow.
  const recorded = useLive((s) => Boolean(s.recorded))
  const ownRun = useWatchedRun() && !recorded
  const live = useLive((s) => s.live)
  const audit = useLive((s) => s.audit)
  const server = useLive((s) => s.serverUrl)
  const fileName = useWorkspace((s) => s.fileName)
  const activeDocumentId = useWorkspace((s) => s.activeDocumentId)
  const unsaved = useUnsavedSteps()

  const edits = useMemo(
    () =>
      nodes.flatMap((node) => {
        const own = unsaved[unsavedKeyOf(server, { fileName, activeDocumentId }, node)]
        return own ? [{ step: node.id, worker: own.draft }] : []
      }),
    [nodes, unsaved, server, fileName, activeDocumentId],
  )
  if (!ownRun) return { nodes, edits }
  const failed = failedNode(live)
  return {
    nodes,
    edits,
    run: {
      label:
        states[live.state] ??
        `Last run: failed${failed ? ` at ${workflowLabel(failed.id)}` : ''}`,
      note: (step) => runNote(live, audit, step),
    },
  }
}

/** A step chosen on the canvas is what the next request changes, while its
 *  message is empty. Leaving the step changes nothing. */
export function useFollowSelection(server: string) {
  useEffect(
    () =>
      useWorkspace.subscribe((now, before) => {
        if (
          now.selectedNodeId === before.selectedNodeId ||
          now.activeDocumentId !== before.activeDocumentId
        )
          return
        const step = now.nodes.find((n) => n.id === now.selectedNodeId)
        const libraryId = now.documents.find((d) => d.id === now.activeDocumentId)
          ?.libraryId
        if (!step || !libraryId) return
        if (!conversationOf(useAssistant.getState(), server, libraryId)?.text.trim())
          edit(server, libraryId, () => ({ step: step.data.node.id }))
      }),
    [server],
  )
}

/** Forgets the unsaved step edits a saved draft carried, unless the person went
 *  on changing them. */
export function dropSavedEdits(carried: Worker[] = []) {
  const kept = Object.entries(useUnsavedSteps.getState()).filter(
    ([, own]) => own && !carried.includes(own.draft),
  )
  useUnsavedSteps.setState(Object.fromEntries(kept), true)
}

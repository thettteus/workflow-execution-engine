import { useState } from 'react'

import { assistantActivity, useAssistant } from '../assistantStore'
import { workflowLabel } from '../core/labels'
import { signal } from '../core/status'
import { useLive } from '../liveStore'
import { leavePage, sessionOf, useSessions } from '../sessions'
import { useWorkspace } from '../store'
import { persistDocument, queueDocumentEdit, renameDocument } from '../workspacePersistence'
import { ConfirmDialog } from './ConfirmDialog'
import { Icon } from './Icon'
import { RunMark } from './RunMark'
import { TabItem } from './TabItem'

export function WorkspaceTabs() {
  const documents = useWorkspace((s) => s.documents)
  const activeDocumentId = useWorkspace((s) => s.activeDocumentId)
  const switchDocument = useWorkspace((s) => s.switchDocument)
  const closeDocument = useWorkspace((s) => s.closeDocument)
  const server = useLive((s) => s.serverUrl)
  const newDocument = useWorkspace((s) => s.newDocument)
  const runShown = useSessions((s) => s.page !== undefined)
  const [asking, setAsking] = useState<{
    id: string
    dirty: boolean
    running: boolean
  } | null>(null)

  async function requestClose(id: string) {
    const doc = documents.find((d) => d.id === id)
    if (!doc) return
    if (doc.libraryId) {
      try {
        await queueDocumentEdit(server, id, () => persistDocument(server, id))
      } catch {
        // The unsaved document can still be kept open or explicitly discarded.
      }
    }
    if (useLive.getState().serverUrl !== server) return
    const { documents: now } = useWorkspace.getState()
    const dirty = now.some((item) => item.id === id && item.dirty)
    const { run } = sessionOf(id)
    const state = useLive.getState().tabs.find((t) => t.id === run)?.live.state
    const running = state === 'running' || state === 'paused'
    if (dirty || running) setAsking({ id, dirty, running })
    else closeDocument(id)
  }

  return (
    <>
      {asking && (
        <ConfirmDialog
          title="Close this workflow?"
          action={asking.dirty ? 'Discard and close' : 'Close workflow'}
          onConfirm={() => closeDocument(asking.id)}
          onClose={() => setAsking(null)}
          lossless={!asking.dirty}
        >
          {[
            asking.dirty && 'Your unsaved edits will be lost.',
            asking.running && 'Its run goes on. The Orchestrator still shows it.',
          ]
            .filter(Boolean)
            .join(' ')}
        </ConfirmDialog>
      )}
      {documents.map((doc) => {
        const active = !runShown && doc.id === activeDocumentId
        return (
          <TabItem
            key={doc.id}
            active={active}
            onSelect={() => {
              leavePage()
              switchDocument(doc.id)
            }}
            selectTitle={doc.fileName ?? doc.label}
            leading={
              doc.dirty ? (
                <span
                  className="editor-dirty-dot"
                  aria-label="Unsaved changes"
                />
              ) : (
                <svg
                  className="editor-tab-icon"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  aria-hidden="true"
                >
                  <path d="M4 1.75h5l3 3v9.5H4zM9 1.75v3h3M6 8h4m-4 2.5h4" />
                </svg>
              )
            }
            label={
              doc.customLabel && doc.customLabel !== doc.meta.id
                ? doc.customLabel
                : workflowLabel(doc.label)
            }
            status={<TabStatus documentId={doc.id} libraryId={doc.libraryId} />}
            onClose={() => void requestClose(doc.id)}
            closeTitle="Close document"
            closeAriaLabel={`Close ${doc.label}`}
            onRename={(label) => void renameDocument(server, doc.id, label)}
          />
        )
      })}
      <button
        type="button"
        className="editor-tab-icon-button"
        onClick={newDocument}
        title="New workflow"
        aria-label="New workflow"
      >
        <svg
          className="editor-tab-icon"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          aria-hidden="true"
        >
          <path d="M3 8h10M8 3v10" />
        </svg>
      </button>
    </>
  )
}

/** How the run of a workflow stands and what AI does to it, seen from any
 *  other place. */
function TabStatus({
  documentId,
  libraryId,
}: {
  documentId: string
  libraryId?: string
}) {
  const run = useSessions((s) => s.byDocument[documentId]?.run)
  const state = useLive((s) => s.tabs.find((t) => t.id === run)?.live.state)
  const server = useLive((s) => s.serverUrl)
  const ai = useAssistant((s) => assistantActivity(s, server, libraryId))
  const says = state && state !== 'idle' && `Run: ${signal(state).label}`
  const assistant = ai && (ai === 'writing' ? 'AI is writing' : 'AI draft not saved')
  return (
    <>
      {says && (
        <span className="editor-tab-status" title={says}>
          <RunMark state={state} />
          <span className="sr-only">. {says}</span>
        </span>
      )}
      {assistant && (
        <span className="editor-tab-status" data-ai={ai} title={assistant}>
          <Icon name="ai" />
          <span className="sr-only">. {assistant}</span>
        </span>
      )}
    </>
  )
}

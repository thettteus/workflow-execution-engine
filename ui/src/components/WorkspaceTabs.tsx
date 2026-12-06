import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { workflowLabel } from '../core/labels'
import { TabItem } from './TabItem'

export function WorkspaceTabs({ onOpenRun }: { onOpenRun: () => void }) {
  const documents = useWorkspace((s) => s.documents)
  const activeDocumentId = useWorkspace((s) => s.activeDocumentId)
  const switchDocument = useWorkspace((s) => s.switchDocument)
  const closeDocument = useWorkspace((s) => s.closeDocument)
  const renameDocument = useWorkspace((s) => s.renameDocument)
  const newDocument = useWorkspace((s) => s.newDocument)
  const hasRuns = useLive((s) => s.tabs.length > 0)

  function requestClose(id: string) {
    const doc = documents.find((d) => d.id === id)
    if (!doc) return
    if (
      doc.dirty &&
      !window.confirm('Close this workflow? Unsaved edits will be discarded.')
    ) {
      return
    }
    closeDocument(id)
    if (documents.length === 1 && hasRuns) onOpenRun()
  }

  return (
    <>
      {documents.map((doc) => {
        const active = doc.id === activeDocumentId
        return (
          <TabItem
            key={doc.id}
            active={active}
            onSelect={() => switchDocument(doc.id)}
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
            onClose={() => requestClose(doc.id)}
            closeTitle="Close document"
            closeAriaLabel={`Close ${doc.label}`}
            onRename={(label) => renameDocument(doc.id, label)}
          />
        )
      })}
      <button
        type="button"
        className="editor-tab-icon-button"
        onClick={newDocument}
        title="New workflow document"
        aria-label="New workflow document"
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

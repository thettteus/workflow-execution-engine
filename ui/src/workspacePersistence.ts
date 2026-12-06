import { fromGraph } from './core/graph'
import { saveLibraryWorkflow } from './liveClient'
import { useWorkspace, type WorkspaceDocument } from './store'

const pending = new Map<string, Promise<void>>()

function definition(doc: WorkspaceDocument) {
  return fromGraph({ nodes: doc.nodes, edges: doc.edges }, doc.meta)
}

/** Serialize writes per document; a run waits for the same queue. */
export function queueDocumentEdit(id: string, edit: () => Promise<void>) {
  const previous = pending.get(id)
  const next = (previous?.catch(() => {}) ?? Promise.resolve()).then(edit)
  pending.set(id, next)
  void next.then(
    () => {
      if (pending.get(id) === next) pending.delete(id)
    },
    () => {},
  )
  return next
}

export function waitForDocumentEdits(id: string) {
  return pending.get(id) ?? Promise.resolve()
}

export async function persistDocument(serverUrl: string, id: string) {
  const doc = useWorkspace.getState().documents.find((item) => item.id === id)
  if (!doc?.libraryId || !doc.dirty) return
  const workflow = definition(doc)
  await saveLibraryWorkflow(serverUrl, doc.libraryId, workflow)
  useWorkspace.setState((state) => ({
    documents: state.documents.map((item) =>
      item.id === id &&
      JSON.stringify(definition(item)) === JSON.stringify(workflow)
        ? { ...item, dirty: false }
        : item,
    ),
  }))
}

/** A late save updates the document it came from, even after switching tabs. */
export function pinStepVersion(
  id: string,
  stepId: string,
  previous: string,
  next: string,
) {
  useWorkspace.setState((state) => {
    const doc = state.documents.find((item) => item.id === id)
    if (
      !doc?.nodes.some(
        (node) => node.id === stepId && node.data.node.worker === previous,
      )
    )
      return state
    const nodes = doc.nodes.map((node) =>
      node.id === stepId
        ? {
            ...node,
            data: { ...node.data, node: { ...node.data.node, worker: next } },
          }
        : node,
    )
    return {
      ...(state.activeDocumentId === id ? { nodes } : {}),
      documents: state.documents.map((item) =>
        item.id === id ? { ...item, nodes, dirty: true } : item,
      ),
    }
  })
}

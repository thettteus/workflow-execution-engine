import { create } from 'zustand'
import type { LibraryEntry, LibraryRunSetup, Template } from './core/audit'
import { fromGraph, metaOf, toGraph } from './core/graph'
import type { ModelConfig, Node, Worker, Workflow } from './core/model'
import {
  createLibraryWorkflow,
  fetchLibrary,
  fetchLibraryWorkflow,
  fetchRecording,
  fetchWorkerVersions,
  deleteLibraryWorkflow,
  importTemplate,
  renameLibraryWorkflow,
  restoreLibraryVersion,
  saveLibraryRunSetup,
  saveLibraryWorkflow,
  saveWorker,
} from './liveClient'
import { useLive } from './liveStore'
import { editSession, placeRun } from './sessions'
import { useWorkspace, type WorkspaceDocument } from './store'
import { dirOf, rememberWorker } from './workerModels'

const pending = new Map<string, Promise<void>>()
const failedSteps = new Map<string, Set<string>>()
export const useSaveFeedback = create<{
  errors: Record<string, string | undefined>
  libraryRevision: number
  storageError: boolean
}>(() => ({ errors: {}, libraryRevision: 0, storageError: false }))

export function libraryChanged() {
  useSaveFeedback.setState((s) => ({ libraryRevision: s.libraryRevision + 1 }))
}

function documentKey(server: string, id: string) {
  return JSON.stringify([server, id])
}

function saveError(id: string, error?: string) {
  useSaveFeedback.setState((s) => ({ errors: { ...s.errors, [id]: error } }))
}

function definition(doc: WorkspaceDocument) {
  return fromGraph({ nodes: doc.nodes, edges: doc.edges }, doc.meta)
}

/** Save the first step through the library so it can run without a file export. */
export async function createFirstStepWorkflow(server: string, name: string, node: Node) {
  if (!server) throw new Error('Set the workspace server address in Settings first.')
  const workspace = useWorkspace.getState()
  const workflow = {
    ...workspace.workflow(),
    id: node.id,
    nodes: [node],
    edges: [],
  }
  const entry = await createLibraryWorkflow(server, name, workflow)
  if (useLive.getState().serverUrl !== server) return
  useWorkspace.getState().importText(JSON.stringify(workflow), 'json', entry.path, entry)
  libraryChanged()
}

/** Serialize writes per document; a run waits for the same queue. */
export function queueDocumentEdit(
  server: string,
  id: string,
  edit: () => Promise<void>,
) {
  const key = documentKey(server, id)
  const previous = pending.get(key)
  const next = (previous?.catch(() => {}) ?? Promise.resolve()).then(edit)
  pending.set(key, next)
  function clear() {
    if (pending.get(key) === next) pending.delete(key)
  }
  void next.then(clear, clear)
  return next
}

export function persistStepVersion(
  server: string,
  id: string,
  stepId: string,
  previous: string,
  write: () => Promise<Worker>,
) {
  return queueDocumentEdit(server, id, async () => {
    if (useLive.getState().serverUrl !== server) return
    const key = documentKey(server, id)
    let saved: Worker
    try {
      saved = await write()
    } catch (error) {
      const failed = failedSteps.get(key) ?? new Set<string>()
      failed.add(stepId)
      failedSteps.set(key, failed)
      throw error
    }
    const failed = failedSteps.get(key)
    failed?.delete(stepId)
    if (failed?.size === 0) failedSteps.delete(key)
    if (useLive.getState().serverUrl !== server) return
    pinStepVersion(id, stepId, previous, `${saved.id}@${saved.version}`)
    await persistDocument(server, id)
  })
}

/** persistStepModel saves a step's Worker with another model as a new version
 *  and pins the step to it, the path the step settings take for a model edit. */
export function persistStepModel(
  server: string,
  documentId: string,
  stepId: string,
  ref: string,
  model: Pick<ModelConfig, 'provider' | 'model'>,
) {
  const doc = useWorkspace.getState().documents.find((d) => d.id === documentId)
  const dir = dirOf(doc?.fileName ?? null)
  return persistStepVersion(server, documentId, stepId, ref, async () => {
    const [id, version] = ref.split('@')
    const current = (await fetchWorkerVersions(server, id, dir)).find(
      (w) => w.version === version,
    )
    if (!current) throw new Error(`${ref} is not saved yet; open step settings to save it`)
    const saved = await saveWorker(server, { ...current, model: { ...current.model, ...model } }, dir)
    rememberWorker(server, dir, saved)
    return saved
  })
}

export function checkStepSaves(server: string, doc: WorkspaceDocument) {
  const failed = failedSteps.get(documentKey(server, doc.id))
  const step = doc.nodes.find((node) => failed?.has(node.id))
  if (step)
    throw new Error(
      `Changes to ${step.id} could not be saved. Open that step in the editor and retry before running.`,
    )
}

export async function persistDocument(serverUrl: string, id: string) {
  if (useLive.getState().serverUrl !== serverUrl) return
  const doc = useWorkspace.getState().documents.find((item) => item.id === id)
  if (!doc?.libraryId || !doc.dirty) return
  const workflow = definition(doc)
  try {
    const entry = await saveLibraryWorkflow(
      serverUrl,
      doc.libraryId,
      workflow,
      doc.libraryHash,
    )
    if (useLive.getState().serverUrl !== serverUrl) return
    useWorkspace.setState((state) => ({
      documents: state.documents.map((item) =>
        item.id === id && item.libraryId === entry.id
          ? {
              ...item,
              libraryHash: entry.hash,
              dirty:
                JSON.stringify(definition(item)) !== JSON.stringify(workflow),
            }
          : item,
      ),
    }))
    saveError(id)
    libraryChanged()
  } catch (error) {
    if (useLive.getState().serverUrl === serverUrl)
      saveError(id, error instanceof Error ? error.message : String(error))
    throw error
  }
}

export async function renameDocument(
  server: string,
  id: string,
  label: string,
) {
  const name = label.trim()
  if (!name) return
  await queueDocumentEdit(server, id, async () => {
    if (useLive.getState().serverUrl !== server) return
    const workspace = useWorkspace.getState()
    const doc = workspace.documents.find((item) => item.id === id)
    if (!doc || name === doc.label) return
    try {
      if (doc.libraryId)
        await renameLibraryWorkflow(server, doc.libraryId, name)
      if (useLive.getState().serverUrl !== server) return
      workspace.renameDocument(id, name)
      if (doc.libraryId) libraryChanged()
    } catch (error) {
      if (useLive.getState().serverUrl === server)
        useWorkspace.setState({
          error: error instanceof Error ? error.message : String(error),
        })
    }
  })
}

/** Deletes a saved workflow and closes its tab, which could no longer save. */
export async function deleteLibraryDocument(server: string, libraryId: string) {
  const open = useWorkspace
    .getState()
    .documents.find((doc) => doc.libraryId === libraryId)
  const remove = async () => {
    await deleteLibraryWorkflow(server, libraryId)
    if (useLive.getState().serverUrl !== server) return
    if (open) useWorkspace.getState().closeDocument(open.id)
    libraryChanged()
  }
  // After a save already on its way, so the two never cross.
  await (open ? queueDocumentEdit(server, open.id, remove) : remove())
}

export function persistRunSetup(
  server: string,
  id: string,
  libraryId: string,
  setup: LibraryRunSetup,
) {
  return queueDocumentEdit(server, id, async () => {
    if (useLive.getState().serverUrl !== server)
      throw new Error('The workspace server changed. Reopen run setup.')
    if (setup.inputs) await persistDocument(server, id)
    const entry = await saveLibraryRunSetup(server, libraryId, setup)
    if (useLive.getState().serverUrl !== server) return
    useWorkspace.setState((state) => ({
      documents: state.documents.map((doc) =>
        doc.id === id && doc.libraryId === libraryId
          ? { ...doc, runSetup: entry.runSetup }
          : doc,
      ),
    }))
    libraryChanged()
  })
}

function refreshOpenDocument(
  original: WorkspaceDocument,
  entry: LibraryEntry,
  workflow: Workflow,
) {
  const id = original.id
  useWorkspace.setState((state) => {
    const doc = state.documents.find(
      (item) => item.id === id && item.libraryId === entry.id,
    )
    if (!doc) return state
    const refresh = !doc.dirty && doc.libraryHash === original.libraryHash
    const graph =
      refresh && doc.libraryHash !== entry.hash
        ? toGraph(
            workflow,
            Object.fromEntries(
              doc.nodes.map((node) => [node.id, node.position]),
            ),
          )
        : { nodes: doc.nodes, edges: doc.edges }
    const updated = {
      ...doc,
      ...graph,
      ...(doc.label === original.label
        ? { label: entry.name, customLabel: entry.name }
        : {}),
      ...(doc.runSetup === original.runSetup
        ? { runSetup: entry.runSetup }
        : {}),
      ...(refresh
        ? {
            libraryHash: entry.hash,
            meta: metaOf(workflow),
            fileName: entry.path,
          }
        : {}),
    }
    return {
      ...(state.activeDocumentId === id
        ? { ...graph, meta: updated.meta, fileName: updated.fileName }
        : {}),
      documents: state.documents.map((item) =>
        item.id === id ? updated : item,
      ),
    }
  })
}

export async function openLibraryDocument(server: string, libraryId: string) {
  const previous = useWorkspace
    .getState()
    .documents.find((doc) => doc.libraryId === libraryId)
  const { entry, workflow } = await fetchLibraryWorkflow(server, libraryId)
  if (useLive.getState().serverUrl !== server)
    throw new Error('The workspace server changed. Open the workflow again.')
  const workspace = useWorkspace.getState()
  const opened = workspace.documents.find((doc) => doc.libraryId === libraryId)
  if (opened) {
    if (previous?.id === opened.id)
      refreshOpenDocument(previous, entry, workflow)
    if (workspace.activeDocumentId !== opened.id)
      workspace.switchDocument(opened.id)
  } else {
    workspace.importText(JSON.stringify(workflow), 'json', entry.path, entry)
  }
  const id = useWorkspace.getState().activeDocumentId
  if (!id) throw new Error('Could not open the saved workflow.')
  return id
}

/** Opens a copy of a template in the library, and returns its document. */
export async function openTemplate(server: string, name: string) {
  const { workflowPath, workflow, libraryId, entry } = await importTemplate(server, name)
  useWorkspace
    .getState()
    .importText(
      JSON.stringify(workflow),
      'json',
      workflowPath,
      libraryId ? (entry ?? { id: libraryId, name }) : undefined,
    )
  if (libraryId) libraryChanged()
}

/** Opens a template and plays its recorded run in the panel (REQ-UI-27). A copy
 *  nobody changed is used again. */
export async function watchRecording(server: string, template: Template) {
  const recording = await fetchRecording(server, template.name)
  const copy = (await fetchLibrary(server)).find(
    ({ workflowId, version }) =>
      workflowId === template.workflowId && version === template.version,
  )
  if (copy) await openLibraryDocument(server, copy.id)
  else await openTemplate(server, template.name)
  const { fileName } = useWorkspace.getState()
  placeRun(useLive.getState().play(recording, fileName ?? ''))
  editSession({ open: true })
}

/** Makes an earlier version the current one. What is on screen and not saved yet
 *  is saved first, so it stays in the history too. */
export async function restoreVersion(
  server: string,
  libraryId: string,
  hash: string,
  expectedHash: string,
) {
  const open = useWorkspace
    .getState()
    .documents.find((doc) => doc.libraryId === libraryId)
  if (open)
    await queueDocumentEdit(server, open.id, () => persistDocument(server, open.id))
  await restoreLibraryVersion(server, libraryId, hash, expectedHash)
  libraryChanged()
  await openLibraryDocument(server, libraryId)
}

/** Browser-local editor recovery, scoped to the selected server. */
export function connectWorkspacePersistence(server: string, replace: boolean) {
  const key = `wee.editor:${server}`
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  let disposed = false
  let session:
    | { documents: WorkspaceDocument[]; activeDocumentId: string | null }
    | undefined
  try {
    const raw = localStorage.getItem(key)
    if (raw) {
      const stored = JSON.parse(raw) as typeof session
      if (Array.isArray(stored?.documents)) session = stored
    }
  } catch {
    useSaveFeedback.setState({ storageError: true })
  }
  if (session || replace) {
    const state = useWorkspace.getState()
    for (const doc of state.documents) state.closeDocument(doc.id)
    useWorkspace.setState({
      documents: session?.documents ?? [],
      activeDocumentId: null,
      history: [],
    })
    if (session?.activeDocumentId)
      state.switchDocument(session.activeDocumentId)
  }
  useSaveFeedback.setState({ errors: {} })

  function schedule(doc: WorkspaceDocument) {
    const existing = timers.get(doc.id)
    if (existing !== undefined) clearTimeout(existing)
    timers.set(
      doc.id,
      setTimeout(() => {
        timers.delete(doc.id)
        void queueDocumentEdit(server, doc.id, () =>
          persistDocument(server, doc.id),
        ).catch(() => {})
      }, 550),
    )
  }

  for (const doc of useWorkspace.getState().documents) {
    const { libraryId } = doc
    if (!libraryId) continue
    if (doc.dirty) schedule(doc)
    // Reload server metadata and clean definitions while preserving any edits
    // made since the request began.
    void fetchLibraryWorkflow(server, libraryId).then(
      ({ entry, workflow }) => {
        if (!disposed && useLive.getState().serverUrl === server)
          refreshOpenDocument(doc, entry, workflow)
      },
      () => {},
    )
  }

  const stop = useWorkspace.subscribe((state, previous) => {
    if (
      state.documents === previous.documents &&
      state.activeDocumentId === previous.activeDocumentId
    )
      return
    try {
      localStorage.setItem(
        key,
        JSON.stringify({
          activeDocumentId: state.activeDocumentId,
          documents: state.documents.map((doc) => ({
            ...doc,
            runSetup: undefined,
          })),
        }),
      )
      if (useSaveFeedback.getState().storageError)
        useSaveFeedback.setState({ storageError: false })
    } catch {
      useSaveFeedback.setState({ storageError: true })
    }
    for (const doc of state.documents) {
      if (!doc.libraryId || !doc.dirty) continue
      const before = previous.documents.find((item) => item.id === doc.id)
      if (
        !before?.dirty ||
        before.nodes !== doc.nodes ||
        before.edges !== doc.edges ||
        before.meta !== doc.meta
      )
        schedule(doc)
    }
    for (const [id, timer] of timers) {
      if (state.documents.some((doc) => doc.id === id && doc.dirty)) continue
      clearTimeout(timer)
      timers.delete(id)
    }
    for (const doc of previous.documents) {
      if (!state.documents.some((item) => item.id === doc.id))
        failedSteps.delete(documentKey(server, doc.id))
    }
  })
  return () => {
    disposed = true
    stop()
    for (const timer of timers.values()) clearTimeout(timer)
  }
}

/** A late save updates the document it came from, even after switching tabs. */
function pinStepVersion(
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

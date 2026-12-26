// The single source of UI state: the canvas graph, the workflow-level metadata
// the graph doesn't carry, and the current selection. Import parses a definition
// into the graph; export rebuilds the canonical definition from it. The store
// never holds a "second" workflow representation — the graph plus meta *is* the
// workflow (PRIN-02).

import {
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type EdgeChange,
  type NodeChange,
} from '@xyflow/react'
import { useCallback } from 'react'
import { create } from 'zustand'
import type { LibraryEntry, LibraryRunSetup } from './core/audit'

import {
  type CanvasEdge,
  type CanvasGraph,
  type CanvasNode,
  fromGraph,
  metaOf,
  toGraph,
  type WorkflowMeta,
} from './core/graph'
import { documentName } from './core/labels'
import { renameReferences } from './core/steps'
import { raise } from './panels'
import {
  arrangeGraph,
  COMPACT_HEIGHT,
  PREVIEW_HEIGHT,
  STEP_WIDTH,
} from './core/layout'
import type { Node as WFNode, ToolCall, Workflow } from './core/model'
import {
  type Format,
  formatForPath,
  parseWorkflow,
  serializeWorkflow,
} from './core/serialize'

const emptyMeta: WorkflowMeta = {
  id: 'untitled',
  version: '0.1.0',
  budget: {
    maxCostUsd: 0,
    maxTokens: 0,
    maxDurationMs: 0,
    maxRetriesPerNode: 0,
  },
}

export interface WorkspaceDocument {
  id: string
  label: string
  customLabel?: string
  libraryId?: string
  libraryHash?: string
  runSetup?: LibraryRunSetup
  meta: WorkflowMeta
  nodes: CanvasNode[]
  edges: CanvasEdge[]
  fileName: string | null
  dirty: boolean
}

/** One workflow as it was before an edit. */
interface WorkspaceSnapshot {
  documentId: string
  meta: WorkflowMeta
  nodes: CanvasNode[]
  edges: CanvasEdge[]
  selectedNodeId: string | null
}

export interface WorkspaceState {
  meta: WorkflowMeta
  nodes: CanvasNode[]
  edges: CanvasEdge[]
  selectedNodeId: string | null
  fileName: string | null
  error: string | null
  documents: WorkspaceDocument[]
  activeDocumentId: string | null
  /** The edits of every open workflow. Undo takes the last of the active one. */
  history: WorkspaceSnapshot[]
  arrangement: number

  importText: (text: string, format: Format, fileName?: string, library?: Pick<LibraryEntry, 'id' | 'name'> & Partial<Pick<LibraryEntry, 'hash' | 'runSetup'>>) => void
  importFromPath: (text: string, path: string) => void
  exportText: (format: Format) => string
  workflow: () => Workflow

  onNodesChange: (changes: NodeChange<CanvasNode>[]) => void
  onEdgesChange: (changes: EdgeChange<CanvasEdge>[]) => void
  onConnect: (conn: Connection) => void

  addNode: (node: WFNode, position?: { x: number; y: number }) => void
  updateNodeBody: (id: string, node: WFNode) => void
  selectNode: (id: string | null) => void
  setMeta: (meta: WorkflowMeta) => void
  newDocument: () => void
  switchDocument: (id: string) => void
  renameDocument: (id: string, label: string) => void
  closeDocument: (id: string) => void
  markSaved: () => void
  relayout: () => void
  undo: () => void
  /** addStep adds an AI step, or a tool step for the given call, and selects
   *  it. It follows `after`, else the selected step, else the last one; with
   *  `before` too it goes into that connection. */
  addStep: (
    step: { name: string; tool?: ToolCall },
    place?: { after?: string; before?: string },
  ) => void
  /** removeNodes deletes steps with their connections as one undoable edit. */
  removeNodes: (ids: string[]) => void
  /** The steps the last delete removed, with the history entry that restores
   *  them: an undo offer stays valid only while that entry is the latest. */
  removedSteps: { ids: string[]; snapshot: WorkspaceSnapshot } | null
}

function graphOf(state: WorkspaceState): CanvasGraph {
  return { nodes: state.nodes, edges: state.edges }
}

function documentFromState(
  state: WorkspaceState,
  id: string,
  dirty: boolean,
): WorkspaceDocument {
  const previous = state.documents.find((doc) => doc.id === id)
  const customLabel = previous?.customLabel
  return {
    ...previous,
    id,
    label: customLabel ?? state.meta.id,
    customLabel,
    meta: state.meta,
    nodes: state.nodes,
    edges: state.edges,
    fileName: state.fileName,
    dirty,
  }
}

function applyCurrentDocument(state: WorkspaceState, dirty = true) {
  const id = state.activeDocumentId ?? uniqueDocumentId(state.documents)
  const current = documentFromState(state, id, dirty)
  return {
    activeDocumentId: id,
    documents: state.documents.some((doc) => doc.id === id)
      ? state.documents.map((doc) => (doc.id === id ? current : doc))
      : [...state.documents, current],
  }
}

function createDocument(id: string): WorkspaceDocument {
  return {
    id,
    label: id,
    meta: { ...emptyMeta, id },
    nodes: [],
    edges: [],
    fileName: null,
    dirty: false,
  }
}

function pushHistory(state: WorkspaceState): WorkspaceSnapshot[] {
  const { meta, nodes, edges, selectedNodeId } = state
  // The first edit of all makes the document it belongs to.
  const documentId = state.activeDocumentId ?? uniqueDocumentId(state.documents)
  return [
    ...state.history,
    { documentId, meta, nodes, edges, selectedNodeId },
  ].slice(-100)
}

const withoutDocument = (history: WorkspaceSnapshot[], id: string) =>
  history.filter((entry) => entry.documentId !== id)

/** stepToFollow is the step a new one connects after when none is selected:
 *  the last step nothing follows yet. */
export function stepToFollow(nodes: CanvasNode[], edges: CanvasEdge[]) {
  return [...nodes].reverse().find((n) => !edges.some((e) => e.source === n.id))
    ?.id
}

// positionAfter places a step right of its source, or in the next free grid
// slot when that spot is taken.
function positionAfter(source: CanvasNode, nodes: CanvasNode[]) {
  const { x, y } = source.position
  const spot = { x: x + STEP_WIDTH + 80, y }
  const taken = nodes.some(
    (n) =>
      Math.abs(n.position.x - spot.x) < STEP_WIDTH + 28 &&
      Math.abs(n.position.y - spot.y) < COMPACT_HEIGHT,
  )
  return taken ? nextNodePosition(nodes) : spot
}

function nextNodePosition(nodes: CanvasNode[]) {
  const columns = 3
  const gap = 28
  const column = STEP_WIDTH + gap
  const row = PREVIEW_HEIGHT + gap
  const below = Math.max(
    0,
    ...nodes.map((node) => node.position.y + PREVIEW_HEIGHT),
  )
  for (let index = 0; index < nodes.length * 2 + columns; index++) {
    const x = 80 + (index % columns) * column
    const y = 80 + Math.floor(index / columns) * row
    const occupied = nodes.some((node) => {
      const height = node.data.compact ? COMPACT_HEIGHT : PREVIEW_HEIGHT
      return (
        x < node.position.x + column &&
        x + column > node.position.x &&
        y < node.position.y + height + gap &&
        y + row > node.position.y
      )
    })
    if (!occupied) return { x, y }
  }
  return { x: 80, y: below + gap }
}

export const useWorkspace = create<WorkspaceState>((set, get) => ({
  meta: emptyMeta,
  nodes: [],
  edges: [],
  selectedNodeId: null,
  fileName: null,
  error: null,
  documents: [],
  activeDocumentId: null,
  history: [],
  removedSteps: null,
  arrangement: 0,

  importText: (text, format, fileName, library) => {
    try {
      const wf = parseWorkflow(text, format)
      const graph = toGraph(wf)
      set((state) => {
        const next = {
          ...state,
          activeDocumentId:
            state.fileName || state.nodes.length > 0
              ? uniqueDocumentId(state.documents)
              : state.activeDocumentId,
          meta: metaOf(wf),
          nodes: graph.nodes,
          edges: graph.edges,
          selectedNodeId: null,
          fileName: fileName ?? null,
          error: null,
        }
        const docs = applyCurrentDocument(next, false)
        return {
          ...next,
          ...docs,
          documents: library
            ? docs.documents.map((doc) => doc.id === docs.activeDocumentId
                ? { ...doc, libraryId: library.id, libraryHash: library.hash, runSetup: library.runSetup, label: library.name, customLabel: library.name }
                : doc)
            : docs.documents,
        }
      })
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) })
    }
  },

  importFromPath: (text, path) =>
    get().importText(text, formatForPath(path), path),

  exportText: (format) => serializeWorkflow(get().workflow(), format),

  workflow: () => fromGraph(graphOf(get()), get().meta),

  onNodesChange: (changes) =>
    set((state) => {
      const next = { ...state, nodes: applyNodeChanges(changes, state.nodes) }
      const authored = changes.some((change) =>
        ['add', 'replace', 'remove'].includes(change.type),
      )
      // A whole drag is one edit: only its first move finds the step at rest.
      const moved = changes.some(
        (change) =>
          change.type === 'position' &&
          change.position &&
          !state.nodes.find(({ id }) => id === change.id)?.dragging,
      )
      const dirty =
        state.documents.find(({ id }) => id === state.activeDocumentId)
          ?.dirty ?? false
      return {
        nodes: next.nodes,
        history: authored || moved ? pushHistory(state) : state.history,
        ...applyCurrentDocument(next, authored || dirty),
      }
    }),
  onEdgesChange: (changes) =>
    set((state) => {
      const next = { ...state, edges: applyEdgeChanges(changes, state.edges) }
      return {
        edges: next.edges,
        history: pushHistory(state),
        ...applyCurrentDocument(next),
      }
    }),
  onConnect: (conn) =>
    set((state) => {
      const next = { ...state, edges: addEdge(conn, state.edges) }
      return {
        edges: next.edges,
        history: pushHistory(state),
        ...applyCurrentDocument(next),
      }
    }),

  addNode: (node, position) => {
    const canvasNode: CanvasNode = {
      id: node.id,
      position: position ?? nextNodePosition(get().nodes),
      data: { node },
    }
    set((state) => {
      const next = {
        ...state,
        nodes: [...state.nodes, canvasNode],
        selectedNodeId: node.id,
      }
      return {
        nodes: next.nodes,
        selectedNodeId: node.id,
        history: pushHistory(state),
        ...applyCurrentDocument(next),
      }
    })
  },

  updateNodeBody: (id, node) =>
    set((state) => {
      const next = {
        ...state,
        nodes: state.nodes.map((n) => {
          if (n.id === id)
            return { ...n, id: node.id, data: { ...n.data, node } }
          if (node.id === id) return n
          const body = renameReferences(n.data.node, id, node.id)
          return { ...n, data: { ...n.data, node: body } }
        }),
        edges: state.edges.map((edge) => ({
          ...edge,
          source: edge.source === id ? node.id : edge.source,
          target: edge.target === id ? node.id : edge.target,
        })),
        selectedNodeId:
          state.selectedNodeId === id ? node.id : state.selectedNodeId,
      }
      return {
        nodes: next.nodes,
        edges: next.edges,
        selectedNodeId: next.selectedNodeId,
        history: pushHistory(state),
        ...applyCurrentDocument(next),
      }
    }),

  selectNode: (id) => {
    set({ selectedNodeId: id })
    if (id) raise('details')
  },
  setMeta: (meta) =>
    set((state) => {
      const next = { ...state, meta }
      return {
        meta,
        history: pushHistory(state),
        ...applyCurrentDocument(next),
      }
    }),
  newDocument: () =>
    set((state) => {
      const id = uniqueDocumentId(state.documents)
      const doc = createDocument(id)
      return {
        documents: [...state.documents, doc],
        activeDocumentId: doc.id,
        meta: doc.meta,
        nodes: doc.nodes,
        edges: doc.edges,
        selectedNodeId: null,
        fileName: doc.fileName,
        error: null,
      }
    }),
  switchDocument: (id) =>
    set((state) => {
      const doc = state.documents.find((d) => d.id === id)
      if (!doc) return {}
      return {
        activeDocumentId: doc.id,
        meta: doc.meta,
        nodes: doc.nodes,
        edges: doc.edges,
        selectedNodeId: null,
        fileName: doc.fileName,
        error: null,
      }
    }),
  renameDocument: (id, label) =>
    set((state) => {
      const name = label.trim()
      if (!name) return {}
      return {
        documents: state.documents.map((doc) =>
          doc.id === id ? { ...doc, label: name, customLabel: name } : doc,
        ),
      }
    }),
  closeDocument: (id) =>
    set((state) => {
      if (!state.documents.some((doc) => doc.id === id)) return {}
      const docs = state.documents.filter((doc) => doc.id !== id)
      const history = withoutDocument(state.history, id)
      if (id !== state.activeDocumentId) return { documents: docs, history }
      const active = docs[Math.min(state.documents.findIndex((doc) => doc.id === id), docs.length - 1)]
      return {
        documents: docs,
        activeDocumentId: active?.id ?? null,
        meta: active?.meta ?? emptyMeta,
        nodes: active?.nodes ?? [],
        edges: active?.edges ?? [],
        selectedNodeId: null,
        fileName: active?.fileName ?? null,
        error: null,
        history,
      }
    }),
  markSaved: () => set((state) => applyCurrentDocument(state, false)),
  relayout: () =>
    set((state) => {
      if (state.nodes.length === 0) return state
      const next = { ...state, nodes: arrangeGraph(state.nodes, state.edges) }
      const arrangement = state.arrangement + 1
      if (next.nodes.every((node, index) => node === state.nodes[index])) {
        return { arrangement }
      }
      const dirty =
        state.documents.find(({ id }) => id === state.activeDocumentId)
          ?.dirty ?? false
      return {
        nodes: next.nodes,
        history: pushHistory(state),
        arrangement,
        ...applyCurrentDocument(next, dirty),
      }
    }),
  addStep: (step, place) => {
    raise('details')
    set((state) => {
      const taken = new Set(state.nodes.map((n) => n.id))
      let id = step.name
      for (let i = 2; taken.has(id); i++) id = `${step.name}-${i}`
      const node: WFNode = step.tool
        ? { id, tool: step.tool }
        : { id, worker: `${id}@1.0.0` }
      // A step with no connection fails validation once a workflow has two
      // steps, so a new step follows the selected step, or the last one.
      const from =
        place?.after ??
        state.selectedNodeId ??
        stepToFollow(state.nodes, state.edges)
      const source = state.nodes.find((n) => n.id === from)
      const split = state.edges.find(
        (e) => e.source === from && e.target === place?.before,
      )
      const connect = (source: string, target: string, edges: CanvasEdge[]) =>
        addEdge(
          { source, target, sourceHandle: null, targetHandle: null },
          edges,
        )
      let nodes: CanvasNode[] = [
        ...state.nodes,
        {
          id,
          position: source
            ? positionAfter(source, state.nodes)
            : nextNodePosition(state.nodes),
          data: { node, compact: source?.data.compact },
        },
      ]
      let edges = state.edges
      if (split) {
        // The first half keeps the condition: it reads the source's output.
        edges = connect(
          id,
          split.target,
          edges.map((e) =>
            e === split ? { ...e, id: `${e.source}->${id}`, target: id } : e,
          ),
        )
        nodes = arrangeGraph(nodes, edges)
      } else if (source) edges = connect(source.id, id, edges)
      const next = { ...state, nodes, edges, selectedNodeId: id }
      return {
        nodes,
        edges,
        selectedNodeId: id,
        history: pushHistory(state),
        ...applyCurrentDocument(next),
      }
    })
  },

  removeNodes: (ids) =>
    set((state) => {
      const gone = new Set(ids)
      const next = {
        ...state,
        nodes: state.nodes.filter((n) => !gone.has(n.id)),
        edges: state.edges.filter(
          (e) => !gone.has(e.source) && !gone.has(e.target),
        ),
        selectedNodeId:
          state.selectedNodeId && gone.has(state.selectedNodeId)
            ? null
            : state.selectedNodeId,
      }
      const history = pushHistory(state)
      return {
        nodes: next.nodes,
        edges: next.edges,
        selectedNodeId: next.selectedNodeId,
        removedSteps: { ids, snapshot: history[history.length - 1] },
        history,
        ...applyCurrentDocument(next),
      }
    }),

  undo: () =>
    set((state) => {
      const at = state.history.findLastIndex(
        (entry) => entry.documentId === state.activeDocumentId,
      )
      if (at < 0) return {}
      const { meta, nodes, edges, selectedNodeId } = state.history[at]
      const current = state.documents.find(({ id }) => id === state.activeDocumentId)
      const definition = (graph: CanvasGraph, meta: WorkflowMeta) =>
        JSON.stringify(fromGraph(graph, meta))
      return {
        meta,
        nodes,
        edges,
        selectedNodeId,
        history: state.history.toSpliced(at, 1),
        ...applyCurrentDocument(
          { ...state, meta, nodes, edges },
          current?.dirty ||
            definition(state, state.meta) !== definition({ nodes, edges }, meta),
        ),
      }
    }),
}))

/** What a run's workflow is called: the name on its tab while it is open, else
 *  its ID in plain words. */
export function useWorkflowName() {
  const documents = useWorkspace((s) => s.documents)
  return useCallback(
    (id: string) =>
      documentName(documents.find((doc) => doc.meta.id === id)?.customLabel, id),
    [documents],
  )
}

function uniqueDocumentId(docs: WorkspaceDocument[]) {
  let i = docs.length + 1
  while (docs.some((doc) => doc.id === `untitled-${i}`)) i++
  return `untitled-${i}`
}

import { useEffect } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { create } from 'zustand'

import type { ModelConfig, Node, Worker } from './core/model'
import { fetchWorkerVersions } from './liveClient'
import { useLive } from './liveStore'
import { useWorkspace, type WorkspaceState } from './store'

// The definition behind each Worker ref, for what the canvas and the forms say
// about an AI step. The graph only names refs, so it is read from the server
// once per ref and kept here; a version never changes once written, so the
// cache needs no expiry. null means the ref names no saved Worker.

/** dirOf returns the directory portion of a workspace fileName ("" for a bare
 *  basename, which resolves against the server's own --dir root; a template
 *  import nests under <dir>/<name>/). */
export function dirOf(fileName: string | null): string {
  if (!fileName) return ''
  const i = fileName.lastIndexOf('/')
  return i === -1 ? '' : fileName.slice(0, i)
}

const useWorkerModels = create<{ byKey: Record<string, Worker | null> }>(
  () => ({ byKey: {} }),
)
const inflight = new Set<string>()

/** Edits to an AI step that are not a version yet, kept while the person looks
 *  at another step. Gone with the page. */
export const useUnsavedSteps = create<
  Record<string, { draft: Worker; schemaText: string } | undefined>
>(() => ({}))

const definitionOf = ({ worker }: Node) => worker?.split('@')[0]

/** Two steps may use one definition, so edits belong to a step of a workflow. */
export const unsavedKeyOf = (
  serverUrl: string,
  {
    fileName,
    activeDocumentId,
  }: Pick<WorkspaceState, 'fileName' | 'activeDocumentId'>,
  node: Node,
) =>
  `${serverUrl}|${fileName ?? activeDocumentId}|${node.id}|${definitionOf(node)}`

// Renaming a step, or undoing that, keeps its edits: it is the same step when
// it has the same place and the same definition.
useWorkspace.subscribe((now, before) => {
  if (
    now.activeDocumentId !== before.activeDocumentId ||
    now.nodes.length !== before.nodes.length
  )
    return
  const { serverUrl } = useLive.getState()
  now.nodes.forEach(({ data: { node } }, i) => {
    const old = before.nodes[i].data.node
    if (node.id === old.id || definitionOf(node) !== definitionOf(old)) return
    const from = unsavedKeyOf(serverUrl, before, old)
    const edits = useUnsavedSteps.getState()[from]
    if (edits)
      useUnsavedSteps.setState({
        [from]: undefined,
        [unsavedKeyOf(serverUrl, now, node)]: edits,
      })
  })
})

const keyOf = (serverUrl: string, dir: string, ref: string) =>
  `${serverUrl}|${dir}|${ref}`

function put(key: string, worker: Worker | null) {
  useWorkerModels.setState((s) => ({ byKey: { ...s.byKey, [key]: worker } }))
}

/** rememberWorker records a Worker the editor just loaded or saved, so the
 *  node shows its model without another request. */
export function rememberWorker(serverUrl: string, dir: string, w: Worker) {
  put(keyOf(serverUrl, dir, `${w.id}@${w.version}`), w)
}

/** Asks again for the definitions that were not there: a saved draft may have
 *  just written them. */
export const recheckWorkers = () =>
  useWorkerModels.setState((s) => ({
    byKey: Object.fromEntries(Object.entries(s.byKey).filter(([, worker]) => worker)),
  }))

/** useWorker returns the definition the ref names: undefined while unknown
 *  (loading, or no server answered), null when no saved Worker matches. */
export function useWorker(ref: string | undefined): Worker | null | undefined {
  const serverUrl = useLive((s) => s.serverUrl)
  const dir = dirOf(useWorkspace((s) => s.fileName))
  const key = ref ? keyOf(serverUrl, dir, ref) : ''
  const worker = useWorkerModels((s) => (key ? s.byKey[key] : undefined))

  useEffect(() => {
    if (
      !ref ||
      !serverUrl ||
      key in useWorkerModels.getState().byKey ||
      inflight.has(key)
    )
      return
    inflight.add(key)
    const [id, version] = ref.split('@')
    fetchWorkerVersions(serverUrl, id, dir)
      .then((vs) => {
        for (const v of vs) rememberWorker(serverUrl, dir, v)
        const match = version
          ? vs.find((v) => v.version === version)
          : vs[vs.length - 1]
        if (!match) put(key, null)
      })
      // An unreachable server says nothing about the Worker: leave it unknown.
      .catch(() => {})
      .finally(() => inflight.delete(key))
  }, [key, ref, serverUrl, dir, worker])

  return worker
}

/** useKnownWorkers returns the definitions already read, by ref. */
export function useKnownWorkers(refs: string[]): (Worker | null | undefined)[] {
  const server = useLive((s) => s.serverUrl)
  const dir = dirOf(useWorkspace((s) => s.fileName))
  return useWorkerModels(
    useShallow((s) => refs.map((ref) => s.byKey[keyOf(server, dir, ref)])),
  )
}

// The canvas loads these immutable definitions. Run preparation uses the same
// cache so the model summary agrees with the graph.
function useDeclared(refs: string[], pick: (m: ModelConfig) => string[]) {
  const server = useLive((s) => s.serverUrl)
  const dir = dirOf(useWorkspace((s) => s.fileName))
  return useWorkerModels(useShallow((s) =>
    Array.from(new Set(refs.flatMap((ref) => {
      const model = s.byKey[keyOf(server, dir, ref)]?.model
      return model ? pick(model).filter(Boolean) : []
    }))),
  ))
}

export const useDeclaredModelNames = (refs: string[]) =>
  useDeclared(refs, (m) => [m.model])

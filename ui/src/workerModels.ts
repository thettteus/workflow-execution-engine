import { useEffect } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { create } from 'zustand'

import type { ModelConfig, Worker } from './core/model'
import { fetchWorkerVersions } from './liveClient'
import { useLive } from './liveStore'
import { useWorkspace } from './store'

// The model each Worker ref declares, for the canvas node's model line. The
// graph only names Worker refs, so the declared model is read from the server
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

const useWorkerModels = create<{ byKey: Record<string, ModelConfig | null> }>(
  () => ({ byKey: {} }),
)
const inflight = new Set<string>()

const keyOf = (serverUrl: string, dir: string, ref: string) =>
  `${serverUrl}|${dir}|${ref}`

function put(key: string, model: ModelConfig | null) {
  useWorkerModels.setState((s) => ({ byKey: { ...s.byKey, [key]: model } }))
}

/** rememberWorker records a Worker the editor just loaded or saved, so the
 *  node shows its model without another request. */
export function rememberWorker(serverUrl: string, dir: string, w: Worker) {
  put(keyOf(serverUrl, dir, `${w.id}@${w.version}`), w.model)
}

/** useWorkerModel returns the model the ref declares: undefined while unknown
 *  (loading, or no server answered), null when no saved Worker matches. */
export function useWorkerModel(
  ref: string | undefined,
): ModelConfig | null | undefined {
  const serverUrl = useLive((s) => s.serverUrl)
  const dir = dirOf(useWorkspace((s) => s.fileName))
  const key = ref ? keyOf(serverUrl, dir, ref) : ''
  const model = useWorkerModels((s) => (key ? s.byKey[key] : undefined))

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
  }, [key, ref, serverUrl, dir])

  return model
}


// The canvas loads these immutable definitions. Run preparation uses the same
// cache so the model summary agrees with the graph.
function useDeclared(refs: string[], pick: (m: ModelConfig) => string[]) {
  const server = useLive((s) => s.serverUrl)
  const dir = dirOf(useWorkspace((s) => s.fileName))
  return useWorkerModels(useShallow((s) =>
    Array.from(new Set(refs.flatMap((ref) => {
      const model = s.byKey[keyOf(server, dir, ref)]
      return model ? pick(model).filter(Boolean) : []
    }))),
  ))
}

export const useDeclaredModelNames = (refs: string[]) =>
  useDeclared(refs, (m) => [m.model])

// Every provider a cascade may reach, so a missing key is caught before the
// escalation that needs it.
export const useDeclaredProviders = (refs: string[]) =>
  useDeclared(refs, (m) => [m, ...(m.cascade ?? [])].map((t) => t.provider))

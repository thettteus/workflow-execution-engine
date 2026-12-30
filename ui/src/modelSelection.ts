import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { ModelRef } from './core/model'
import {
  fetchConnectionModels,
  fetchLocalModels,
  fetchSettings,
  type LocalModelServer,
  type RunModel,
} from './liveClient'
import { useLive } from './liveStore'
import { useProviderKeys } from './setupStatus'
import { useWorkspace } from './store'

export function modelPreferenceKey(server: string, path: string) {
  return JSON.stringify([server, path])
}

export const useModelPreferences = create<{
  choices: Record<string, RunModel | null>
  /** The last one chosen for any workflow: what the next one starts with. */
  last?: RunModel
  choose: (key: string, model: RunModel | null) => void
}>()(
  persist(
    (set) => ({
      choices: {},
      choose: (key, model) =>
        set((state) => ({ choices: { ...state.choices, [key]: model } })),
    }),
    {
      name: 'wee.workflow-models',
      partialize: ({ choices, last }) => ({ choices, last }),
    },
  ),
)

export function useWorkflowModel() {
  const server = useLive((s) => s.serverUrl)
  const path = useWorkspace((s) => s.fileName)
  const runSetup = useWorkspace(
    (s) => s.documents.find((doc) => doc.id === s.activeDocumentId)?.runSetup,
  )
  const previousChoice = useModelPreferences((s) =>
    path ? s.choices[modelPreferenceKey(server, path)] : undefined,
  )
  return runSetup ? runSetup.model : previousChoice
}

type Discovery = {
  servers: LocalModelServer[]
  status: 'searching' | 'ready' | 'error'
}
const initial: Discovery = { servers: [], status: 'searching' }
const useDiscovery = create<{ byServer: Record<string, Discovery> }>(() => ({
  byServer: {},
}))
const requests = new Set<string>()

export async function refreshLocalModels(server: string) {
  if (!server || requests.has(server)) return
  requests.add(server)
  const update = (value: Discovery) =>
    useDiscovery.setState((s) => ({
      byServer: { ...s.byServer, [server]: value },
    }))
  try {
    const servers = await fetchLocalModels(server)
    update({ servers, status: 'ready' })
  } catch {
    update({ servers: [], status: 'error' })
  } finally {
    requests.delete(server)
  }
}

export function useLocalModels(server: string, enabled = true) {
  const discovery = useDiscovery((s) => s.byServer[server] ?? initial)
  useEffect(() => {
    if (!server || !enabled) return
    function refresh() {
      if (document.visibilityState !== 'hidden') void refreshLocalModels(server)
    }
    refresh()
    const timer = window.setInterval(refresh, 12_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [server, enabled])
  return discovery
}

export function isSmallModel(id: string): boolean {
  const match = id.match(/(?:^|[/_:\s-])(\d+(?:\.\d+)?)b(?=$|[._:\s-])/i)
  return Boolean(match && Number(match[1]) <= 4)
}

export function modelQualityNote(id: string): string | null {
  return isSmallModel(id)
    ? 'A small model can miss details in long texts. Read the answer before you act on it.'
    : null
}

export interface ModelFamilyGroup {
  label: string
  models: string[]
}

/** Groups a provider's model ids into the families people scan for first. */
export function groupModelFamilies(models: string[]): ModelFamilyGroup[] {
  const grouped = new Map<string, string[]>()
  for (const model of models) {
    const match = /^gpt-(\d+)/i.exec(model.trim())
    const label = match ? `GPT-${match[1]}` : 'Other models'
    const family = grouped.get(label) ?? []
    family.push(model)
    grouped.set(label, family)
  }

  return [...grouped.entries()]
    .sort(([left], [right]) => {
      const leftNumber = /^GPT-(\d+)$/.exec(left)?.[1]
      const rightNumber = /^GPT-(\d+)$/.exec(right)?.[1]
      if (leftNumber && rightNumber)
        return Number(leftNumber) - Number(rightNumber)
      if (leftNumber) return -1
      if (rightNumber) return 1
      return left.localeCompare(right)
    })
    .map(([label, family]) => ({
      label,
      models: [...family].sort((left, right) =>
        left.localeCompare(right, undefined, { numeric: true }),
      ),
    }))
}

const providerLists = new Map<string, Promise<string[]>>()

/** useProviderModels is the model list a built-in provider gives the server's
 *  key, asked once per page load; empty while loading or when it cannot list. */
export function useProviderModels(server: string, provider: string): string[] {
  const [models, setModels] = useState<string[]>([])
  // A key that was just added is a reason to ask again.
  const revision = useLive((s) => s.settingsRevision)
  useEffect(() => {
    if (!server || !LISTED_PROVIDERS.has(provider)) return
    const key = `${server} ${provider}`
    if (!providerLists.has(key))
      providerLists.set(
        key,
        fetchConnectionModels(server, provider).catch(() => {
          providerLists.delete(key)
          return []
        }),
      )
    let live = true
    void providerLists.get(key)!.then((m) => live && setModels(m))
    return () => {
      live = false
    }
  }, [server, provider, revision])
  return models
}

/** refOf names a model as the terminal does: provider:model. */
export const refOf = (m: Partial<ModelRef> | null | undefined) =>
  m?.provider && m.model ? `${m.provider}:${m.model}` : ''

/** shortName leaves out who published a model, as in mlx-community/. */
export const shortName = (model: string) => model.slice(model.lastIndexOf('/') + 1)

/** modelOf reads provider:model. A model ID may have a colon of its own. */
export function modelOf(ref: string): ModelRef | null {
  const [, provider, model] = /^([^:\s]+):(\S+)$/.exec(ref.trim()) ?? []
  return model ? { provider, model } : null
}

/** Built-in providers the server can list models for without a connection. */
const LISTED_PROVIDERS = new Set(['openai', 'anthropic'])

/** The models one provider or server has. None is ever written in the app: each
 *  list is what the provider answers now (REQ-MODEL-06). */
export interface ModelGroup {
  id: string
  label: string
  /** Runs on this computer, so nothing leaves it. */
  local: boolean
  models: string[]
  /** Told apart by their names, which can be wrong: a list shows them apart and
   *  hides none. */
  embeddings: string[]
  rerankers: string[]
  /** The key it needs before it can answer. */
  env?: string
}

export const everyModel = (g: ModelGroup) => [...g.models, ...g.embeddings, ...g.rerankers]

/** useModelGroups lists every model a person can choose right now: the servers of
 *  this computer first, then saved connections and the built-in providers. */
export function useModelGroups(
  server: string,
  local: LocalModelServer[],
  enabled = true,
): ModelGroup[] {
  const keys = useProviderKeys(enabled ? server : '')
  const withKey = (id: string) => (keys?.[id]?.set ? server : '')
  const openai = useProviderModels(withKey('openai'), 'openai')
  const anthropic = useProviderModels(withKey('anthropic'), 'anthropic')
  const revision = useLive((s) => s.settingsRevision)
  const [saved, setSaved] = useState<{ id: string; label: string; models: string[] }[]>([])
  useEffect(() => {
    if (!server || !enabled) return
    let live = true
    void fetchSettings(server)
      .then((settings) =>
        Promise.all(
          (settings.connections ?? [])
            .filter((c) => c.kind === 'model-provider' && !LISTED_PROVIDERS.has(c.id))
            .map(async (c) => ({
              id: c.id,
              label: c.label || c.id,
              models: await fetchConnectionModels(server, c.id).catch(() => []),
            })),
        ),
      )
      .then((options) => live && setSaved(options))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [server, enabled, revision])

  const hosted = (g: { id: string; label: string; models: string[] }): ModelGroup => ({
    ...g,
    local: false,
    embeddings: [],
    rerankers: [],
    env: keys?.[g.id]?.set === false ? keys[g.id].env : undefined,
  })
  return [
    ...local
      .filter((s) => !saved.some((c) => c.id === s.id))
      .map(({ id, label, models, embeddings = [], rerankers = [] }) => ({
        id,
        label,
        local: true,
        models,
        embeddings,
        rerankers,
      })),
    ...saved.map(hosted),
    hosted({ id: 'openai', label: 'OpenAI', models: openai }),
    hosted({ id: 'anthropic', label: 'Anthropic', models: anthropic }),
  ]
}

/** isOffline says that a model of this computer is not listed by a running
 *  server. Undefined while the servers have not answered yet. */
export function isOffline(ref: string, groups: ModelGroup[], ready: boolean) {
  const m = modelOf(ref)
  const group = groups.find((g) => g.id === m?.provider)
  if (!m || !ready || !(group?.local ?? m.provider.startsWith('local-'))) return false
  return !group || !everyModel(group).includes(m.model)
}

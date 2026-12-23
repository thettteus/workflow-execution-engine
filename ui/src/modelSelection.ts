import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import {
  fetchConnectionModels,
  fetchLocalModels,
  fetchSettings,
  type LocalModelServer,
  type RunModel,
} from './liveClient'
import { useLive } from './liveStore'
import { useWorkspace } from './store'

export function modelPreferenceKey(server: string, path: string) {
  return JSON.stringify([server, path])
}

export const useModelPreferences = create<{
  choices: Record<string, RunModel | null>
  choose: (key: string, model: RunModel | null) => void
}>()(
  persist(
    (set) => ({
      choices: {},
      choose: (key, model) =>
        set((state) => ({ choices: { ...state.choices, [key]: model } })),
    }),
    { name: 'wee.workflow-models', partialize: ({ choices }) => ({ choices }) },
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
    ? 'A small model can miss important details or invent findings on long inputs. Use a smaller change or a larger model for results you will act on.'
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

// Providers wee knows without a saved connection. Their models are never
// written here: the UI asks the provider through the server (REQ-MODEL-06).
export interface ProviderOption {
  id: string
  label: string
  models: string[]
  /** A saved connection, as opposed to a provider wee knows without one. */
  connected?: boolean
  /** What the model server said, for a connection whose models it lists. */
  hint?: string
}

/** Built-in providers the server can list models for without a connection. */
export const LISTED_PROVIDERS = new Set(['openai', 'anthropic'])

export const KNOWN_PROVIDER_OPTIONS: ProviderOption[] = [
  { id: 'openai', label: 'OpenAI', models: [] },
  { id: 'anthropic', label: 'Anthropic', models: [] },
  { id: 'kimi', label: 'Kimi / Moonshot', models: [] },
]

const providerLists = new Map<string, Promise<string[]>>()

/** useProviderModels is the model list a built-in provider gives the server's
 *  key, asked once per page load; empty while loading or when it cannot list. */
export function useProviderModels(server: string, provider: string): string[] {
  const [models, setModels] = useState<string[]>([])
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
  }, [server, provider])
  return models
}

/** useModelChoices lists every model a person can pick right now, grouped by
 *  provider: the built-in providers, saved connections and local servers. The
 *  current choice is always listed, even when its provider cannot list models. */
export function useModelChoices(
  server: string,
  enabled: boolean,
  local: LocalModelServer[],
  current: { provider: string; model: string },
): { id: string; label: string; models: string[] }[] {
  const openai = useProviderModels(enabled ? server : '', 'openai')
  const anthropic = useProviderModels(enabled ? server : '', 'anthropic')
  const revision = useLive((s) => s.settingsRevision)
  const [saved, setSaved] = useState<ProviderOption[]>([])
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

  const groups = [
    { id: 'openai', label: 'OpenAI', models: openai },
    { id: 'anthropic', label: 'Anthropic', models: anthropic },
    ...saved,
    ...local
      .filter((s) => !saved.some((c) => c.id === s.id))
      .map((s) => ({ id: s.id, label: s.label, models: s.models })),
  ]
  if (!groups.some((g) => g.id === current.provider))
    groups.push({ id: current.provider, label: current.provider, models: [] })
  return groups
    .map((g) => ({
      ...g,
      models:
        g.id === current.provider && !g.models.includes(current.model)
          ? [current.model, ...g.models]
          : g.models,
    }))
    .filter((g) => g.models.length > 0)
}

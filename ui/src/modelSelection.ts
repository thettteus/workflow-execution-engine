import { useEffect } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import {
  fetchLocalModels,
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
  const runSetup = useWorkspace((s) =>
    s.documents.find((doc) => doc.id === s.activeDocumentId)?.runSetup,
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

// Providers wee knows without a saved connection, with their common models.
export interface ProviderOption {
  id: string
  label: string
  models: string[]
  /** A saved connection, as opposed to a provider wee knows without one. */
  connected?: boolean
  /** What the model server said, for a connection whose models it lists. */
  hint?: string
}

export const KNOWN_PROVIDER_OPTIONS: ProviderOption[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'],
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    models: [
      'claude-sonnet-4-5',
      'claude-sonnet-4-0',
      'claude-opus-4-1',
      'claude-haiku-3-5',
    ],
  },
  {
    id: 'kimi',
    label: 'Kimi / Moonshot',
    models: ['kimi-k2.6', 'kimi-k2.5', 'kimi-latest', 'kimi-thinking-preview'],
  },
]

import { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'

import type { Connection } from './core/audit'
import type { RunModel } from './liveClient'
import { fetchSecretsStatus, fetchSettings } from './liveClient'
import { useLive } from './liveStore'
import { needsOf, type Need } from './core/needs'
import { useWorkspace } from './store'
import { useToolAccess } from './toolAccess'
import { useKnownWorkers } from './workerModels'

export type ProviderKey = { label: string; env: string; set: boolean }

interface SetupStatus {
  providers: Record<string, ProviderKey>
  connections: Connection[]
  /** Which of the variables asked for have a value. */
  set: Record<string, boolean>
}

/** useSetupStatus reads what Settings and the server hold: the key each model
 *  provider needs, mirroring cli/cmd/serve.go providerConfig (openai and
 *  anthropic read fixed env vars; an OpenAI-compatible connection reads its own
 *  secretEnv, and none means keyless), and whether the variables in `asked`,
 *  separated by commas, are set. null while unknown, so callers warn only on a
 *  confirmed missing key. */
function useSetupStatus(server: string, asked = ''): SetupStatus | null {
  const revision = useLive((s) => s.settingsRevision)
  const [result, setResult] = useState<(SetupStatus & { of: string }) | null>(null)
  const of = `${server} ${asked}`

  useEffect(() => {
    if (!server) return
    let active = true
    void fetchSettings(server)
      .then(async ({ connections = [] }) => {
        const providers: Record<string, ProviderKey> = {
          openai: { label: 'OpenAI', env: 'OPENAI_API_KEY', set: false },
          anthropic: { label: 'Anthropic', env: 'ANTHROPIC_API_KEY', set: false },
        }
        for (const c of connections)
          if (c.kind === 'model-provider' && c.type === 'openai-compatible')
            providers[c.id] = { label: c.label || c.id, env: c.secretEnv ?? '', set: !c.secretEnv }
        const names = Object.values(providers).flatMap((k) => (k.env ? [k.env] : []))
        const set = await fetchSecretsStatus(server, [
          ...new Set([...names, ...asked.split(',').filter(Boolean)]),
        ])
        for (const k of Object.values(providers)) if (k.env) k.set = set[k.env] === true
        if (active) setResult({ of, providers, connections, set })
      })
      // An unreachable server says nothing about keys: stay unknown.
      .catch(() => {})
    return () => {
      active = false
    }
  }, [server, asked, of, revision])

  return result?.of === of ? result : null
}

export const useProviderKeys = (server: string): Record<string, ProviderKey> | null =>
  useSetupStatus(server)?.providers ?? null

export interface NeedStatus extends Need {
  /** What a person calls it. */
  label: string
  /** The variable that holds its key. */
  env?: string
  /** 'open' can stay as it is: not set, and only optional. Undefined while
   *  unknown, or when there is nothing to set up. */
  state?: 'ready' | 'missing' | 'open'
}

/** useNeeds lists what the open workflow uses and whether each is ready
 *  (REQ-UI-62). `model` is the one chosen for every AI step, if any. */
export function useNeeds(
  model: RunModel | null | undefined,
  inputs: Record<string, string>,
): NeedStatus[] {
  const server = useLive((s) => s.serverUrl)
  const nodes = useWorkspace(useShallow((s) => s.nodes.map((n) => n.data.node)))
  const refs = nodes.map((node) => node.worker ?? '')
  const workers = useKnownWorkers(refs)
  const { access } = useToolAccess()
  const needs = needsOf(nodes, (ref) => workers[refs.indexOf(ref)], { model, access, inputs })
  const status = useSetupStatus(
    server,
    needs.flatMap(({ kind, name }) => (kind === 'key' ? [name] : [])).join(','),
  )
  return needs.map((need) => {
    const { kind, name, steps, allowed } = need
    const is = (ready: boolean) => (ready ? 'ready' : 'missing') as 'ready' | 'missing'
    if (kind === 'model') {
      const key = status?.providers[name]
      return {
        ...need,
        label: key?.label ?? name,
        env: key?.env || undefined,
        state: key && is(key.set),
      }
    }
    if (kind === 'key') {
      const connection = status?.connections.find((c) => c.secretEnv === name)
      const ready = status && status.set[name] === true
      return {
        ...need,
        label: connection ? `${connection.label || connection.id} access` : name,
        env: name,
        state: ready === null ? undefined : ready || steps.length > 0 ? is(ready) : 'open',
      }
    }
    if (kind === 'connection') {
      const connection = status?.connections.find((c) => c.id === name)
      return {
        ...need,
        label: connection?.label || name,
        state: status ? is(Boolean(connection)) : undefined,
      }
    }
    return {
      ...need,
      label: kind === 'folder' ? (access?.workspaceRoot ?? 'The workspace folder') : name,
      state: allowed === undefined ? undefined : is(allowed),
    }
  })
}

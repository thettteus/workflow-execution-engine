import { useEffect, useState } from 'react'

import { fetchSecretsStatus, fetchSettings } from './liveClient'
import { useLive } from './liveStore'

export type ProviderKey = { label: string; env: string; set: boolean }

/** useProviderKeys reports, per provider name a Worker can declare, whether the
 *  server holds the key it needs. It mirrors cli/cmd/serve.go providerConfig:
 *  openai and anthropic read fixed env vars; an OpenAI-compatible connection
 *  reads its own secretEnv, and none means keyless. null while unknown, so
 *  callers warn only on a confirmed missing key. */
export function useProviderKeys(server: string): Record<string, ProviderKey> | null {
  const revision = useLive((s) => s.settingsRevision)
  const [result, setResult] = useState<{
    server: string
    keys: Record<string, ProviderKey>
  } | null>(null)

  useEffect(() => {
    if (!server) return
    let active = true
    void fetchSettings(server)
      .then(async (settings) => {
        const keys: Record<string, ProviderKey> = {
          openai: { label: 'OpenAI', env: 'OPENAI_API_KEY', set: false },
          anthropic: { label: 'Anthropic', env: 'ANTHROPIC_API_KEY', set: false },
        }
        for (const c of settings.connections ?? [])
          if (c.kind === 'model-provider' && c.type === 'openai-compatible')
            keys[c.id] = { label: c.label || c.id, env: c.secretEnv ?? '', set: !c.secretEnv }
        const names = Object.values(keys).flatMap((k) => (k.env ? [k.env] : []))
        const status = await fetchSecretsStatus(server, names)
        for (const k of Object.values(keys)) if (k.env) k.set = status[k.env] === true
        if (active) setResult({ server, keys })
      })
      // An unreachable server says nothing about keys: stay unknown.
      .catch(() => {})
    return () => {
      active = false
    }
  }, [server, revision])

  return result?.server === server ? result.keys : null
}

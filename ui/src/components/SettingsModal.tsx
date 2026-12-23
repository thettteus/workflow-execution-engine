import { useEffect, useRef, useState, type ReactNode } from 'react'

import type { Connection, Settings } from '../core/audit'
import type { NotificationEventKey } from '../core/audit'
import { mergeNotificationSettings } from '../core/notifications'
import {
  fetchSecretsStatus,
  fetchConnectionModels,
  fetchSettings,
  saveSettings,
  setSecret,
  unsetSecret,
} from '../liveClient'
import { useLocalModels } from '../modelSelection'
import { useLive } from '../liveStore'
import { WorkspaceDialog } from './WorkspaceDialog'

const CONNECTION_PRESETS = [
  {
    id: 'openai',
    label: 'OpenAI',
    kind: 'model-provider',
    type: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    secretEnv: 'OPENAI_API_KEY',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    kind: 'model-provider',
    type: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    secretEnv: 'ANTHROPIC_API_KEY',
  },
  {
    id: 'kimi',
    label: 'Kimi / Moonshot',
    kind: 'model-provider',
    type: 'openai-compatible',
    baseUrl: 'https://api.moonshot.ai/v1',
    secretEnv: 'MOONSHOT_API_KEY',
  },
  {
    // A model server on this machine (MLX, llama.cpp server on 8080; Ollama on
    // 11434). Keyless: it gets no API key (REQ-MODEL-06).
    id: 'local',
    label: 'Local model',
    kind: 'model-provider',
    type: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:8080/v1',
  },
  {
    id: 'github',
    label: 'GitHub',
    kind: 'change-source',
    type: 'github',
    baseUrl: 'https://api.github.com',
    secretEnv: 'GITHUB_AUTH_HEADER',
    defaults: { tokenHeader: 'Authorization: Bearer <token>' },
  },
  {
    id: 'gitlab',
    label: 'GitLab',
    kind: 'change-source',
    type: 'gitlab',
    baseUrl: 'https://gitlab.com/api/v4',
    secretEnv: 'GITLAB_AUTH_HEADER',
    defaults: { tokenHeader: 'PRIVATE-TOKEN: <token>' },
  },
  {
    id: 'bitbucket',
    label: 'Bitbucket',
    kind: 'change-source',
    type: 'bitbucket',
    baseUrl: 'https://api.bitbucket.org/2.0',
    secretEnv: 'BITBUCKET_AUTH_HEADER',
    defaults: { tokenHeader: 'Authorization: Bearer <token>' },
  },
  {
    id: 'local-repository',
    label: 'Local repository',
    kind: 'change-source',
    type: 'local-repository',
  },
  {
    id: 'public-patch',
    label: 'Public patch URL',
    kind: 'change-source',
    type: 'patch-url',
  },
] satisfies Connection[]

type SettingsPane = 'models' | 'sources' | 'run' | 'notifications' | 'server'

// Panes are only hidden, not unmounted, so a half-typed key or address
// survives a switch.
const SETTINGS_PANES: {
  id: SettingsPane
  label: string
  kind?: Connection['kind']
}[] = [
  { id: 'models', label: 'Model providers', kind: 'model-provider' },
  { id: 'sources', label: 'Change sources', kind: 'change-source' },
  { id: 'run', label: 'Run defaults' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'server', label: 'WEE server' },
]

// SettingsModal is the M2.9 Connections surface. Secret values are write-only:
// GET /api/secrets reports only presence for the env-var names referenced by
// configured Connections, never values. Durable settings persist only
// non-secret fields and env-var names.
export function SettingsModal({
  open,
  onOpenChange,
  initialSection = 'models',
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  initialSection?: SettingsPane
}) {
  const serverUrl = useLive((s) => s.serverUrl)
  const [pane, setPane] = useState<SettingsPane>(initialSection)
  // Each opening starts on the section it was opened for.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setPane(initialSection)
  }
  const local = useLocalModels(serverUrl, open)
  const [status, setStatus] = useState<Record<string, boolean>>({})
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldFeedback, setFieldFeedback] = useState<Record<string, string>>({})
  // Durable, non-secret settings (persisted to settings.json, REQ-CTRL-05) —
  // distinct from the in-memory secrets above.
  const [settings, setSettings] = useState<Settings>({})
  const [savedConnections, setSavedConnections] = useState<Connection[]>([])
  const [settingsLoadedFor, setSettingsLoadedFor] = useState<string | null>(null)
  const [settingsLoadError, setSettingsLoadError] = useState<string | null>(null)
  const [settingsReload, setSettingsReload] = useState(0)
  const [settingsBusy, setSettingsBusy] = useState(false)
  const [settingsFeedback, setSettingsFeedback] = useState<string | null>(null)
  const savedSettings = useRef<Settings | null>(null)
  const settingsSave = useRef<Promise<boolean> | null>(null)
  const secretsStatusLoadSeq = useRef(0)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const loadSeq = secretsStatusLoadSeq.current + 1
    secretsStatusLoadSeq.current = loadSeq
    void Promise.resolve()
      .then(() => {
        if (!cancelled && secretsStatusLoadSeq.current === loadSeq) {
          setLoading(true)
          setError(null)
        }
      })
      .then(() => fetchSecretsStatus(serverUrl, secretNames(settings)))
      .then((nextStatus) => {
        if (!cancelled && secretsStatusLoadSeq.current === loadSeq) {
          setStatus(nextStatus)
        }
      })
      .catch((e) => {
        if (!cancelled && secretsStatusLoadSeq.current === loadSeq) {
          setError(e instanceof Error ? e.message : String(e))
        }
      })
      .finally(() => {
        if (!cancelled && secretsStatusLoadSeq.current === loadSeq) {
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, serverUrl, settings])

  // Load the durable settings when the modal opens.
  useEffect(() => {
    if (!open) return
    let cancelled = false
    fetchSettings(serverUrl)
      .then((s) => {
        if (cancelled) return
        savedSettings.current = s
        setSettings(s)
        setSavedConnections(s.connections ?? [])
        setSettingsLoadedFor(serverUrl)
        setSettingsLoadError(null)
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setSettingsLoadedFor(null)
        setSettingsLoadError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      cancelled = true
    }
  }, [open, serverUrl, settingsReload])

  function saveDurable(force = false): Promise<boolean> {
    if (settingsSave.current) return settingsSave.current
    if (settingsLoadedFor !== serverUrl) return Promise.resolve(false)
    if (!force && settings === savedSettings.current) return Promise.resolve(true)
    setSettingsBusy(true)
    setSettingsFeedback('Saving settings…')
    const pending = saveSettings(serverUrl, settings)
      .then((saved) => {
        if (useLive.getState().serverUrl !== serverUrl) return false
        savedSettings.current = saved
        setSettings((current) => current === settings ? saved : current)
        setSavedConnections(saved.connections ?? [])
        useLive.getState().settingsSaved()
        setSettingsFeedback('Settings saved.')
        return true
      }, (e: unknown) => {
        const message = e instanceof Error ? e.message : String(e)
        setSettingsFeedback(`Save failed: ${message}`)
        return false
      })
      .finally(() => {
        settingsSave.current = null
        setSettingsBusy(false)
      })
    settingsSave.current = pending
    return pending
  }

  function patchConnection(id: string, patch: Partial<Connection>) {
    setSettingsFeedback('Unsaved changes.')
    setSettings((s) => ({
      ...s,
      connections: (s.connections ?? []).map((c) =>
        c.id === id ? { ...c, ...patch } : c,
      ),
    }))
  }

  function addConnection(presetId: string) {
    const preset = CONNECTION_PRESETS.find((p) => p.id === presetId)
    if (!preset) return
    setSettingsFeedback('Unsaved changes.')
    setSettings((s) => {
      const existing = s.connections ?? []
      if (existing.some((c) => c.id === preset.id)) return s
      return { ...s, connections: [...existing, { ...preset }] }
    })
  }

  function removeConnection(id: string) {
    setSettingsFeedback('Unsaved changes.')
    setSettings((s) => ({
      ...s,
      connections: (s.connections ?? []).filter((c) => c.id !== id),
    }))
  }

  if (!open) return null

  function resetSecrets() {
    setDrafts({})
    setFieldFeedback({})
    setError(null)
  }

  function close() {
    if (settingsBusy) return
    if (settingsLoadedFor === serverUrl && settings !== savedSettings.current) {
      void saveDurable().then((saved) => {
        if (!saved) return
        resetSecrets()
        onOpenChange(false)
      })
      return
    }
    resetSecrets()
    onOpenChange(false)
  }

  async function save(name: string) {
    const value = normalizeSecretValue(name, drafts[name] ?? '')
    if (!value) return
    secretsStatusLoadSeq.current += 1
    setLoading(false)
    setBusy(name)
    setFieldFeedback((f) => ({ ...f, [name]: 'Saving…' }))
    setError(null)
    try {
      await setSecret(serverUrl, name, value)
      setStatus((s) => ({ ...s, [name]: true }))
      setDrafts((d) => ({ ...d, [name]: '' }))
      setFieldFeedback((f) => ({ ...f, [name]: 'Saved.' }))
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      setFieldFeedback((f) => ({ ...f, [name]: `Save failed: ${message}` }))
    } finally {
      setBusy(null)
    }
  }

  async function clear(name: string) {
    setDrafts((d) => ({ ...d, [name]: '' }))
    if (!status[name]) {
      setFieldFeedback((f) => ({ ...f, [name]: 'Draft cleared.' }))
      return
    }
    secretsStatusLoadSeq.current += 1
    setLoading(false)
    setBusy(name)
    setFieldFeedback((f) => ({ ...f, [name]: 'Clearing…' }))
    setError(null)
    try {
      await unsetSecret(serverUrl, name)
      setStatus((s) => ({ ...s, [name]: false }))
      setFieldFeedback((f) => ({ ...f, [name]: 'Cleared.' }))
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      setFieldFeedback((f) => ({ ...f, [name]: `Clear failed: ${message}` }))
    } finally {
      setBusy(null)
    }
  }

  const notifications = mergeNotificationSettings(settings.notifications)

  const connections = settings.connections ?? []

  function renderConnection(c: Connection) {
    return (
      <article
        key={c.id}
        className="settings-connection"
        aria-label={c.label || c.id}
      >
        <div className="settings-connection-heading">
          <div className="min-w-0">
            <h4>{c.label || c.id}</h4>
            <p className="token-muted">{c.id}</p>
          </div>
          <button
            type="button"
            className="btn"
            aria-label={`Remove ${c.label || c.id}`}
            onClick={() => removeConnection(c.id)}
          >
            Remove
          </button>
        </div>
        <div className="settings-field-grid">
          <label className="settings-field">
            <span>Display name</span>
            <input
              aria-label={`${c.id} label`}
              value={c.label}
              onChange={(e) => patchConnection(c.id, { label: e.target.value })}
              className="workspace-input"
            />
          </label>
          <label className="settings-field">
            <span>Connection ID</span>
            <input
              aria-label={`${c.id} id`}
              defaultValue={c.id}
              onBlur={(e) => {
                const id = e.target.value.trim()
                if (
                  !id ||
                  (id !== c.id &&
                    settings.connections?.some((entry) => entry.id === id))
                ) {
                  e.target.value = c.id
                  return
                }
                if (id !== c.id) patchConnection(c.id, { id })
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
              className="workspace-input"
            />
          </label>
        </div>
        <div className="settings-endpoint">
          <label className="settings-field">
            <span>API base URL</span>
            <input
              aria-label={`${c.id} base URL`}
              value={c.baseUrl ?? ''}
              onChange={(e) =>
                patchConnection(c.id, { baseUrl: e.target.value || undefined })
              }
              placeholder="https://server.example/v1"
              className="workspace-input"
            />
          </label>
          {c.kind === 'model-provider' && c.type === 'openai-compatible' && (
            <ModelCheck
              serverUrl={serverUrl}
              connectionId={c.id}
              unsaved={
                !savedConnections.some(
                  (entry) =>
                    entry.id === c.id &&
                    entry.baseUrl === c.baseUrl &&
                    entry.secretEnv === c.secretEnv,
                )
              }
            />
          )}
        </div>
        {c.secretEnv && (
          <div className="settings-credentials">
            <div className="settings-credential-heading">
              <label htmlFor={`credential-${c.id}`}>
                {c.kind === 'model-provider' ? 'API key' : 'Access token'}
              </label>
              <span
                className="settings-credential-badge"
                data-set={Boolean(status[c.secretEnv])}
              >
                {status[c.secretEnv] ? 'Configured' : 'Not configured'}
              </span>
            </div>
            <div className="settings-credential-controls">
              <input
                id={`credential-${c.id}`}
                type="password"
                aria-label={`${c.label} secret`}
                value={drafts[c.secretEnv] ?? ''}
                onChange={(e) =>
                  setDrafts((d) => ({
                    ...d,
                    [c.secretEnv ?? '']: e.target.value,
                  }))
                }
                placeholder={
                  status[c.secretEnv] ? 'Enter a replacement' : c.secretEnv
                }
                className="workspace-input"
              />
              <button
                type="button"
                className="btn"
                disabled={
                  busy === c.secretEnv || !(drafts[c.secretEnv] ?? '').trim()
                }
                onClick={() => void save(c.secretEnv ?? '')}
              >
                {busy === c.secretEnv
                  ? 'Saving'
                  : status[c.secretEnv]
                    ? 'Update'
                    : 'Save'}
              </button>
              <button
                type="button"
                className="btn"
                disabled={
                  busy === c.secretEnv ||
                  (!status[c.secretEnv] && !drafts[c.secretEnv])
                }
                onClick={() => void clear(c.secretEnv ?? '')}
              >
                Clear
              </button>
            </div>
            <p className="token-muted text-[11px]">
              Credentials entered here work until the WEE server restarts.
            </p>
            {fieldFeedback[c.secretEnv] && (
              <div
                className={`mt-1 text-[11px] ${
                  fieldFeedback[c.secretEnv].includes('failed')
                    ? 'text-red-700'
                    : 'text-neutral-500'
                }`}
                role="status"
              >
                {fieldFeedback[c.secretEnv]}
              </div>
            )}
          </div>
        )}
      </article>
    )
  }

  return (
    <WorkspaceDialog title="Settings" onClose={close}>
      <div className="settings-layout">
        <nav data-arrows="xy" className="settings-nav" aria-label="Settings sections">
          {SETTINGS_PANES.map((p) => {
            const count = p.kind
              ? connections.filter((c) => c.kind === p.kind).length
              : 0
            return (
              <button
                key={p.id}
                type="button"
                aria-current={pane === p.id ? 'page' : undefined}
                onClick={() => setPane(p.id)}
              >
                {p.label}
                {count > 0 && (
                  <span className="settings-category-count">{count}</span>
                )}
              </button>
            )
          })}
        </nav>
        <div className="dialog-content settings-body" inert={settingsBusy}>
          {settingsLoadError && (
            <div className="dialog-message dialog-error" role="alert">
              <p>Could not load saved settings. {settingsLoadError}</p>
              <button className="btn" type="button" onClick={() => setSettingsReload((n) => n + 1)}>Retry</button>
            </div>
          )}
          {loading && (
            <div className="rounded border border-neutral-200 bg-neutral-50 px-2 py-1 text-xs text-neutral-500">
              Checking credentials…
            </div>
          )}
          {error && (
            <div className="rounded border border-red-200 bg-red-50 px-2 py-1 text-xs text-red-700">
              <div className="font-medium">Settings need attention</div>
              <div>{error}</div>
            </div>
          )}

          <ConnectionCategory
            id="settings-models"
            hidden={pane !== 'models'}
            title="Model providers"
            description="Use a detected server or add a provider."
            presets={CONNECTION_PRESETS.filter(
              (c) => c.kind === 'model-provider',
            )}
            connections={connections.filter((c) => c.kind === 'model-provider')}
            onAdd={addConnection}
            detected={
              local.servers.length > 0 && (
                <section
                  className="settings-local-models"
                  aria-label="Detected model servers"
                >
                  <h3>Detected model servers</h3>
                  {local.servers.map((server) => (
                    <details key={server.id}>
                      <summary>
                        <span className="model-online" data-online={true}>
                          {server.label}
                        </span>
                        <span className="token-muted">
                          {server.models.length}{' '}
                          {server.models.length === 1 ? 'model' : 'models'}
                        </span>
                      </summary>
                      <ul>
                        {server.models.map((model) => (
                          <li key={model}>{model}</li>
                        ))}
                      </ul>
                      {server.models.length === 0 && (
                        <p className="token-muted">
                          Load a model to use it in Run.
                        </p>
                      )}
                    </details>
                  ))}
                </section>
              )
            }
          >
            {connections
              .filter((c) => c.kind === 'model-provider')
              .map(renderConnection)}
            {connections.length === 0 && local.servers.length === 0 && (
              <p className="settings-empty">No connections configured yet.</p>
            )}
          </ConnectionCategory>
          <ConnectionCategory
            id="settings-sources"
            hidden={pane !== 'sources'}
            title="Change sources"
            description="Connect a repository or a source for PRs and patches."
            presets={CONNECTION_PRESETS.filter(
              (c) => c.kind === 'change-source',
            )}
            connections={connections.filter((c) => c.kind === 'change-source')}
            onAdd={addConnection}
          >
            {connections
              .filter((c) => c.kind === 'change-source')
              .map(renderConnection)}
          </ConnectionCategory>
          <section
            className="settings-section"
            aria-labelledby="settings-server"
            hidden={pane !== 'server'}
          >
            <h3 id="settings-server">WEE server</h3>
            <p className="token-muted">
              This workspace talks to{' '}
              <span className="settings-server-address">{serverUrl}</span>
            </p>
            <ServerAddress
              key={serverUrl}
              current={serverUrl}
              onApply={async (address) => {
                if (settingsLoadedFor === serverUrl && !(await saveDurable())) return
                resetSecrets()
                setStatus({})
                setSettings({})
                setSavedConnections([])
                setSettingsFeedback(null)
                setSettingsLoadError(null)
                setSettingsLoadedFor(null)
                useLive.getState().setServerUrl(address)
              }}
            />
          </section>

          <section
            className="settings-section"
            aria-labelledby="settings-run-defaults"
            hidden={pane !== 'run'}
          >
            <h3 id="settings-run-defaults">Run defaults</h3>
            <p className="token-muted">
              Choose a default cost limit and cache mode for this workspace.
            </p>
            <div className="settings-fields">
              <div>
                <label className="block text-[11px] font-medium text-neutral-700" htmlFor="settings-workspace-root">
                  Workspace root
                </label>
                <input
                  id="settings-workspace-root"
                  type="text"
                  aria-describedby="settings-workspace-root-help"
                  value={settings.workspaceRoot ?? ''}
                  onChange={(e) => {
                    setSettingsFeedback('Unsaved changes.')
                    setSettings((s) => ({
                      ...s,
                      workspaceRoot: e.target.value || undefined,
                    }))
                  }}
                  placeholder="/path/to/local/repo-checkout"
                  className="mt-0.5 w-full rounded border border-neutral-300 px-1.5 py-1 font-mono text-xs"
                />
                <span id="settings-workspace-root-help" className="settings-field-help">
                  Saved as a workspace preference. Workflows configure their tool checkout in <code>wee.yaml</code>.
                </span>
              </div>
              <div className="settings-field-grid">
                <label className="flex-1">
                  <span className="text-[11px] font-medium text-neutral-700">
                    Default cost limit (USD)
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={0.01}
                    value={settings.defaultBudgetUsd ?? ''}
                    onChange={(e) => {
                      setSettingsFeedback('Unsaved changes.')
                      setSettings((s) => ({
                        ...s,
                        defaultBudgetUsd:
                          e.target.value === ''
                            ? undefined
                            : Number(e.target.value),
                      }))
                    }}
                    placeholder="0"
                    className="mt-0.5 w-full rounded border border-neutral-300 px-1.5 py-1 font-mono text-xs"
                  />
                  <span className="settings-field-help">
                    0 uses the workflow’s limit.
                  </span>
                </label>
                <label className="flex-1">
                  <span className="text-[11px] font-medium text-neutral-700">
                    Cache mode
                  </span>
                  <select
                    value={settings.cacheMode ?? ''}
                    onChange={(e) => {
                      setSettingsFeedback('Unsaved changes.')
                      setSettings((s) => ({
                        ...s,
                        cacheMode: e.target.value || undefined,
                      }))
                    }}
                    className="mt-0.5 w-full rounded border border-neutral-300 px-1.5 py-1 font-mono text-xs"
                    aria-label="Cache mode"
                  >
                    <option value="">Default (on)</option>
                    <option value="on">On</option>
                    <option value="readonly">Read-only</option>
                    <option value="off">Off</option>
                  </select>
                </label>
              </div>
            </div>
          </section>
          <section
            className="settings-section"
            aria-labelledby="settings-notifications"
            hidden={pane !== 'notifications'}
          >
            <h3 id="settings-notifications">Notifications</h3>
            <div className="settings-fields">
              <fieldset className="settings-fieldset">
                <legend>Delivery</legend>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={notifications.enabled}
                    onChange={(e) =>
                      patchNotifications({ enabled: e.target.checked })
                    }
                  />
                  In-app notifications
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={notifications.browserEnabled}
                    onChange={(e) =>
                      patchNotifications({
                        browserEnabled: e.target.checked,
                      })
                    }
                  />
                  Browser notifications after permission
                </label>
              </fieldset>
              <fieldset className="settings-fieldset">
                <legend>Notify me about</legend>
                <div className="settings-event-list">
                  {(
                    [
                      ['finished', 'finished'],
                      ['failed', 'failed'],
                      ['cancelled', 'cancelled'],
                      ['budget-warning', 'budget warning'],
                      ['budget-exceeded', 'budget exceeded'],
                      ['contract-violation', 'contract violation'],
                    ] satisfies Array<[NotificationEventKey, string]>
                  ).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={notifications.events?.[key] !== false}
                        onChange={(e) =>
                          patchNotifications({
                            events: {
                              ...notifications.events,
                              [key]: e.target.checked,
                            },
                          })
                        }
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset className="settings-fieldset">
                <legend>Filters</legend>
                <div className="settings-field-grid">
                  <label>
                    <span className="text-[11px] font-medium text-neutral-700">
                      Minimum cost (USD)
                    </span>
                    <input
                      type="number"
                      min={0}
                      step={0.01}
                      value={notifications.thresholds?.minCostUsd ?? ''}
                      onChange={(e) =>
                        patchNotifications({
                          thresholds: {
                            ...notifications.thresholds,
                            minCostUsd:
                              e.target.value === ''
                                ? undefined
                                : Number(e.target.value),
                          },
                        })
                      }
                      className="mt-0.5 w-full rounded border border-neutral-300 px-1.5 py-1 font-mono text-xs"
                    />
                  </label>
                  <label>
                    <span className="text-[11px] font-medium text-neutral-700">
                      Minimum duration (s)
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={notifications.thresholds?.minDurationSec ?? ''}
                      onChange={(e) =>
                        patchNotifications({
                          thresholds: {
                            ...notifications.thresholds,
                            minDurationSec:
                              e.target.value === ''
                                ? undefined
                                : Number(e.target.value),
                          },
                        })
                      }
                      className="mt-0.5 w-full rounded border border-neutral-300 px-1.5 py-1 font-mono text-xs"
                    />
                  </label>
                </div>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={notifications.thresholds?.onFailureOnly ?? false}
                    onChange={(e) =>
                      patchNotifications({
                        thresholds: {
                          ...notifications.thresholds,
                          onFailureOnly: e.target.checked,
                        },
                      })
                    }
                  />
                  Failures only
                </label>
              </fieldset>
              <fieldset className="settings-fieldset">
                <legend>Quiet hours</legend>
                <div className="settings-quiet-hours">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={notifications.quietHours?.enabled ?? false}
                      onChange={(e) =>
                        patchNotifications({
                          quietHours: {
                            ...notifications.quietHours,
                            enabled: e.target.checked,
                          },
                        })
                      }
                    />
                    Enabled
                  </label>
                  <input
                    aria-label="Quiet hours start"
                    type="time"
                    value={notifications.quietHours?.start ?? '22:00'}
                    onChange={(e) =>
                      patchNotifications({
                        quietHours: {
                          ...notifications.quietHours,
                          start: e.target.value,
                        },
                      })
                    }
                    className="rounded border border-neutral-300 px-1.5 py-1 font-mono text-xs"
                  />
                  <input
                    aria-label="Quiet hours end"
                    type="time"
                    value={notifications.quietHours?.end ?? '07:00'}
                    onChange={(e) =>
                      patchNotifications({
                        quietHours: {
                          ...notifications.quietHours,
                          end: e.target.value,
                        },
                      })
                    }
                    className="rounded border border-neutral-300 px-1.5 py-1 font-mono text-xs"
                  />
                </div>
              </fieldset>
            </div>
          </section>
        </div>
      </div>
      <div className="dialog-footer settings-footer">
        {settingsFeedback && (
          <span
            className={`text-[11px] ${
              settingsFeedback.includes('failed')
                ? 'text-red-700'
                : settingsFeedback.includes('Unsaved')
                  ? 'text-amber-700'
                  : 'text-emerald-600'
            }`}
            role="status"
          >
            {settingsFeedback}
          </span>
        )}
        <button
          type="button"
          className="btn btn-primary"
          disabled={settingsBusy || settingsLoadedFor !== serverUrl}
          onClick={() => void saveDurable(true)}
        >
          {settingsBusy ? 'Saving settings' : 'Save settings'}
        </button>
      </div>
    </WorkspaceDialog>
  )

  function patchNotifications(patch: NonNullable<Settings['notifications']>) {
    setSettingsFeedback('Unsaved changes.')
    setSettings((s) => ({
      ...s,
      notifications: {
        ...mergeNotificationSettings(s.notifications),
        ...patch,
      },
    }))
  }
}

// ModelCheck asks a saved OpenAI-compatible connection's server which models
// it serves (REQ-MODEL-06), so a person sees the local server answer and the
// model ids to choose when they run.
function ModelCheck({
  serverUrl,
  connectionId,
  unsaved,
}: {
  serverUrl: string
  connectionId: string
  unsaved: boolean
}) {
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(
    null,
  )
  const [checking, setChecking] = useState(false)

  async function check() {
    setChecking(true)
    try {
      const models = await fetchConnectionModels(serverUrl, connectionId)
      setResult({
        ok: true,
        text: models.length
          ? `Server answered with ${models.length} model${models.length === 1 ? '' : 's'}: ${models.join(', ')}`
          : 'Server answered but lists no models.',
      })
    } catch (e) {
      setResult({ ok: false, text: e instanceof Error ? e.message : String(e) })
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
      <button
        type="button"
        className="btn"
        disabled={unsaved || checking}
        title={unsaved ? 'Save settings first' : undefined}
        onClick={() => void check()}
      >
        {checking ? 'Checking…' : 'Check server'}
      </button>
      {result ? (
        <span
          role="status"
          className={`min-w-0 break-all font-mono ${result.ok ? 'text-emerald-700' : 'text-red-700'}`}
        >
          {result.text}
        </span>
      ) : (
        <span className="token-muted">
          {unsaved
            ? 'Save settings, then check the server.'
            : 'In Docker, a server on this machine is http://host.docker.internal:<port>/v1.'}
        </span>
      )}
    </div>
  )
}

function ServerAddress({ current, onApply }: { current: string; onApply: (address: string) => Promise<void> }) {
  const [address, setAddress] = useState(current)

  return (
    <form
      className="mt-2 space-y-2"
      onSubmit={(event) => {
        event.preventDefault()
        const input = event.currentTarget.elements.namedItem(
          'address',
        ) as HTMLInputElement
        const next = URL.parse(address.trim())
        if (
          !next ||
          !['http:', 'https:'].includes(next.protocol) ||
          next.username ||
          next.password ||
          next.search ||
          next.hash
        ) {
          input.setCustomValidity(
            'Enter an HTTP or HTTPS server address without credentials, a query, or a fragment.',
          )
          input.reportValidity()
          return
        }
        const normalized = next.href.replace(/\/+$/, '')
        setAddress(normalized)
        if (normalized !== current) void onApply(normalized)
      }}
    >
      <label className="block" htmlFor="server-address">
        wee serve address
      </label>
      <input
        id="server-address"
        name="address"
        className="workspace-input"
        type="url"
        required
        value={address}
        onChange={(event) => {
          event.currentTarget.setCustomValidity('')
          setAddress(event.target.value)
        }}
      />
      <button
        className="btn"
        type="submit"
        disabled={address.trim() === current}
      >
        Use this server
      </button>
      {address.trim() === current && (
        <p className="token-muted text-xs">This browser remembers the server address.</p>
      )}
    </form>
  )
}

function normalizeGitHubAuthHeader(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (/^(bearer|token)\s+/i.test(trimmed)) return trimmed
  return `Bearer ${trimmed}`
}

function ConnectionCategory({
  id,
  hidden,
  title,
  description,
  presets,
  connections,
  onAdd,
  detected,
  children,
}: {
  id: string
  hidden: boolean
  title: string
  description: string
  presets: Connection[]
  connections: Connection[]
  onAdd: (id: string) => void
  detected?: ReactNode
  children: ReactNode
}) {
  const configured = new Set(connections.map((c) => c.id))
  return (
    <section className="settings-section" aria-labelledby={id} hidden={hidden}>
      <h3 id={id}>{title}</h3>
      <p className="token-muted">{description}</p>
      {detected}
      <div
        className="action-cluster settings-add-actions"
        role="group"
        aria-label={`Add ${title.toLowerCase()}`}
      >
        {presets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="btn"
            onClick={() => onAdd(preset.id)}
            disabled={configured.has(preset.id)}
          >
            {configured.has(preset.id)
              ? `${preset.label} added`
              : preset.id === 'local'
                ? 'Add custom server'
                : `Add ${preset.label}`}
          </button>
        ))}
      </div>
      {children}
    </section>
  )
}

function normalizeSecretValue(name: string, value: string) {
  if (name === 'GITHUB_AUTH_HEADER') return normalizeGitHubAuthHeader(value)
  return value.trim()
}

function secretNames(settings: Settings) {
  return Array.from(
    new Set([
      ...(settings.connections ?? [])
        .map((c) => c.secretEnv)
        .filter((v): v is string => Boolean(v)),
    ]),
  )
}

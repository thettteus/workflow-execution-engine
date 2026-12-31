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
import type { StepIconName } from '../core/steps'
import { Row, Switch } from './fields'
import { StepIcon } from './StepIcon'
import { WorkspaceDialog } from './WorkspaceDialog'
import { normalizeSecretValue } from '../core/secrets'
import { Icon } from './Icon'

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

export type SettingsPane = 'models' | 'sources' | 'run' | 'notifications' | 'server'

// Panes are only hidden, not unmounted, so a half-typed key or address
// survives a switch.
const SETTINGS_PANES: {
  id: SettingsPane
  label: string
  icon: StepIconName
  kind?: Connection['kind']
}[] = [
  { id: 'models', label: 'Model providers', icon: 'ai', kind: 'model-provider' },
  { id: 'sources', label: 'Change sources', icon: 'git', kind: 'change-source' },
  { id: 'run', label: 'Run defaults', icon: 'limit' },
  { id: 'notifications', label: 'Notifications', icon: 'bell' },
  { id: 'server', label: 'WEE server', icon: 'http' },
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
  const [settingsFeedback, setSettingsFeedback] = useState<string | null>(null)
  // Each opening starts on the section it was opened for, with nothing to say yet.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setPane(initialSection)
      setSettingsFeedback(null)
    }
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
  const [savedSettings, setSavedSettings] = useState<Settings>({})
  const [settingsLoadedFor, setSettingsLoadedFor] = useState<string | null>(null)
  const [settingsLoadError, setSettingsLoadError] = useState<string | null>(null)
  const [settingsReload, setSettingsReload] = useState(0)
  // The connections whose details are showing: the ones just added, at first.
  const [opened, setOpened] = useState<string[]>([])
  const [settingsBusy, setSettingsBusy] = useState(false)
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
        setSettings(s)
        setSavedSettings(s)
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
    if (!force && settings === savedSettings) return Promise.resolve(true)
    const pending = saveSettings(serverUrl, settings)
      .then((saved) => {
        if (useLive.getState().serverUrl !== serverUrl) return false
        setSettings((current) => current === settings ? saved : current)
        setSavedSettings(saved)
        useLive.getState().settingsSaved()
        return true
      }, (e: unknown) => {
        const message = e instanceof Error ? e.message : String(e)
        setSettingsFeedback(`Save failed: ${message}`)
        return false
      })
      .finally(() => {
        settingsSave.current = null
      })
    settingsSave.current = pending
    return pending
  }

  function patchConnection(id: string, patch: Partial<Connection>) {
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
    setOpened((ids) => [...ids, preset.id])
    setSettings((s) => {
      const existing = s.connections ?? []
      if (existing.some((c) => c.id === preset.id)) return s
      return { ...s, connections: [...existing, { ...preset }] }
    })
  }

  function removeConnection(id: string) {
    setSettings((s) => ({
      ...s,
      connections: (s.connections ?? []).filter((c) => c.id !== id),
    }))
  }

  if (!open) return null

  const unsaved =
    settingsLoadedFor === serverUrl &&
    (settings !== savedSettings ||
      Object.values(drafts).some((draft) => draft.trim()))
  // A change after a save takes the place of its confirmation.
  const footerText =
    unsaved && !settingsBusy && !settingsFeedback?.includes('failed')
      ? 'Unsaved changes.'
      : settingsFeedback

  function resetSecrets() {
    setDrafts({})
    setFieldFeedback({})
    setError(null)
  }

  /** Saves the settings and every key typed beside them. */
  async function saveAll(force = false) {
    setSettingsBusy(true)
    setSettingsFeedback('Saving settings…')
    try {
      if (!(await saveDurable(force))) return false
      for (const { id, label, secretEnv } of connections) {
        if (!secretEnv || (await save(secretEnv))) continue
        setSettingsFeedback(`Save failed: the key of ${label || id} was not saved.`)
        return false
      }
      setSettingsFeedback('Settings saved.')
      return true
    } finally {
      setSettingsBusy(false)
    }
  }

  // Stays open when something could not be saved, with the reason in it.
  async function close() {
    if (unsaved && !(await saveAll())) return
    resetSecrets()
    onOpenChange(false)
  }

  /** False when the server did not take the key. */
  async function save(name: string) {
    const value = normalizeSecretValue(name, drafts[name] ?? '')
    if (!value) return true
    secretsStatusLoadSeq.current += 1
    setLoading(false)
    setBusy(name)
    setFieldFeedback((f) => ({ ...f, [name]: 'Saving…' }))
    setError(null)
    try {
      await setSecret(serverUrl, name, value)
      setStatus((s) => ({ ...s, [name]: true }))
      setDrafts((d) => ({ ...d, [name]: '' }))
      setFieldFeedback((f) => ({ ...f, [name]: 'Saved. Kept until the WEE server restarts.' }))
      useLive.getState().settingsSaved()
      return true
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      setFieldFeedback((f) => ({ ...f, [name]: `Save failed: ${message}` }))
      return false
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
      useLive.getState().settingsSaved()
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      setFieldFeedback((f) => ({ ...f, [name]: `Clear failed: ${message}` }))
    } finally {
      setBusy(null)
    }
  }

  const notifications = mergeNotificationSettings(settings.notifications)
  const { quietHours } = notifications

  const connections = settings.connections ?? []

  function renderConnection(c: Connection) {
    const secretSet = Boolean(c.secretEnv && status[c.secretEnv])
    return (
      <details
        key={c.id}
        className="settings-connection"
        role="group"
        aria-label={c.label || c.id}
        open={opened.includes(c.id)}
        onToggle={(e) => {
          const { open: isOpen } = e.currentTarget
          setOpened((ids) =>
            isOpen ? [...new Set([...ids, c.id])] : ids.filter((id) => id !== c.id),
          )
        }}
      >
        <summary>
          <StepIcon name={connectionIcon(c)} />
          <span className="row-text">
            <strong>{c.label || c.id}</strong>
            <small>{c.baseUrl ?? c.id}</small>
          </span>
          {c.secretEnv && (
            <span
              className="settings-credential-badge"
              data-set={secretSet}
            >
              {secretSet ? 'Key set' : 'Key missing'}
            </span>
          )}
        </summary>
        <div className="settings-connection-body">
          {c.secretEnv && (
            <div className="settings-field">
              <label htmlFor={`credential-${c.id}`}>
                {c.kind === 'model-provider' ? 'API key' : 'Access token'}
              </label>
              <div className="settings-credential-controls">
                <input
                  id={`credential-${c.id}`}
                  type="password"
                  // Closing saves what is here, so the browser must not fill it.
                  autoComplete="new-password"
                  aria-label={`${c.label} secret`}
                  value={drafts[c.secretEnv] ?? ''}
                  onChange={(e) => {
                    const name = c.secretEnv ?? ''
                    setDrafts((d) => ({ ...d, [name]: e.target.value }))
                    setFieldFeedback((f) => ({ ...f, [name]: '' }))
                  }}
                  placeholder={
                    secretSet ? 'Enter a replacement' : c.secretEnv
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
                  <Icon name="save" />
                  {busy === c.secretEnv
                    ? 'Saving'
                    : secretSet
                      ? 'Update'
                      : 'Save'}
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={
                    busy === c.secretEnv ||
                    (!secretSet && !drafts[c.secretEnv])
                  }
                  onClick={() => void clear(c.secretEnv ?? '')}
                >
                  <Icon name="trash" />
                  Clear
                </button>
              </div>
              <SaveFeedback
                className="settings-field-help"
                text={fieldFeedback[c.secretEnv]}
                otherwise="Kept until the WEE server restarts. It is never written to disk."
              />
            </div>
          )}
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
                !savedSettings.connections?.some(
                  (entry) =>
                    entry.id === c.id &&
                    entry.baseUrl === c.baseUrl &&
                    entry.secretEnv === c.secretEnv,
                )
              }
            />
          )}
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
                  if (id !== c.id) {
                    setOpened((ids) => [...ids, id])
                    patchConnection(c.id, { id })
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                }}
                className="workspace-input"
              />
            </label>
          </div>
          <button
            type="button"
            className="btn btn-danger"
            aria-label={`Remove ${c.label || c.id}`}
            onClick={() => removeConnection(c.id)}
          >
            <Icon name="trash" />
            Remove connection
          </button>
        </div>
      </details>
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
                <StepIcon name={p.icon} />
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
              <button className="btn" type="button" onClick={() => setSettingsReload((n) => n + 1)}>
                <Icon name="refresh" />
                Retry
              </button>
            </div>
          )}
          {loading && <p className="settings-empty">Checking credentials…</p>}
          {error && (
            <div className="dialog-message dialog-error">
              <strong>Settings need attention</strong>
              <p>{error}</p>
            </div>
          )}

          <ConnectionCategory
            id="settings-models"
            hidden={pane !== 'models'}
            title="Model providers"
            description="Where AI steps run. Use a model server on this machine or add a provider."
            presets={CONNECTION_PRESETS.filter(
              (c) => c.kind === 'model-provider',
            )}
            connections={connections.filter((c) => c.kind === 'model-provider')}
            onAdd={addConnection}
            detected={
              local.servers.length > 0 && (
                <section
                  className="settings-group"
                  aria-label="Detected model servers"
                >
                  <h4>Detected model servers</h4>
                  <div className="rows">
                    {local.servers.map(({ models, embeddings = [], rerankers = [], ...server }) => ({
                      ...server,
                      models: [...models, ...embeddings, ...rerankers],
                    })).map((server) => (
                      <details key={server.id} className="settings-connection">
                        <summary>
                          <span className="model-online" data-online={true}>
                            {server.label}
                          </span>
                          <small className="token-muted">
                            {server.models.length}{' '}
                            {server.models.length === 1 ? 'model' : 'models'}
                          </small>
                        </summary>
                        <ul className="settings-models">
                          {server.models.map((model) => (
                            <li key={model}>{model}</li>
                          ))}
                          {server.models.length === 0 && (
                            <li>Load a model to use it in Run.</li>
                          )}
                        </ul>
                      </details>
                    ))}
                  </div>
                </section>
              )
            }
            empty={
              connections.length === 0 &&
              local.servers.length === 0 &&
              'No connections configured yet.'
            }
          >
            {connections
              .filter((c) => c.kind === 'model-provider')
              .map(renderConnection)}
          </ConnectionCategory>
          <ConnectionCategory
            id="settings-sources"
            hidden={pane !== 'sources'}
            title="Change sources"
            description="Where pull requests and patches come from."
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
                if (settingsLoadedFor === serverUrl && !(await saveAll())) return
                resetSecrets()
                setStatus({})
                setSettings({})
                setSavedSettings({})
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
              A change counts from the next run, or when you resume one.
            </p>
            <div className="rows">
              <Row label="Default cost limit (USD)" help="For workflows without a limit of their own. 0 is no limit.">
                {(field) => (
                  <input {...field}
                    type="number"
                    min={0}
                    step={0.01}
                    value={settings.defaultBudgetUsd ?? ''}
                    onChange={(e) =>
                      patchSettings({ defaultBudgetUsd: numberOrNone(e.target.value) })
                    }
                    placeholder="0"
                    className="workspace-input"
                  />
                )}
              </Row>
              <Row
                label="Cache mode"
                help="A step with the same inputs can reuse its last result."
              >
                {(field) => (
                  <select {...field}
                    value={settings.cacheMode ?? ''}
                    onChange={(e) =>
                      patchSettings({ cacheMode: e.target.value || undefined })
                    }
                    className="workspace-input"
                  >
                    <option value="">Default (on)</option>
                    <option value="on">On</option>
                    <option value="readonly">Read-only</option>
                    <option value="off">Off</option>
                  </select>
                )}
              </Row>
              <Row
                wide
                label="Workspace root"
                help={
                  <>
                    The folder that steps work in, for workflows whose{' '}
                    <code>wee.yaml</code> asks for{' '}
                    <code>{'${WEE_WORKSPACE_ROOT}'}</code>.
                  </>
                }
              >
                {(field) => (
                  <input {...field}
                    type="text"
                    value={settings.workspaceRoot ?? ''}
                    onChange={(e) =>
                      patchSettings({ workspaceRoot: e.target.value || undefined })
                    }
                    placeholder="/path/to/local/repo-checkout"
                    className="workspace-input"
                  />
                )}
              </Row>
            </div>
          </section>
          <section
            className="settings-section"
            aria-labelledby="settings-notifications"
            hidden={pane !== 'notifications'}
          >
            <h3 id="settings-notifications">Notifications</h3>
            <p className="token-muted">
              What tells you that a run needs you or has ended.
            </p>
            <div className="rows">
              <Row label="In-app notifications">
                {(field) => (
                  <Switch {...field}
                    checked={notifications.enabled ?? true}
                    onChange={(enabled) => patchNotifications({ enabled })}
                  />
                )}
              </Row>
              <Row
                label="Browser notifications"
                help="Shown while this tab is in the background. Your browser asks for permission first."
              >
                {(field) => (
                  <Switch {...field}
                    checked={notifications.browserEnabled ?? false}
                    onChange={(browserEnabled) =>
                      patchNotifications({ browserEnabled })
                    }
                  />
                )}
              </Row>
            </div>
            <fieldset className="settings-group">
              <legend>Notify me about</legend>
              <div className="rows" data-columns="2">
                {NOTIFICATION_EVENTS.map(([key, label]) => (
                  <Row key={key} label={label}>
                    {(field) => (
                      <Switch {...field}
                        checked={notifications.events?.[key] !== false}
                        onChange={(on) =>
                          patchNotifications({
                            events: { ...notifications.events, [key]: on },
                          })
                        }
                      />
                    )}
                  </Row>
                ))}
              </div>
            </fieldset>
            <fieldset className="settings-group">
              <legend>Only when</legend>
              <div className="rows">
                <Row label="The run failed">
                  {(field) => (
                    <Switch {...field}
                      checked={notifications.thresholds?.onFailureOnly ?? false}
                      onChange={(onFailureOnly) =>
                        patchNotifications({
                          thresholds: { ...notifications.thresholds, onFailureOnly },
                        })
                      }
                    />
                  )}
                </Row>
                <Row label="It cost at least (USD)">
                  {(field) => (
                    <input {...field}
                      type="number"
                      min={0}
                      step={0.01}
                      placeholder="0"
                      value={notifications.thresholds?.minCostUsd ?? ''}
                      onChange={(e) =>
                        patchNotifications({
                          thresholds: {
                            ...notifications.thresholds,
                            minCostUsd: numberOrNone(e.target.value),
                          },
                        })
                      }
                      className="workspace-input"
                    />
                  )}
                </Row>
                <Row label="It took at least (seconds)">
                  {(field) => (
                    <input {...field}
                      type="number"
                      min={0}
                      placeholder="0"
                      value={notifications.thresholds?.minDurationSec ?? ''}
                      onChange={(e) =>
                        patchNotifications({
                          thresholds: {
                            ...notifications.thresholds,
                            minDurationSec: numberOrNone(e.target.value),
                          },
                        })
                      }
                      className="workspace-input"
                    />
                  )}
                </Row>
              </div>
            </fieldset>
            <div className="rows">
              <Row label="Quiet hours" help="No notifications between these times.">
                {(field) => (
                  <Switch {...field}
                    checked={quietHours?.enabled ?? false}
                    onChange={(enabled) =>
                      patchNotifications({ quietHours: { ...quietHours, enabled } })
                    }
                  />
                )}
              </Row>
              {quietHours?.enabled && (
                <>
                  <Row label="From">
                    {(field) => (
                      <input {...field}
                        aria-label="Quiet hours start"
                        type="time"
                        value={quietHours.start ?? '22:00'}
                        onChange={(e) =>
                          patchNotifications({
                            quietHours: { ...quietHours, start: e.target.value },
                          })
                        }
                        className="workspace-input"
                      />
                    )}
                  </Row>
                  <Row label="To">
                    {(field) => (
                      <input {...field}
                        aria-label="Quiet hours end"
                        type="time"
                        value={quietHours.end ?? '07:00'}
                        onChange={(e) =>
                          patchNotifications({
                            quietHours: { ...quietHours, end: e.target.value },
                          })
                        }
                        className="workspace-input"
                      />
                    )}
                  </Row>
                </>
              )}
            </div>
          </section>
        </div>
      </div>
      <div className="dialog-footer settings-footer">
        <SaveFeedback
          className="settings-feedback"
          text={footerText}
          otherwise="Closing Settings also saves your changes."
        />
        <button
          type="button"
          className="btn btn-primary"
          disabled={settingsBusy || settingsLoadedFor !== serverUrl}
          onClick={() => void saveAll(true)}
        >
          <Icon name={footerText === 'Settings saved.' ? 'check' : 'save'} />
          {settingsBusy
            ? 'Saving settings'
            : footerText === 'Settings saved.'
              ? 'Saved'
              : 'Save settings'}
        </button>
      </div>
    </WorkspaceDialog>
  )

  function patchSettings(patch: Partial<Settings>) {
    setSettings((s) => ({ ...s, ...patch }))
  }

  function patchNotifications(patch: NonNullable<Settings['notifications']>) {
    setSettings((s) => ({
      ...s,
      notifications: {
        ...mergeNotificationSettings(s.notifications),
        ...patch,
      },
    }))
  }
}

/** Says what happened to a change: a mark and a sentence, in one place that
 *  screen readers follow. */
function SaveFeedback({
  className,
  text,
  otherwise,
}: {
  className: string
  text?: string | null
  otherwise: string
}) {
  const state = !text || text.endsWith('…')
    ? undefined
    : text.includes('failed')
      ? 'error'
      : text === 'Unsaved changes.'
        ? 'pending'
        : 'ok'
  return (
    <p className={className} data-state={state} role="status">
      {state === 'ok' && <Icon name="check" />}
      {state === 'error' && <Icon name="close" />}
      {text || otherwise}
    </p>
  )
}

const NOTIFICATION_EVENTS: [NotificationEventKey, string][] = [
  ['finished', 'Run finished'],
  ['failed', 'Run failed'],
  ['cancelled', 'Run cancelled'],
  ['budget-warning', 'Close to the cost limit'],
  ['budget-exceeded', 'Cost limit reached'],
  ['contract-violation', 'Wrong output format'],
]

function numberOrNone(text: string) {
  return text === '' ? undefined : Number(text)
}

function connectionIcon({ kind, type }: Connection): StepIconName {
  if (kind === 'model-provider') return 'ai'
  if (type === 'local-repository') return 'files'
  return type === 'patch-url' ? 'http' : 'git'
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
    <div className="settings-check">
      <button
        type="button"
        className="btn"
        disabled={unsaved || checking}
        title={unsaved ? 'Save settings first' : undefined}
        onClick={() => void check()}
      >
        <Icon name="refresh" />
        {checking ? 'Checking…' : 'Check server'}
      </button>
      {result ? (
        <span
          role="status"
          className="settings-field-help"
          data-state={result.ok ? 'ok' : 'error'}
        >
          {result.text}
        </span>
      ) : (
        <span className="settings-field-help">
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
      className="settings-server"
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
      <label htmlFor="server-address">wee serve address</label>
      <div>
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
        <Icon name="check" />
        Use this server
      </button>
      </div>
      <p className="settings-field-help">This browser remembers the server address.</p>
    </form>
  )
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
  empty,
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
  empty?: ReactNode
  children: ReactNode
}) {
  const configured = new Set(connections.map((c) => c.id))
  const addable = presets.filter((preset) => !configured.has(preset.id))
  return (
    <section className="settings-section" aria-labelledby={id} hidden={hidden}>
      <h3 id={id}>{title}</h3>
      <p className="token-muted">{description}</p>
      {connections.length > 0 && <div className="rows">{children}</div>}
      {detected}
      {empty && <p className="settings-empty">{empty}</p>}
      {addable.length > 0 && (
        <div
          className="settings-group settings-add"
          role="group"
          aria-label={`Add ${title.toLowerCase()}`}
        >
          {addable.map((preset) => (
            <button key={preset.id} type="button" onClick={() => onAdd(preset.id)}>
              <StepIcon name={connectionIcon(preset)} />
              {preset.id === 'local' ? 'Add custom server' : `Add ${preset.label}`}
            </button>
          ))}
        </div>
      )}
    </section>
  )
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

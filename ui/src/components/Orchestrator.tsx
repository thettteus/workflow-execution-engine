import { useEffect, useState } from 'react'

import type { ExecutionSummary, LibraryEntry, Settings } from '../core/audit'
import { workflowLabel } from '../core/labels'
import { fetchLibrary, fetchSettings } from '../liveClient'
import { useLive } from '../liveStore'
import {
  modelPreferenceKey,
  useLocalModels,
  useModelPreferences,
} from '../modelSelection'
import { useWorkspace } from '../store'
import { useSaveFeedback } from '../workspacePersistence'

type Result<T> = { server: string; data: T; error?: string }

const dateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})
const states: Record<string, string> = {
  running: 'Running',
  paused: 'Needs approval',
  completed: 'Completed',
  succeeded: 'Succeeded',
  failed: 'Failed',
  cancelled: 'Cancelled',
}

export function Orchestrator({
  onBrowse,
  onOpenWorkflow,
  onOpenRun,
  onOpenSettings,
  onOpenWatches,
  onOpenDrafts,
}: {
  onBrowse: () => void
  onOpenWorkflow: (id: string, prepare: boolean) => Promise<void>
  onOpenRun: (id: string) => Promise<boolean>
  onOpenSettings: () => void
  onOpenWatches: () => void
  onOpenDrafts: () => void
}) {
  const server = useLive((s) => s.serverUrl)
  const settingsRevision = useLive((s) => s.settingsRevision)
  const libraryRevision = useSaveFeedback((s) => s.libraryRevision)
  const saveErrors = useSaveFeedback((s) => s.errors)
  const executions = useLive((s) => s.executions)
  const executionsError = useLive((s) => s.executionsError)
  const loadExecutions = useLive((s) => s.loadExecutions)
  const tabs = useLive((s) => s.tabs)
  const runChanges = useLive((s) =>
    s.tabs.map((tab) => `${tab.id}:${tab.live.state}`).join(','),
  )
  const documents = useWorkspace((s) => s.documents)
  const previousModels = useModelPreferences((s) => s.choices)
  const discovery = useLocalModels(server, false)
  const [library, setLibrary] = useState<Result<LibraryEntry[]> | null>(null)
  const [settings, setSettings] = useState<Result<Settings> | null>(null)
  const [query, setQuery] = useState('')
  const [reload, setReload] = useState(0)
  const [action, setAction] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void fetchLibrary(server).then(
      (data) => {
        if (active) setLibrary({ server, data })
      },
      (error: Error) => {
        if (active) setLibrary({ server, data: [], error: error.message })
      },
    )
    return () => {
      active = false
    }
  }, [server, libraryRevision, reload])

  useEffect(() => {
    let active = true
    void fetchSettings(server).then(
      (data) => {
        if (active) setSettings({ server, data })
      },
      (error: Error) => {
        if (active) setSettings({ server, data: {}, error: error.message })
      },
    )
    return () => {
      active = false
    }
  }, [server, settingsRevision, reload])

  useEffect(() => {
    void loadExecutions()
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void loadExecutions()
    }, 12_000)
    return () => window.clearInterval(timer)
  }, [server, loadExecutions, reload, runChanges])

  async function act(key: string, perform: () => Promise<unknown>) {
    setAction(key)
    setActionError(null)
    try {
      await perform()
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error))
    } finally {
      setAction(null)
    }
  }

  const saved = library?.server === server ? library : null
  const configuration = settings?.server === server ? settings : null
  const entries = saved?.data ?? []
  const drafts = documents.filter((doc) => !doc.libraryId)
  const connections = configuration?.data.connections ?? []
  const defaultCost = configuration?.data.defaultBudgetUsd ?? 0
  const cacheMode = configuration?.data.cacheMode
  const search = query.trim().toLowerCase()
  const matches = entries.filter((entry) =>
    [displayName(entry), entry.workflowId, entry.runSetup?.model?.model].some(
      (value) => value?.toLowerCase().includes(search),
    ),
  )
  const byPath = new Map(entries.map((entry) => [entry.path, entry]))
  const recent = executions
    .filter((run) => run.state)
    .map((run) => {
      const live = tabs.find((tab) => tab.id === run.id)?.live
      return live && live.state !== 'idle' ? { ...run, state: live.state } : run
    })
    .sort(
      (a, b) =>
        (Date.parse(b.startedAt ?? '') || 0) -
        (Date.parse(a.startedAt ?? '') || 0),
    )
  const lastByPath = new Map<string, ExecutionSummary>()
  function entryForRun(run: ExecutionSummary) {
    const entry = byPath.get(run.workflowPath ?? '')
    return entry &&
      Date.parse(run.startedAt ?? '') >= Date.parse(entry.createdAt)
      ? entry
      : undefined
  }
  for (const run of recent) {
    const entry = entryForRun(run)
    if (entry && !lastByPath.has(entry.path)) lastByPath.set(entry.path, run)
  }
  const activity = [
    ...recent.filter(isInProgress),
    ...recent.filter((run) => !isInProgress(run)).slice(0, 5),
  ]

  function showRun(id: string) {
    void act(id, async () => {
      if (!(await onOpenRun(id)))
        throw new Error(
          'Could not open this run. Refresh activity and try again.',
        )
    })
  }

  return (
    <main className="orchestrator" aria-labelledby="orchestrator-title">
      <div className="orchestrator-inner">
        <header className="orchestrator-heading">
          <div>
            <h1 id="orchestrator-title">Orchestrator</h1>
            <p>
              Prepare runs, check their progress, and pick up where you left
              off.
            </p>
          </div>
          <button
            className={entries.length ? 'btn' : 'btn btn-primary'}
            type="button"
            onClick={onBrowse}
          >
            Browse templates
          </button>
        </header>
        {actionError && (
          <div className="dialog-message dialog-error" role="alert">
            {actionError}
          </div>
        )}
        <div className="orchestrator-columns">
          <section aria-labelledby="orchestrator-workflows">
            <div className="orchestrator-section-heading">
              <h2 id="orchestrator-workflows">Saved workflows</h2>
              {entries.length > 0 && (
                <input
                  className="workspace-input orchestrator-search"
                  type="search"
                  aria-label="Search saved workflows"
                  placeholder="Search workflows"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              )}
            </div>
            <div className="orchestrator-panel">
              {!saved ? (
                <p className="orchestrator-empty" role="status">
                  Loading saved workflows…
                </p>
              ) : saved.error ? (
                <div className="orchestrator-empty" role="alert">
                  <strong>Could not load saved workflows</strong>
                  <span>{saved.error}</span>
                  <button
                    className="btn"
                    type="button"
                    onClick={() => setReload((n) => n + 1)}
                  >
                    Retry
                  </button>
                </div>
              ) : entries.length === 0 ? (
                <div className="orchestrator-empty">
                  <strong>Add your first workflow</strong>
                  <span>
                    Choose a template to save a copy you can edit and run.
                  </span>
                </div>
              ) : matches.length === 0 ? (
                <p className="orchestrator-empty">
                  No workflows match “{query.trim()}”.
                </p>
              ) : (
                <ul className="orchestrator-list">
                  {matches.map((entry) => {
                    const name = displayName(entry)
                    const doc = documents.find(
                      (candidate) => candidate.libraryId === entry.id,
                    )
                    const error = doc && saveErrors[doc.id]
                    const model = entry.runSetup
                      ? entry.runSetup.model
                      : previousModels[modelPreferenceKey(server, entry.path)]
                    const inputs = Object.values(
                      entry.runSetup?.inputs ?? {},
                    ).filter(Boolean).length
                    const last = lastByPath.get(entry.path)
                    return (
                      <li className="orchestrator-workflow" key={entry.id}>
                        <div className="orchestrator-workflow-heading">
                          <div className="orchestrator-workflow-name">
                            <h3>{name}</h3>
                            <span className="token-muted">
                              v{entry.version} · Updated{' '}
                              {formatDate(entry.updatedAt)}
                            </span>
                          </div>
                          <div className="orchestrator-row-actions">
                            <button
                              className="btn"
                              type="button"
                              disabled={action !== null}
                              aria-label={`Open ${name}`}
                              onClick={() =>
                                void act(entry.id, () =>
                                  onOpenWorkflow(entry.id, false),
                                )
                              }
                            >
                              {action === entry.id ? 'Opening…' : 'Open'}
                            </button>
                            <button
                              className="btn btn-primary"
                              type="button"
                              disabled={action !== null}
                              aria-label={`Prepare run for ${name}`}
                              onClick={() =>
                                void act(`run:${entry.id}`, () =>
                                  onOpenWorkflow(entry.id, true),
                                )
                              }
                            >
                              {action === `run:${entry.id}`
                                ? 'Opening…'
                                : 'Prepare run'}
                            </button>
                          </div>
                        </div>
                        <dl className="orchestrator-workflow-facts">
                          <div>
                            <dt>Next run setup</dt>
                            <dd
                              className="orchestrator-next-setup"
                              title={model?.provider}
                            >
                              {model?.model ?? 'Workflow defaults'}
                              {inputs > 0 && (
                                <span className="token-muted">
                                  {inputs} saved{' '}
                                  {inputs === 1 ? 'input' : 'inputs'}
                                </span>
                              )}
                            </dd>
                          </div>
                          <div>
                            <dt>Last run</dt>
                            <dd>
                              {last ? (
                                <RunBadge state={last.state} />
                              ) : (
                                <span className="token-muted">
                                  {executionsError
                                    ? 'Unavailable'
                                    : 'No runs recorded'}
                                </span>
                              )}
                            </dd>
                          </div>
                        </dl>
                        {doc?.dirty && (
                          <p
                            className="orchestrator-edit-status"
                            data-error={Boolean(error)}
                          >
                            {error
                              ? 'Editor changes need attention'
                              : 'Saving editor changes…'}
                          </p>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
            {drafts.length > 0 && (
              <div className="orchestrator-drafts">
                <span>
                  {drafts.length} {drafts.length === 1 ? 'draft' : 'drafts'} in
                  this browser
                </span>
                <button className="btn" type="button" onClick={onOpenDrafts}>
                  Open editor
                </button>
              </div>
            )}
            <div className="orchestrator-section-heading orchestrator-activity-heading">
              <h2 id="orchestrator-runs">Recent runs</h2>
              <button
                className="btn"
                type="button"
                onClick={() => void loadExecutions()}
              >
                Refresh
              </button>
            </div>
            <div
              className="orchestrator-panel"
              role="region"
              aria-labelledby="orchestrator-runs"
            >
              {executionsError && (
                <p className="orchestrator-empty" role="alert">
                  Could not refresh run history. {executionsError}
                </p>
              )}
              {activity.length === 0 && !executionsError && (
                <p className="orchestrator-empty">
                  Runs and approval requests will appear here.
                </p>
              )}
              {activity.length > 0 && (
                <ul className="orchestrator-list">
                  {activity.map((run) => (
                    <li className="orchestrator-activity" key={run.id}>
                      <div>
                        <strong>{runTitle(run)}</strong>
                        {run.startedAt && (
                          <time
                            className="token-muted"
                            dateTime={run.startedAt}
                          >
                            {formatDate(run.startedAt)}
                          </time>
                        )}
                      </div>
                      <RunBadge state={run.state} />
                      <button
                        className="btn"
                        type="button"
                        title={run.id}
                        disabled={action !== null}
                        onClick={() => showRun(run.id)}
                      >
                        {run.state === 'paused' ? 'Review' : 'View run'}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
          <aside aria-labelledby="orchestrator-settings">
            <div className="orchestrator-section-heading">
              <h2 id="orchestrator-settings">Workspace setup</h2>
              <button className="btn" type="button" onClick={onOpenSettings}>
                Settings
              </button>
            </div>
            <dl className="orchestrator-panel orchestrator-configuration">
              <div>
                <dt>Server</dt>
                <dd>{server}</dd>
              </div>
              <div>
                <dt>Saved connections</dt>
                <dd>
                  {!configuration ? (
                    'Loading…'
                  ) : configuration.error ? (
                    'Unavailable'
                  ) : connections.length === 0 ? (
                    'None configured'
                  ) : (
                    <ul>
                      {connections.map((connection) => (
                        <li key={connection.id}>
                          {connection.label || connection.id}
                          <span className="token-muted">
                            {connection.kind === 'model-provider'
                              ? 'Model provider'
                              : 'Change source'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </dd>
              </div>
              <div>
                <dt>Detected local models</dt>
                <dd>
                  {discovery.status === 'searching' ? (
                    'Checking…'
                  ) : discovery.status === 'error' ? (
                    'Discovery unavailable'
                  ) : discovery.servers.length === 0 ? (
                    'No local server detected'
                  ) : (
                    <ul>
                      {discovery.servers.map((local) => (
                        <li key={local.id}>
                          {local.label}
                          <span className="token-muted">
                            {local.models.length}{' '}
                            {local.models.length === 1 ? 'model' : 'models'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </dd>
              </div>
              {(defaultCost > 0 || cacheMode) && (
                <div>
                  <dt>Run defaults</dt>
                  <dd>
                    <ul>
                      {defaultCost > 0 && (
                        <li>
                          Cost limit{' '}
                          <span className="token-muted">
                            ${defaultCost.toFixed(2)}
                          </span>
                        </li>
                      )}
                      {cacheMode && (
                        <li>
                          Cache{' '}
                          <span className="token-muted">
                            {workflowLabel(cacheMode)}
                          </span>
                        </li>
                      )}
                    </ul>
                  </dd>
                </div>
              )}
            </dl>
            <div className="orchestrator-watches">
              <div>
                <h3>Branch watches</h3>
                <p className="token-muted">
                  Manage runs triggered by branch changes.
                </p>
              </div>
              <button className="btn" type="button" onClick={onOpenWatches}>
                Manage
              </button>
            </div>
          </aside>
        </div>
      </div>
    </main>
  )

  function runTitle(run: ExecutionSummary) {
    const entry = entryForRun(run)
    return entry ? displayName(entry) : workflowLabel(run.workflow)
  }
}

function displayName(entry: LibraryEntry) {
  return entry.name === entry.workflowId
    ? workflowLabel(entry.name)
    : entry.name
}

function formatDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : dateFormat.format(date)
}

function isInProgress(run: ExecutionSummary) {
  return run.state === 'running' || run.state === 'paused'
}

function RunBadge({ state }: { state: string }) {
  return (
    <span className="orchestrator-run-state" data-state={state}>
      {states[state] ?? workflowLabel(state)}
    </span>
  )
}

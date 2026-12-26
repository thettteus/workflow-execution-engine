import { useEffect, useState } from 'react'

import type { ExecutionSummary, LibraryEntry, Settings } from '../core/audit'
import { workflowLabel } from '../core/labels'
import {
  duplicateLibraryWorkflow,
  fetchLibrary,
  fetchSettings,
  fetchWatches,
} from '../liveClient'
import { useLive } from '../liveStore'
import {
  modelPreferenceKey,
  useLocalModels,
  useModelPreferences,
} from '../modelSelection'
import { useWorkspace } from '../store'
import {
  deleteLibraryDocument,
  libraryChanged,
  useSaveFeedback,
} from '../workspacePersistence'
import type { StepIconName } from '../core/steps'
import { ConfirmDialog } from './ConfirmDialog'
import { Menu } from './Menu'
import { OrchestratorBoard } from './OrchestratorBoard'
import { OrchestratorMetrics } from './OrchestratorMetrics'
import { RunMark } from './RunMark'
import type { SettingsPane } from './SettingsModal'
import { StepIcon } from './StepIcon'
import { Icon } from './Icon'

type Result<T> = { server: string; data: T; error?: string }

const dateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})
const states: Record<string, string> = {
  running: 'Running',
  paused: 'Waiting for review',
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
  onOpenSettings: (section: SettingsPane) => void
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
  const [runsLoadedFor, setRunsLoadedFor] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [reload, setReload] = useState(0)
  const [action, setAction] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<{
    entry: LibraryEntry
    watches: number
  } | null>(null)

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
    let active = true
    void loadExecutions().then(() => {
      if (active) setRunsLoadedFor(server)
    })
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void loadExecutions()
    }, 12_000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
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
  const runsLoading = runsLoadedFor !== server
  const entries = saved?.data ?? []
  const drafts = documents.filter((doc) => !doc.libraryId)
  const connections = configuration?.data.connections ?? []
  const defaultCost = configuration?.data.defaultBudgetUsd ?? 0
  const cacheMode = configuration?.data.cacheMode
  const search = query.trim().toLowerCase()
  const nameCounts = new Map<string, number>()
  for (const entry of entries) {
    const name = displayName(entry)
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1)
  }
  const matches = entries.filter((entry) =>
    [
      displayName(entry),
      entry.id,
      entry.workflowId,
      entry.runSetup?.model?.model,
    ].some((value) => value?.toLowerCase().includes(search)),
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

  async function askToDelete(entry: LibraryEntry) {
    const watches = (await fetchWatches(server).catch(() => [])).filter(
      (watch) => watch.workflow === entry.id,
    ).length
    setDeleting({ entry, watches })
  }

  const workflows = (
    <>
      <div className="orchestrator-workflow-body">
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
              <Icon name="refresh" />
              Retry
            </button>
          </div>
        ) : entries.length === 0 ? (
          <div className="orchestrator-empty">
            <strong>Add your first workflow</strong>
            <span>Choose a template to save a copy you can edit and run.</span>
          </div>
        ) : matches.length === 0 ? (
          <p className="orchestrator-empty">
            No workflows match “{query.trim()}”.
          </p>
        ) : (
          <ul className="orchestrator-list orchestrator-scroll" data-arrows="y">
            {matches.map((entry) => {
              const name = displayName(entry)
              const duplicate = (nameCounts.get(name) ?? 0) > 1
              const actionName = duplicate ? `${name} (${entry.id})` : name
              const doc = documents.find(
                (candidate) => candidate.libraryId === entry.id,
              )
              const error = doc && saveErrors[doc.id]
              const model = entry.runSetup
                ? entry.runSetup.model
                : previousModels[modelPreferenceKey(server, entry.path)]
              const inputs = Object.values(entry.runSetup?.inputs ?? {}).filter(
                Boolean,
              ).length
              const last = lastByPath.get(entry.path)
              return (
                <li className="orchestrator-workflow" key={entry.id}>
                  <div className="orchestrator-workflow-name">
                    <h3>{name}</h3>
                    <small>
                      v{entry.version} · Updated {formatDate(entry.updatedAt)}
                      {duplicate && ` · ${entry.id}`}
                    </small>
                  </div>
                  <div className="orchestrator-row-actions">
                    <button
                      className="btn"
                      type="button"
                      disabled={action !== null}
                      aria-label={`Open ${actionName}`}
                      onClick={() =>
                        void act(entry.id, () => onOpenWorkflow(entry.id, false))
                      }
                    >
                      <Icon name="open" />
                      {action === entry.id ? 'Opening…' : 'Open'}
                    </button>
                    <button
                      className="btn"
                      type="button"
                      disabled={action !== null}
                      aria-label={`Prepare run for ${actionName}`}
                      onClick={() =>
                        void act(`run:${entry.id}`, () =>
                          onOpenWorkflow(entry.id, true),
                        )
                      }
                    >
                      <Icon name="play" />
                      {action === `run:${entry.id}` ? 'Opening…' : 'Prepare run'}
                    </button>
                    <Menu
                      label={`More actions for ${actionName}`}
                      items={[
                        {
                          label: 'Duplicate',
                          icon: 'copy',
                          disabled: action !== null,
                          onSelect: () =>
                            void act(entry.id, async () => {
                              await duplicateLibraryWorkflow(
                                server,
                                entry.id,
                                `${name} copy`,
                              )
                              libraryChanged()
                            }),
                        },
                        {
                          label: 'Delete',
                          icon: 'trash',
                          danger: true,
                          disabled: action !== null,
                          onSelect: () =>
                            void act(`delete:${entry.id}`, () =>
                              askToDelete(entry),
                            ),
                        },
                      ]}
                    />
                  </div>
                  <dl className="orchestrator-workflow-facts">
                    <div>
                      <dt>Runs with</dt>
                      <dd title={model?.provider}>
                        {model?.model ?? 'Workflow defaults'}
                        {inputs > 0 &&
                          `, ${inputs} saved ${inputs === 1 ? 'input' : 'inputs'}`}
                      </dd>
                    </div>
                    <div>
                      <dt>Last run</dt>
                      <dd>
                        {last ? (
                          <button
                            className="orchestrator-last-run"
                            type="button"
                            disabled={action !== null}
                            aria-label={`View last run for ${actionName}`}
                            onClick={() => showRun(last.id)}
                          >
                            <RunState state={last.state} />
                          </button>
                        ) : executionsError ? (
                          'Unavailable'
                        ) : runsLoading ? (
                          'Loading…'
                        ) : (
                          'None yet'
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
            {drafts.length} {drafts.length === 1 ? 'draft' : 'drafts'} in this
            browser
          </span>
          <button className="btn" type="button" onClick={onOpenDrafts}>
            <Icon name="open" />
            Open editor
          </button>
        </div>
      )}
    </>
  )

  const recentRuns = (
    <>
      {executionsError && (
        <p className="orchestrator-empty" role="alert">
          Could not refresh run history. {executionsError}
        </p>
      )}
      {activity.length === 0 && !executionsError && (
        <p className="orchestrator-empty">
          {runsLoading
            ? 'Loading runs…'
            : 'Runs and approval requests will appear here.'}
        </p>
      )}
      {activity.length > 0 && (
        <ul className="orchestrator-list orchestrator-scroll" data-arrows="y">
          {activity.map((run) => (
            <li key={run.id}>
              <button
                className="row-link"
                type="button"
                title={run.id}
                disabled={action !== null}
                onClick={() => showRun(run.id)}
              >
                <RunMark state={run.state} />
                <span className="row-text">
                  <strong>{runTitle(run)}</strong>
                  {run.startedAt && (
                    <time dateTime={run.startedAt}>
                      {formatDate(run.startedAt)}
                    </time>
                  )}
                </span>
                <RunState state={run.state} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )

  const names = (kind: string) =>
    !configuration
      ? 'Loading…'
      : configuration.error
        ? 'Unavailable'
        : connections
            .filter((connection) => connection.kind === kind)
            .map((connection) => connection.label || connection.id)
            .join(', ') || 'None yet'
  const local =
    discovery.status === 'searching'
      ? 'Checking for local models…'
      : discovery.status === 'error'
        ? 'Could not look for local models'
        : discovery.servers
            .map(
              ({ label, models }) =>
                `${label} (${models.length} ${models.length === 1 ? 'model' : 'models'})`,
            )
            .join(', ') || 'No local server detected'
  const setup: {
    icon: StepIconName
    name: string
    value: string
    onOpen: () => void
  }[] = [
    {
      icon: 'ai',
      name: 'Model providers',
      value: `${names('model-provider')} · ${local}`,
      onOpen: () => onOpenSettings('models'),
    },
    {
      icon: 'git',
      name: 'Change sources',
      value: names('change-source'),
      onOpen: () => onOpenSettings('sources'),
    },
    {
      icon: 'limit',
      name: 'Run defaults',
      value: [
        defaultCost > 0
          ? `$${defaultCost.toFixed(2)} cost limit`
          : 'Cost limit of each workflow',
        `cache ${(cacheMode || 'on').toLowerCase()}`,
      ].join(' · '),
      onOpen: () => onOpenSettings('run'),
    },
    {
      icon: 'http',
      name: 'WEE server',
      value: server,
      onOpen: () => onOpenSettings('server'),
    },
    {
      icon: 'bell',
      name: 'GitHub watches',
      value: 'Start runs from commits, pull requests, issues or CI failures',
      onOpen: onOpenWatches,
    },
  ]
  const workspaceSetup = (
    <ul className="orchestrator-list orchestrator-setup" data-arrows="xy">
      {setup.map(({ icon, name, value, onOpen }) => (
        <li key={name}>
          <button className="row-link" type="button" onClick={onOpen}>
            <StepIcon name={icon} />
            <span className="row-text">
              <strong>{name}</strong>
              <small>{value}</small>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )

  return (
    <main className="orchestrator" aria-labelledby="orchestrator-title">
      {deleting && (
        <ConfirmDialog
          title={`Delete “${displayName(deleting.entry)}”?`}
          action="Delete workflow"
          onConfirm={() =>
            void act(`delete:${deleting.entry.id}`, () =>
              deleteLibraryDocument(server, deleting.entry.id),
            )
          }
          onClose={() => setDeleting(null)}
        >
          {deleting.watches > 0 &&
            `${deleting.watches === 1 ? 'A GitHub watch uses' : `${deleting.watches} GitHub watches use`} it and will not start new runs. `}
          Its recorded runs stay. You cannot undo this.
        </ConfirmDialog>
      )}
      <OrchestratorBoard
        key={server}
        server={server}
        actions={
          <button
            className={entries.length ? 'btn' : 'btn btn-primary'}
            type="button"
            onClick={onBrowse}
          >
            <Icon name="templates" />
            Browse templates
          </button>
        }
        notice={
          actionError && (
            <div className="dialog-message dialog-error" role="alert">
              {actionError}
            </div>
          )
        }
        cards={[
          {
            id: 'metrics',
            title: 'Run metrics',
            lead: true,
            content: (
              <OrchestratorMetrics
                runs={recent}
                loading={runsLoading}
                error={executionsError}
                titleOf={runTitle}
                onOpenRun={showRun}
              />
            ),
          },
          {
            id: 'workflows',
            title: 'Saved workflows',
            actions: entries.length > 0 && (
              <input
                className="workspace-input orchestrator-search"
                type="search"
                aria-label="Search saved workflows"
                placeholder="Search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            ),
            content: workflows,
          },
          {
            id: 'activity',
            title: 'Recent runs',
            actions: (
              <button
                className="btn"
                type="button"
                onClick={() => void loadExecutions()}
              >
                <Icon name="refresh" />
                Refresh
              </button>
            ),
            content: recentRuns,
          },
          {
            id: 'setup',
            title: 'Workspace setup',
            content: workspaceSetup,
          },
        ]}
      />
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

function RunState({ state }: { state: string }) {
  return (
    <span className="orchestrator-run-state" data-state={state}>
      {states[state] ?? workflowLabel(state)}
    </span>
  )
}

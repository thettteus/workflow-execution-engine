import { useCallback, useEffect, useId, useState } from 'react'

import type {
  BranchWatch,
  Connection,
  LibraryEntry,
  WatchEvent,
  WatchRecord,
} from '../core/audit'
import { watchSubject } from '../core/labels'
import type { InputDecl } from '../core/model'
import {
  checkWatch,
  createWatch,
  deleteWatch,
  fetchLibrary,
  fetchLibraryWorkflow,
  fetchSettings,
  fetchWatches,
  updateWatch,
} from '../liveClient'
import { useLive } from '../liveStore'
import { WorkspaceDialog } from './WorkspaceDialog'

const short = (sha?: string) => (sha ? sha.slice(0, 7) : '')

function ago(iso?: string): string {
  if (!iso) return 'not checked yet'
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
  if (s < 60) return 'checked just now'
  if (s < 3600) return `checked ${Math.round(s / 60)} min ago`
  return `checked ${Math.round(s / 3600)} h ago`
}

// The last part of an event's URL names it: an issue, a pull request, or a CI run.
const eventName = (r: WatchRecord) =>
  r.url
    ? `${/\/actions\//.test(r.url) ? 'CI run ' : '#'}${r.url.split('/').pop()}`
    : short(r.commit)

function describeRecord(r: WatchRecord): string {
  switch (r.kind) {
    case 'baseline':
      return r.commit
        ? `Started watching at ${short(r.commit)}`
        : 'Started watching'
    case 'started':
      return r.base
        ? `Run started for ${short(r.base)}…${short(r.commit)}`
        : `Run started for ${eventName(r)}`
    case 'exploration':
      return `Exploration run started for ${eventName(r)}`
    case 'skipped':
      return `Skipped ${eventName(r)}: ${r.reason ?? ''}`
    case 'failed':
      return `Could not start ${eventName(r)}: ${r.reason ?? ''}`
  }
}

// What each kind of watch reacts to, the template made for it, and how its
// workflow usually names the input that takes the event's URL.
const watchKinds: Record<
  WatchEvent,
  { label: string; starter?: string; input: RegExp; explains: string }
> = {
  merge: {
    label: 'New commits on a branch',
    starter: 'change-risk',
    input: /compare/i,
    explains:
      'The first check records the current commit. Each later commit starts the workflow with a GitHub compare URL from the last processed commit.',
  },
  pull_request: {
    label: 'Pull requests, opened or updated',
    starter: 'pr-review',
    input: /^pr|pull/i,
    explains:
      'Each pull request starts the workflow with its URL, including those already open, and again when it receives commits.',
  },
  issue: {
    label: 'New issues',
    starter: 'issue-triage',
    input: /issue/i,
    explains:
      'The first check records the issues that already exist. Each issue opened later starts the workflow once with its URL.',
  },
  workflow_failure: {
    label: 'Failed CI runs',
    input: /run/i,
    explains:
      'The first check records the runs that already failed. Each later failure starts the workflow once with the URL of the GitHub Actions run.',
  },
}

// BranchWatches manages the watches that start a library workflow when
// something happens in a GitHub repository (REQ-ROUTE-15, REQ-ROUTE-16).
export function BranchWatches({
  onClose,
  onBrowseTemplates,
  onOpenRun,
}: {
  onClose: () => void
  onBrowseTemplates: () => void
  onOpenRun: (executionId: string) => void
}) {
  const baseUrl = useLive((s) => s.serverUrl)
  const [watches, setWatches] = useState<BranchWatch[] | null>(null)
  const [library, setLibrary] = useState<LibraryEntry[]>([])
  const [connections, setConnections] = useState<Connection[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const reload = useCallback(
    () =>
      Promise.all([
        fetchWatches(baseUrl),
        fetchLibrary(baseUrl),
        fetchSettings(baseUrl),
      ]).then(
        ([w, l, s]) => {
          setWatches(w)
          setLibrary(l)
          setConnections(
            (s.connections ?? []).filter((c) => c.kind === 'change-source'),
          )
          setError(null)
        },
        (e: unknown) => {
          setError(e instanceof Error ? e.message : String(e))
          setWatches((w) => w ?? [])
        },
      ),
    [baseUrl],
  )

  useEffect(() => {
    void reload()
    const timer = window.setInterval(() => void reload(), 15000)
    return () => window.clearInterval(timer)
  }, [reload])

  async function act(id: string, fn: () => Promise<unknown>) {
    setBusy(id)
    try {
      await fn()
      await reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  const workflowName = (id: string) =>
    library.find((e) => e.id === id)?.name ?? id

  return (
    <WorkspaceDialog
      title="GitHub watches"
      description="Start a run when a GitHub repository gets new commits, pull requests, issues, or CI failures."
      onClose={onClose}
    >
      <div className="dialog-content help-sections">
        {error && (
          <p role="alert" className="dialog-message dialog-error">
            {error}
          </p>
        )}
        {watches === null ? (
          <p className="token-muted">Loading watches…</p>
        ) : (
          watches.length > 0 && (
            <ul className="watch-list" aria-label="Watches">
              {watches.map((w) => {
                const records = [...(w.state.records ?? [])]
                  .reverse()
                  .slice(0, 4)
                return (
                  <li key={w.id} className="watch-item">
                    <div className="watch-item-head">
                      <div>
                        <strong>
                          {w.repo} · {watchSubject(w)}
                        </strong>
                        <p className="token-muted text-xs">
                          Runs {workflowName(w.workflow)} with{' '}
                          <code>{w.input}</code>
                          {w.dailyBudgetUsd
                            ? ` · up to $${w.dailyBudgetUsd} a day`
                            : ''}
                        </p>
                      </div>
                      <span
                        className="watch-status"
                        data-state={
                          w.paused
                            ? 'paused'
                            : w.state.lastError
                              ? 'error'
                              : 'active'
                        }
                      >
                        {w.paused
                          ? 'Paused'
                          : w.state.lastError
                            ? 'Needs attention'
                            : 'Watching'}
                      </span>
                    </div>
                    <p className="text-xs">
                      {w.state.head ? `Head ${short(w.state.head)} · ` : ''}
                      {ago(w.state.lastCheckedAt)} · every{' '}
                      {Math.round(w.checkEverySeconds / 60)} min
                    </p>
                    {w.state.lastError && (
                      <p className="watch-error text-xs">{w.state.lastError}</p>
                    )}
                    {records.length > 0 && (
                      <ol
                        className="watch-records text-xs"
                        aria-label={`Recent activity for ${w.repo} ${watchSubject(w)}`}
                      >
                        {records.map((r) => (
                          <li key={`${r.at}-${r.kind}-${r.key ?? r.commit}`}>
                            <span>{describeRecord(r)}</span>
                            {r.executionId && (
                              <button
                                type="button"
                                className="link-button"
                                onClick={() => onOpenRun(r.executionId!)}
                              >
                                Open run
                              </button>
                            )}
                          </li>
                        ))}
                      </ol>
                    )}
                    <div
                      className="watch-actions"
                      role="group"
                      aria-label={`Actions for ${w.repo} ${watchSubject(w)}`}
                    >
                      <button
                        type="button"
                        className="btn"
                        disabled={busy === w.id}
                        onClick={() =>
                          act(w.id, () => checkWatch(baseUrl, w.id))
                        }
                      >
                        Check now
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={busy === w.id}
                        onClick={() =>
                          act(w.id, () =>
                            updateWatch(baseUrl, w.id, { paused: !w.paused }),
                          )
                        }
                      >
                        {w.paused ? 'Resume' : 'Pause'}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={busy === w.id}
                        onClick={() => {
                          if (
                            window.confirm(
                              `Stop watching ${w.repo} ${watchSubject(w)}? Runs it started are kept.`,
                            )
                          ) {
                            void act(w.id, () => deleteWatch(baseUrl, w.id))
                          }
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )
        )}
        {library.length === 0 && watches !== null ? (
          <div className="dialog-message">
            A watch runs a saved workflow. Open a template such as Issue Triage
            first.
            <div>
              <button type="button" className="btn" onClick={onBrowseTemplates}>
                Browse templates
              </button>
            </div>
          </div>
        ) : (
          <NewWatchForm
            baseUrl={baseUrl}
            library={library}
            connections={connections}
            onCreated={reload}
          />
        )}
      </div>
    </WorkspaceDialog>
  )
}

function NewWatchForm({
  baseUrl,
  library,
  connections,
  onCreated,
}: {
  baseUrl: string
  library: LibraryEntry[]
  connections: Connection[]
  onCreated: () => Promise<void>
}) {
  const id = useId()
  const [event, setEvent] = useState<WatchEvent>('merge')
  const kind = watchKinds[event]
  const [repo, setRepo] = useState('')
  const [branch, setBranch] = useState('main')
  const [chosenWorkflow, setWorkflow] = useState('')
  const workflow =
    chosenWorkflow ||
    (library.find((e) => e.workflowId === kind.starter) ?? library[0])?.id ||
    ''
  const [inputs, setInputs] = useState<InputDecl[]>([])
  const [chosenInput, setInput] = useState('')
  const expected = inputs.find((d) => kind.input.test(d.name))
  const input =
    inputs.find((d) => d.name === chosenInput)?.name ??
    (expected ?? inputs[0])?.name ??
    ''
  const [skipBots, setSkipBots] = useState(true)
  const [connection, setConnection] = useState('')
  const [cap, setCap] = useState('1')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!workflow) return
    let live = true
    fetchLibraryWorkflow(baseUrl, workflow)
      .then(({ workflow: wf }) => {
        if (!live) return
        setInputs(wf.inputs ?? [])
      })
      .catch(
        (e) => live && setError(e instanceof Error ? e.message : String(e)),
      )
    return () => {
      live = false
    }
  }, [baseUrl, workflow])

  const canSave =
    /^[\w.-]+\/[\w.-]+$/.test(repo.trim()) &&
    (event !== 'merge' || branch.trim() !== '') &&
    input !== '' &&
    !saving

  return (
    <form
      className="watch-form"
      aria-labelledby={`${id}-title`}
      onSubmit={async (submit) => {
        submit.preventDefault()
        if (!canSave) return
        setSaving(true)
        setError(null)
        try {
          await createWatch(baseUrl, {
            repo: repo.trim(),
            ...(event === 'merge'
              ? { branch: branch.trim() }
              : { event, skipBots: skipBots || undefined }),
            workflow,
            input,
            connection: connection || undefined,
            dailyBudgetUsd: Number(cap) > 0 ? Number(cap) : undefined,
          })
          setRepo('')
          await onCreated()
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e))
        } finally {
          setSaving(false)
        }
      }}
    >
      <h3 id={`${id}-title`}>New watch</h3>
      <p className="token-muted text-xs">
        {kind.explains} WEE only reads from GitHub.
      </p>
      <fieldset className="settings-fieldset">
        <legend>GitHub source</legend>
        <div className="watch-form-grid">
          <label>
            <span>Start a run for</span>
            <select
              className="workspace-input"
              value={event}
              onChange={(e) => {
                setEvent(e.target.value as WatchEvent)
                setWorkflow('')
                setInput('')
              }}
            >
              {Object.entries(watchKinds).map(([value, k]) => (
                <option key={value} value={value}>
                  {k.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Repository</span>
            <input
              className="workspace-input"
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
              placeholder="owner/name"
              required
            />
          </label>
          {event === 'merge' && (
            <label>
              <span>Branch</span>
              <input
                className="workspace-input"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                required
              />
            </label>
          )}
          <label>
            <span>GitHub token</span>
            <select
              className="workspace-input"
              value={connection}
              onChange={(e) => setConnection(e.target.value)}
            >
              <option value="">
                None: public repository, checked every 5 min
              </option>
              {connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}: checked every minute
                </option>
              ))}
            </select>
          </label>
        </div>
        {event !== 'merge' && (
          <label className="field-check text-xs">
            <input
              type="checkbox"
              checked={skipBots}
              onChange={(e) => setSkipBots(e.target.checked)}
            />
            Skip events from bots
          </label>
        )}
      </fieldset>
      <fieldset className="settings-fieldset">
        <legend>Triggered run</legend>
        <div className="watch-form-grid">
          <label>
            <span>Workflow</span>
            <select
              className="workspace-input"
              value={workflow}
              onChange={(e) => setWorkflow(e.target.value)}
            >
              {library.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Input that receives the URL</span>
            <select
              className="workspace-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={inputs.length === 0}
            >
              {inputs.length === 0 && (
                <option value="">This workflow declares no inputs</option>
              )}
              {inputs.map((d) => (
                <option key={d.name} value={d.name}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Daily spend cap (US$)</span>
            <input
              className="workspace-input"
              type="number"
              min="0"
              step="0.1"
              value={cap}
              onChange={(e) => setCap(e.target.value)}
            />
          </label>
        </div>
        {inputs.length > 0 && !expected && (
          <p className="token-muted text-xs">
            No input of this workflow looks made for this event. Check that it
            accepts the URL described above.
          </p>
        )}
      </fieldset>
      {error && (
        <p role="alert" className="watch-error text-xs">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-primary" disabled={!canSave}>
        {saving ? 'Checking GitHub…' : 'Start watching'}
      </button>
    </form>
  )
}

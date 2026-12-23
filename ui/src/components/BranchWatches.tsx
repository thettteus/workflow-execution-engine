import { useCallback, useEffect, useId, useState } from 'react'

import type {
  BranchWatch,
  Connection,
  LibraryEntry,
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

// BranchWatches manages the watches that start a library workflow when a
// GitHub branch receives new commits (REQ-ROUTE-15).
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
      title="Branch watches"
      description="Start a run when a watched GitHub branch receives new commits."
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
            <ul className="watch-list" aria-label="Watched branches">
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
            A watch runs a saved workflow. Import a template such as Change risk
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
  const [repo, setRepo] = useState('')
  const [branch, setBranch] = useState('main')
  const [chosenWorkflow, setWorkflow] = useState('')
  const workflow =
    chosenWorkflow ||
    (library.find((e) => e.workflowId === 'change-risk') ?? library[0])?.id ||
    ''
  const [inputs, setInputs] = useState<InputDecl[]>([])
  const [input, setInput] = useState('')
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
        const decls = wf.inputs ?? []
        setInputs(decls)
        setInput(
          decls.find((d) => /compare/i.test(d.name))?.name ??
            decls[0]?.name ??
            '',
        )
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
    branch.trim() !== '' &&
    input !== '' &&
    !saving

  return (
    <form
      className="watch-form"
      aria-labelledby={`${id}-title`}
      onSubmit={async (event) => {
        event.preventDefault()
        if (!canSave) return
        setSaving(true)
        setError(null)
        try {
          await createWatch(baseUrl, {
            repo: repo.trim(),
            branch: branch.trim(),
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
      <h3 id={`${id}-title`}>Watch a branch</h3>
      <p className="token-muted text-xs">
        The first check records the current commit. Each later commit starts the
        workflow with a GitHub compare URL from the last processed commit. WEE
        only reads from GitHub.
      </p>
      <fieldset className="settings-fieldset">
        <legend>GitHub source</legend>
        <div className="watch-form-grid">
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
          <label>
            <span>Branch</span>
            <input
              className="workspace-input"
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              required
            />
          </label>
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
      </fieldset>
      {error && (
        <p role="alert" className="watch-error text-xs">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-primary" disabled={!canSave}>
        {saving ? 'Checking the branch…' : 'Start watching'}
      </button>
    </form>
  )
}

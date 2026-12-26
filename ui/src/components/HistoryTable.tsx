import { useEffect } from 'react'

import { duration, exactMoney } from '../core/chartData'
import { watchSubject } from '../core/labels'
import { signal, type SignalKey } from '../core/status'
import { useKept } from '../kept'
import { useLive } from '../liveStore'
import { openRun } from '../sessions'
import { useWorkflowName, useWorkspace } from '../store'
import { RunMark } from './RunMark'
import { Icon } from './Icon'

type SortKey = 'workflow' | 'state' | 'startedAt' | 'spentCostUsd' | 'durationMs'
type SortDir = 'asc' | 'desc'

const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})

const RUNNING_REFRESH_MS = 3000

// HistoryTable is the Timeline area's History tab (M1.14, "cross-execution
// history table, sortable columns for cost/duration/status"): the recorded and
// in-flight executions (GET /api/executions) of the workflow on screen, or of
// all of them. Choosing one opens it in the same panels a live run feeds.
export function HistoryTable({ page = false }: { page?: boolean }) {
  const executions = useLive((s) => s.executions)
  const executionsError = useLive((s) => s.executionsError)
  const loadExecutions = useLive((s) => s.loadExecutions)
  const shown = useLive((s) => s.activeTabId)
  const state = useLive((s) => s.live.state)
  const nameOf = useWorkflowName()
  const runOf = useLive((s) => s.live.workflow)
  const path = useWorkspace((s) => s.fileName)
  const workflowId = useWorkspace((s) => s.meta.id)
  const hasWorkflow = useWorkspace((s) => s.activeDocumentId !== null) || page
  const [everything, setEverything] = useKept('history of every workflow', false)
  const [sortKey, setSortKey] = useKept<SortKey>('history sort', 'startedAt')
  const [sortDir, setSortDir] = useKept<SortDir>('history order', 'desc')
  const all = everything || !hasWorkflow

  const own = executions.filter((e) =>
    page
      ? e.workflow === runOf
      : path && e.workflowPath
        ? e.workflowPath === path
        : e.workflow === workflowId,
  )
  const listed = all ? executions : own
  const going = listed.some((e) => e.state === 'running')

  useEffect(() => {
    void loadExecutions()
    if (!going) return
    const timer = setInterval(() => void loadExecutions(), RUNNING_REFRESH_MS)
    return () => clearInterval(timer)
    // The run on screen may have gone on, or ended, since the list was read.
  }, [loadExecutions, going, state])

  function toggleSort(key: SortKey) {
    if (key === sortKey) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(key)
      setSortDir('desc')
    }
  }

  const sorted = [...listed].sort((a, b) => {
    const dir = sortDir === 'asc' ? 1 : -1
    const av = a[sortKey]
    const bv = b[sortKey]
    if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir
    return String(av ?? '').localeCompare(String(bv ?? '')) * dir
  })

  return (
    <div>
      <div className="activity-toolbar">
        {hasWorkflow && (
          <div
            className="segmented"
            role="group"
            aria-label="Whose runs"
            data-arrows="x"
          >
            {[false, true].map((every) => (
              <button
                key={String(every)}
                type="button"
                aria-pressed={everything === every}
                onClick={() => setEverything(every)}
              >
                {every ? 'All workflows' : 'This workflow'}
              </button>
            ))}
          </div>
        )}
        <span className="token-muted">
          {listed.length} recorded {listed.length === 1 ? 'run' : 'runs'}
        </span>
        <button
          type="button"
          className="btn"
          onClick={() => void loadExecutions()}
        >
          <Icon name="refresh" />
          Refresh
        </button>
      </div>
      {executionsError && (
        <p role="alert" className="dialog-message dialog-error">
          Could not load run history. Check the server address in Settings and
          refresh. {executionsError}
        </p>
      )}
      <div className="run-steps run-history">
        <table>
          <thead>
            <tr>
              <SortableHeader label="Workflow" sortKey="workflow" active={sortKey} dir={sortDir} onSort={toggleSort} />
              <SortableHeader label="Status" sortKey="state" active={sortKey} dir={sortDir} onSort={toggleSort} />
              <SortableHeader label="Started" sortKey="startedAt" active={sortKey} dir={sortDir} onSort={toggleSort} />
              <SortableHeader label="Cost" sortKey="spentCostUsd" active={sortKey} dir={sortDir} onSort={toggleSort} />
              <SortableHeader label="Duration" sortKey="durationMs" active={sortKey} dir={sortDir} onSort={toggleSort} />
            </tr>
          </thead>
          <tbody data-arrows="y">
            {sorted.map((e) => (
              <tr key={e.id} data-shown={e.id === shown}>
                <th scope="row">
                  <button
                    type="button"
                    className="history-run"
                    onClick={() => void openRun(e.id)}
                    title="Open recorded run"
                    aria-current={e.id === shown ? 'true' : undefined}
                  >
                    <RunMark state={e.state} />
                    <span>
                      <strong>{nameOf(e.workflow)}</strong>{' '}
                      <small>{e.version}</small>
                      <br />
                      <small>{e.id}</small>
                      {e.trigger && (
                        <small title={`Started by a watch on ${e.trigger.repo}`}>
                          {' '}
                          · {watchSubject(e.trigger)}
                          {e.trigger.commit && ` @ ${e.trigger.commit.slice(0, 7)}`}
                        </small>
                      )}
                    </span>
                  </button>
                </th>
                <td>
                  <span className="run-state" data-state={e.state}>
                    {signal(e.state as SignalKey).label}
                  </span>
                </td>
                <td>{e.startedAt ? dateTime.format(new Date(e.startedAt)) : '—'}</td>
                <td>{exactMoney(e.spentCostUsd)}</td>
                <td>{e.durationMs > 0 ? duration(e.durationMs) : '—'}</td>
              </tr>
            ))}
            {sorted.length === 0 && (
              <tr>
                <td colSpan={5}>
                  {all
                    ? 'No runs recorded yet. Press Run on a workflow and it appears here.'
                    : 'This workflow has not run yet. Press Run and it appears here.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function SortableHeader({
  label,
  sortKey,
  active,
  dir,
  onSort,
}: {
  label: string
  sortKey: SortKey
  active: SortKey
  dir: SortDir
  onSort: (key: SortKey) => void
}) {
  const isActive = active === sortKey
  return (
    <th
      scope="col"
      aria-sort={isActive ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}
    >
      <button type="button" onClick={() => onSort(sortKey)}>
        {label}
        {isActive && (
          <svg viewBox="0 0 16 16" data-dir={dir} aria-hidden="true">
            <path d="M4 6l4 4 4-4" />
          </svg>
        )}
      </button>
    </th>
  )
}

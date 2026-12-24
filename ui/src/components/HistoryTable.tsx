import { useEffect, useState } from 'react'

import { duration, exactMoney } from '../core/chartData'
import { watchSubject, workflowLabel } from '../core/labels'
import { signal, type SignalKey } from '../core/status'
import { useLive } from '../liveStore'
import { RunMark } from './RunMark'

type SortKey = 'workflow' | 'state' | 'startedAt' | 'spentCostUsd' | 'durationMs'
type SortDir = 'asc' | 'desc'

const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})

// HistoryTable is the Timeline area's History tab (M1.14, "cross-execution
// history table, sortable columns for cost/duration/status"): every recorded
// or in-flight execution (GET /api/executions), sortable, and clicking a row
// loads it via loadHistorical — reusing the same Timeline/Inspector/Metrics
// panels a live watch feeds, since `live`/`audit` don't distinguish a
// WebSocket fold from a one-shot replay of a finished run's own events.
export function HistoryTable({ onOpen }: { onOpen?: () => void }) {
  const executions = useLive((s) => s.executions)
  const executionsError = useLive((s) => s.executionsError)
  const loadExecutions = useLive((s) => s.loadExecutions)
  const loadHistorical = useLive((s) => s.loadHistorical)
  const [sortKey, setSortKey] = useState<SortKey>('startedAt')
  const [sortDir, setSortDir] = useState<SortDir>('desc')

  useEffect(() => {
    void loadExecutions()
  }, [loadExecutions])

  function toggleSort(key: SortKey) {
    if (key === sortKey) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(key)
      setSortDir('desc')
    }
  }

  const sorted = [...executions].sort((a, b) => {
    const dir = sortDir === 'asc' ? 1 : -1
    const av = a[sortKey]
    const bv = b[sortKey]
    if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir
    return String(av ?? '').localeCompare(String(bv ?? '')) * dir
  })

  async function openRun(id: string) {
    await loadHistorical(id)
    if (useLive.getState().audit?.executionId === id) onOpen?.()
  }

  return (
    <div>
      <div className="activity-toolbar">
        <span className="token-muted">{executions.length} recorded runs</span>
        <button
          type="button"
          className="btn"
          onClick={() => void loadExecutions()}
        >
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
              <tr key={e.id}>
                <th scope="row">
                  <button
                    type="button"
                    className="history-run"
                    onClick={() => void openRun(e.id)}
                    title="Open recorded run"
                  >
                    <RunMark state={e.state} />
                    <span>
                      <strong>{workflowLabel(e.workflow)}</strong>{' '}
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
                    {workflowLabel(signal(e.state as SignalKey).label)}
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
                  No runs recorded yet. Press Run on a workflow and it appears
                  here.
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

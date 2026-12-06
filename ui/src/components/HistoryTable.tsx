import { useEffect, useState } from 'react'

import { signal, type SignalKey } from '../core/status'
import { useLive } from '../liveStore'

type SortKey = 'workflow' | 'state' | 'spentCostUsd' | 'durationMs'
type SortDir = 'asc' | 'desc'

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
  const [sortKey, setSortKey] = useState<SortKey>('workflow')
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
    return String(av).localeCompare(String(bv)) * dir
  })

  async function openRun(id: string) {
    await loadHistorical(id)
    if (useLive.getState().audit?.executionId === id) onOpen?.()
  }

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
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
        <p role="alert" className="mb-1.5">
          Could not load run history. Check the server address in Settings and
          refresh. {executionsError}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-[12px]">
          <thead>
            <tr className="border-b border-neutral-200 text-neutral-500">
              <SortableHeader
                label="Workflow"
                sortKey="workflow"
                active={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <th className="py-1 pr-2 font-medium">Run</th>
              <SortableHeader
                label="Status"
                sortKey="state"
                active={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <SortableHeader
                label="Cost"
                sortKey="spentCostUsd"
                active={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <SortableHeader
                label="Duration"
                sortKey="durationMs"
                active={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
            </tr>
          </thead>
          <tbody>
            {sorted.map((e) => (
              <tr
                key={e.id}
                className="history-row border-b border-neutral-100 text-neutral-700"
              >
                <td className="py-1 pr-2 text-neutral-900">
                  {e.workflow}
                  <span className="font-mono text-neutral-400">@{e.version}</span>
                  {e.trigger && (
                    <span
                      className="block text-xs text-neutral-500"
                      title={`Started by a watch on ${e.trigger.repo} ${e.trigger.branch}`}
                    >
                      {e.trigger.branch} @ {e.trigger.commit.slice(0, 7)}
                    </span>
                  )}
                </td>
                <td className="py-1 pr-2">
                  <button
                    type="button"
                    className="history-run-link"
                    onClick={() => void openRun(e.id)}
                    title="Open recorded run"
                  >
                    {e.id}
                  </button>
                </td>
                <td className="py-1 pr-2">
                  <StatusBadge state={e.state} />
                </td>
                <td className="py-1 pr-2 font-mono tabular-nums">
                  ${e.spentCostUsd.toFixed(4)}
                </td>
                <td className="py-1 font-mono tabular-nums">
                  {fmtMs(e.durationMs)}
                </td>
              </tr>
            ))}
            {sorted.length === 0 && (
              <tr>
                <td colSpan={5} className="py-2 text-neutral-500">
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

function StatusBadge({ state }: { state: string }) {
  const s = signal(state as SignalKey)
  return (
    <span className={s.badgeClass}>
      <span aria-hidden="true">{s.icon}</span>
      {s.label}
    </span>
  )
}

function fmtMs(ms: number): string {
  if (ms <= 0) return '—'
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`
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
    <th className="py-1 pr-2 font-medium">
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="flex items-center gap-0.5 hover:text-neutral-900"
      >
        {label}
        {isActive && <span>{dir === 'asc' ? '▲' : '▼'}</span>}
      </button>
    </th>
  )
}

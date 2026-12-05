import { useEffect, useState } from 'react'

import { bars } from '../core/live'
import { signal } from '../core/status'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { ArtifactViewer } from './ArtifactViewer'
import { EventList } from './EventList'
import { HistoryTable } from './HistoryTable'
import { MetricsPanel } from './MetricsPanel'
import { RunControls } from './RunControls'

export type ActivityView = 'timeline' | 'logs' | 'metrics' | 'history'

// Timeline is the bottom panel with Timeline / Logs / Metrics / History tabs. While a
// wee serve execution is being watched (liveStore), it renders a live Gantt
// (parallel lanes, cache hits visually distinct), a running cost ticker, and
// the artifacts/log lines as their events arrive. With no execution watched it
// falls back to the M1.11 static shape of the current workflow, so the panel
// is never empty chrome either way.
export function Timeline({
  maximized = false,
  onToggleMaximize,
  onToggleMinimize,
  view,
  onViewChange,
}: {
  maximized?: boolean
  onToggleMaximize?: () => void
  onToggleMinimize?: () => void
  view?: ActivityView
  onViewChange?: (view: ActivityView) => void
}) {
  const [localView, setLocalView] = useState<ActivityView>('timeline')
  const tab = view ?? localView
  const setTab = onViewChange ?? setLocalView
  const [output, setOutput] = useState<{
    executionId: string
    nodeId: string
  } | null>(null)
  const nodes = useWorkspace((s) => s.nodes)
  const selectNode = useWorkspace((s) => s.selectNode)
  const live = useLive((s) => s.live)
  const audit = useLive((s) => s.audit)
  const runNodes = audit?.workflow.nodes ?? nodes
  const shownOutput =
    output && audit?.executionId === output.executionId
      ? audit.nodes[output.nodeId]
      : undefined
  const isWatching = live.state !== 'idle'
  const failedNodes = Object.values(live.nodes).filter(
    (n) => n.status === 'failed',
  ).length
  const cachedNodes = Object.values(live.nodes).filter(
    (n) => n.status === 'cached',
  ).length
  const completedNodes = Object.values(live.nodes).filter(
    (n) => n.status === 'succeeded' || n.status === 'cached',
  ).length
  const budgetExceeded = live.events.some((e) => e.type === 'BudgetExceeded')
  const budgetWarning = live.events.some((e) => e.type === 'BudgetWarning')
  const retryCount = live.events.filter((e) => e.type === 'Retry').length
  const notice =
    live.state === 'cancelled'
      ? {
          tone: 'border-neutral-200 bg-neutral-50 text-neutral-700',
          title: 'Run cancelled',
          body: 'Completed artifacts remain inspectable; resume/retry controls appear when available.',
        }
      : budgetExceeded
        ? {
            tone: 'border-amber-200 bg-amber-50 text-amber-800',
            title: 'Budget exceeded',
            body: 'The runtime stopped before the next paid call.',
          }
        : failedNodes > 0
          ? {
              tone: 'border-red-200 bg-red-50 text-red-700',
              title: 'Run failed',
              body: 'Open the failed node or Logs tab for the exact event and payload.',
            }
          : budgetWarning
            ? {
                tone: 'border-amber-200 bg-amber-50 text-amber-800',
                title: 'Budget warning',
                body: 'This run crossed the warning threshold.',
              }
            : retryCount > 0
              ? {
                  tone: 'border-blue-200 bg-blue-50 text-blue-800',
                  title: 'Retry in progress',
                  body: `${retryCount} retr${retryCount === 1 ? 'y' : 'ies'} recorded so far.`,
                }
              : null

  // A running node's bar must keep growing between events — tick a `now`
  // while the run is in flight so its width stays live, not frozen at the
  // last event. No interval at all once the run settles (idle/succeeded/
  // failed/cancelled) — a live tool, not a battery drain.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (live.state !== 'running') return
    const id = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(id)
  }, [live.state])

  const rows = bars(live, now)
  const rowByID = Object.fromEntries(rows.map((b) => [b.id, b]))

  return (
    <section
      className="run-monitor flex h-full flex-col border-t border-neutral-200 bg-white"
      aria-label="Run activity"
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 border-b border-neutral-200 px-3 py-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3">
          <h2 className="hidden text-xs font-semibold md:inline">
            Run activity
          </h2>
          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            aria-label="Activity view"
          >
            {(['timeline', 'logs', 'metrics', 'history'] as ActivityView[]).map(
              (t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTab(t)}
                  aria-pressed={tab === t}
                  className="activity-tab"
                >
                  {t}
                </button>
              ),
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {onToggleMinimize && (
            <button
              type="button"
              className="btn flex h-7 w-7 items-center justify-center p-0"
              onClick={onToggleMinimize}
              aria-label="Minimize bottom panel"
              title="Minimize run activity"
            >
              <TimelineIcon name="minimize" />
            </button>
          )}
          {onToggleMaximize && (
            <button
              type="button"
              className="btn flex h-7 w-7 items-center justify-center p-0"
              onClick={onToggleMaximize}
              aria-label={
                maximized ? 'Restore bottom panel' : 'Maximize bottom panel'
              }
              title={maximized ? 'Restore panel height' : 'Expand run activity'}
            >
              <TimelineIcon name="expand" />
            </button>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-3 py-2 text-xs text-neutral-600">
        <div className="mb-1 flex min-w-0 flex-wrap items-center gap-2">
          {isWatching && (
            <div className="flex min-w-0 flex-wrap items-center gap-2 py-1 font-mono text-[11px] text-neutral-600">
              <span className="uppercase tracking-wide text-neutral-400">
                {live.state}
              </span>
              <span>
                {completedNodes}/{runNodes.length} done
              </span>
              {cachedNodes > 0 && <span>{cachedNodes} cached</span>}
              {failedNodes > 0 && (
                <span className="text-red-700">{failedNodes} failed</span>
              )}
              <span>${live.totalCostUsd.toFixed(4)}</span>
              <span>{live.totalTokens} tok</span>
              {live.savedCostUsd > 0 && (
                <span className="text-amber-600">
                  saved ${live.savedCostUsd.toFixed(4)}
                </span>
              )}
            </div>
          )}
          <RunControls />
        </div>
        {notice && (
          <div className={`mb-2 rounded border px-2 py-1 ${notice.tone}`}>
            <div className="font-medium">{notice.title}</div>
            <div>{notice.body}</div>
          </div>
        )}

        {tab === 'timeline' &&
          (isWatching ? (
            <div className="space-y-1">
              {completedNodes > 0 && (
                <p className="py-1 token-muted">
                  Select a step here or on the canvas to inspect its output.
                </p>
              )}
              {runNodes.map((n) => {
                const bar = rowByID[n.id]
                const status = live.nodes[n.id]?.status ?? 'pending'
                const statusLabel = signal(status).label
                return (
                  <div key={n.id} className="flex items-center gap-2">
                    <button
                      type="button"
                      title={n.id}
                      onClick={() => {
                        if (audit)
                          setOutput({
                            executionId: audit.executionId,
                            nodeId: n.id,
                          })
                        else selectNode(n.id)
                      }}
                      className="w-28 shrink-0 truncate py-1 text-left font-mono text-neutral-700 underline decoration-neutral-400 underline-offset-2"
                    >
                      {n.id}
                    </button>
                    <div className="relative h-4 flex-1 rounded bg-neutral-100">
                      {bar && (
                        <div
                          className={`absolute inset-y-0 rounded ${signal(status).barClass}`}
                          style={{
                            left: `${bar.left * 100}%`,
                            width: `${Math.max(bar.width * 100, 1.5)}%`,
                          }}
                          title={status}
                        />
                      )}
                    </div>
                    <span className="w-20 shrink-0 capitalize token-muted">
                      {statusLabel[0].toUpperCase() + statusLabel.slice(1)}
                    </span>
                  </div>
                )
              })}
              {runNodes.length === 0 && (
                <p className="token-muted">
                  No steps recorded for this workflow.
                </p>
              )}
              {output && audit?.executionId === output.executionId && (
                <section
                  className="mt-3 border-t border-neutral-200 pt-2"
                  aria-label="Recorded step output"
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <strong>{output.nodeId} output</strong>
                    <button
                      className="btn"
                      type="button"
                      onClick={() => setOutput(null)}
                    >
                      Close output
                    </button>
                  </div>
                  {shownOutput?.hash ? (
                    <ArtifactViewer record={shownOutput} />
                  ) : (
                    <p className="token-muted">
                      No output was recorded for this step.
                    </p>
                  )}
                </section>
              )}
            </div>
          ) : (
            <div className="activity-empty">
              <strong>No run selected</strong>
              <p>
                {nodes.length === 0
                  ? 'Start with a template or open a previous run from History.'
                  : 'Select Run to follow each step, or open a previous run from History.'}
              </p>
            </div>
          ))}

        {tab === 'logs' && (
          <>
            <p className="mb-2 token-muted">
              Each run’s events are stored by the server. Reopen them from
              History or download the run bundle.
            </p>
            {live.events.length > 0 ? (
              <EventList
                events={live.events}
                nodeOptions={runNodes.map((n) => n.id)}
              />
            ) : (
              <p className="text-neutral-400">
                {isWatching
                  ? 'no events yet'
                  : 'Event logs appear here once a run streams in.'}
              </p>
            )}
          </>
        )}

        {tab === 'metrics' && <MetricsPanel audit={audit} />}

        {tab === 'history' && (
          <HistoryTable onOpen={() => setTab('timeline')} />
        )}
      </div>
    </section>
  )
}

function TimelineIcon({ name }: { name: 'minimize' | 'expand' }) {
  if (name === 'minimize') {
    return (
      <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true">
        <path
          d="M4 8h8"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.5"
        />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true">
      <path
        d="M3.5 6V3.5H6M10 3.5h2.5V6M12.5 10v2.5H10M6 12.5H3.5V10"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.5"
      />
    </svg>
  )
}

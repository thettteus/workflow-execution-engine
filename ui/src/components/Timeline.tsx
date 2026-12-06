import { useEffect, useId, useRef, useState } from 'react'

import { bars } from '../core/live'
import { signal } from '../core/status'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { ArtifactViewer } from './ArtifactViewer'
import { EventList } from './EventList'
import { HistoryTable } from './HistoryTable'
import { MetricsPanel } from './MetricsPanel'
import { DecisionHistory, ReviewPanel } from './ReviewPanel'
import { RunControls } from './RunControls'

export type ActivityView = 'timeline' | 'logs' | 'metrics' | 'history'

const activityViews: ActivityView[] = ['timeline', 'logs', 'metrics', 'history']

// Keep the toggle mounted so collapsing activity leaves keyboard focus on the
// same control. The run views only mount when the dock is open.
export function Timeline({
  maximized = false,
  collapsed = false,
  onToggleMaximize,
  onToggleCollapsed,
  view,
  onViewChange,
}: {
  maximized?: boolean
  collapsed?: boolean
  onToggleMaximize?: () => void
  onToggleCollapsed?: () => void
  view?: ActivityView
  onViewChange?: (view: ActivityView) => void
}) {
  const [localView, setLocalView] = useState<ActivityView>('timeline')
  const tab = view ?? localView
  const setTab = onViewChange ?? setLocalView
  const contentId = useId()
  const toggleRef = useRef<HTMLButtonElement>(null)
  const state = useLive((s) => s.live.state)
  const approvalPending = useLive(
    (s) =>
      collapsed &&
      (s.live.state === 'paused' ||
        (s.live.state === 'running' &&
          Object.values(s.live.nodes).some(
            (node) => node.status === 'paused',
          ))),
  )

  return (
    <section
      className="run-monitor flex h-full flex-col border-t border-neutral-200 bg-white"
      aria-label="Run activity"
    >
      <header className="activity-dock-header">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3">
          <h2 className="text-xs font-semibold">
            {onToggleCollapsed ? (
              <button
                ref={toggleRef}
                type="button"
                className="activity-dock-toggle"
                onClick={onToggleCollapsed}
                aria-expanded={!collapsed}
                aria-controls={contentId}
              >
                <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true">
                  <path
                    d="m3.5 4.5 3 3-3 3m5 0h4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                Run activity
                <svg
                  viewBox="0 0 16 16"
                  className={`activity-dock-chevron h-3.5 w-3.5 ${collapsed ? '' : 'rotate-180'}`}
                  aria-hidden="true"
                >
                  <path
                    d="m4.5 10 3.5-3.5 3.5 3.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            ) : (
              'Run activity'
            )}
          </h2>
          {collapsed ? (
            (state !== 'idle' || approvalPending) && (
              <span className="activity-dock-status" role="status">
                {approvalPending ? 'Review needed' : signal(state).label}
              </span>
            )
          ) : (
            <div
              className="flex flex-wrap items-center gap-1"
              role="group"
              aria-label="Activity view"
            >
              {activityViews.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => setTab(name)}
                  aria-pressed={tab === name}
                  className="activity-tab"
                >
                  {name}
                </button>
              ))}
            </div>
          )}
        </div>
        {collapsed ? (
          <button
            type="button"
            className="btn"
            onClick={() => {
              setTab('history')
              onToggleCollapsed?.()
              toggleRef.current?.focus()
            }}
          >
            History
          </button>
        ) : (
          onToggleMaximize && (
            <button
              type="button"
              className="btn flex h-8 w-8 shrink-0 items-center justify-center p-0"
              onClick={onToggleMaximize}
              aria-label={
                maximized ? 'Restore panel height' : 'Expand run activity'
              }
              title={maximized ? 'Restore panel height' : 'Expand run activity'}
            >
              <ExpandIcon />
            </button>
          )
        )}
      </header>
      <div
        id={contentId}
        hidden={collapsed}
        className="min-h-0 flex-1 overflow-auto px-3 py-2 text-xs text-neutral-600"
      >
        {!collapsed && <ActivityContent tab={tab} setTab={setTab} />}
      </div>
    </section>
  )
}

function ActivityContent({
  tab,
  setTab,
}: {
  tab: ActivityView
  setTab: (view: ActivityView) => void
}) {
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
  const budgetExceeded = live.events.find((e) => e.type === 'BudgetExceeded')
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
            body: budgetMessage(budgetExceeded.payload ?? {}),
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
    <>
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
      <ReviewPanel />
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
            <DecisionHistory />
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
            Each run’s events are stored by the server. Reopen them from History
            or download the run bundle.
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

      {tab === 'history' && <HistoryTable onOpen={() => setTab('timeline')} />}
    </>
  )
}

function ExpandIcon() {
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

/** budgetMessage says which limit the run crossed, by how much, and where to
 *  raise it, from the BudgetExceeded payload (core/engine budget status). */
export function budgetMessage(p: Record<string, unknown>): string {
  const n = (k: string) => (typeof p[k] === 'number' ? (p[k] as number) : 0)
  const fix =
    'Raise it under Details > Budget, or use a smaller input, and run again.'
  switch (p.dimension) {
    case 'tokens':
      return `This run used ${n('spentTokens').toLocaleString('en-US')} tokens; its budget allows ${n('maxTokens').toLocaleString('en-US')}. ${fix}`
    case 'cost':
      return `This run spent $${n('spentCostUsd').toFixed(4)}; its budget allows $${n('maxCostUsd').toFixed(2)}. ${fix}`
    case 'duration':
      return `This run took ${Math.round(n('elapsedMs') / 1000)}s; its budget allows ${Math.round(n('maxDurationMs') / 1000)}s. ${fix}`
    default:
      return `This run crossed its budget. ${fix}`
  }
}

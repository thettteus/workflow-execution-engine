import { useId, useRef, useState } from 'react'

import { budgetMessage } from '../core/budget'
import { workflowLabel } from '../core/labels'
import type { NodeStatus, WFEvent } from '../core/live'
import { signal } from '../core/status'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { EventList } from './EventList'
import { HistoryTable } from './HistoryTable'
import { MetricsPanel } from './MetricsPanel'
import { DecisionHistory, ReviewPanel } from './ReviewPanel'
import { RunControls } from './RunControls'
import { RunHeading, RunTimeline } from './RunDetail'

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
  page,
}: {
  /** Set when the run fills the Editor: it gets its own heading and way back. */
  page?: { onBack?: () => void; backLabel?: string }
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
  const workflowId = useWorkspace((s) => s.meta.id)
  const ofThisWorkflow = useLive((s) => s.live.workflow === workflowId)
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
      {page && <RunHeading {...page} />}
      <header className="activity-dock-header">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3">
          <h2
            className={
              onToggleCollapsed ? 'text-xs font-semibold' : 'sr-only'
            }
          >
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
            ((state !== 'idle' && ofThisWorkflow) || approvalPending) && (
              <span className="activity-dock-status" role="status">
                {approvalPending ? 'Review needed' : signal(state).label}
              </span>
            )
          ) : (
            <div
              className="flex flex-wrap items-center gap-1"
              role="group"
              aria-label="Activity view"
              data-arrows="x"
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
        {!collapsed && !page && <RunOverview />}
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
        className="activity-content min-h-0 flex-1 overflow-auto text-xs text-neutral-600"
      >
        {!collapsed && (
          <div key={tab} className="view-in">
            <ActivityContent tab={tab} setTab={setTab} page={page !== undefined} />
          </div>
        )}
      </div>
    </section>
  )
}

/** The run's state, usage and controls, beside the views they apply to. */
function RunOverview() {
  const live = useLive((s) => s.live)
  const audit = useLive((s) => s.audit)
  const nodes = useWorkspace((s) => s.nodes)
  if (live.state === 'idle') return null

  const total = (audit?.workflow.nodes ?? nodes).length
  const count = (...statuses: NodeStatus[]) =>
    Object.values(live.nodes).filter((n) => statuses.includes(n.status)).length
  const cached = count('cached')
  const failed = count('failed')

  return (
    <div className="run-overview">
      <div
        className="run-progress"
        role="group"
        aria-label="Run status and progress"
      >
        <span className={signal(live.state).badgeClass}>
          {signal(live.state).label}
        </span>
        <span>
          {count('succeeded', 'cached')}/{total} done
        </span>
        {cached > 0 && <span>{cached} cached</span>}
        {failed > 0 && <span className="text-[var(--color-danger)]">{failed} failed</span>}
      </div>
      <dl className="run-usage" aria-label="Run usage">
        <div>
          <dt>Cost</dt>
          <dd>${live.totalCostUsd.toFixed(4)}</dd>
        </div>
        <div>
          <dt>Tokens</dt>
          <dd>{live.totalTokens}</dd>
        </div>
        {live.savedCostUsd > 0 && (
          <div>
            <dt>Saved</dt>
            <dd>${live.savedCostUsd.toFixed(4)}</dd>
          </div>
        )}
      </dl>
      <RunControls />
    </div>
  )
}

function ActivityContent({
  tab,
  setTab,
  page,
}: {
  tab: ActivityView
  setTab: (view: ActivityView) => void
  page: boolean
}) {
  const nodes = useWorkspace((s) => s.nodes)
  const live = useLive((s) => s.live)
  const audit = useLive((s) => s.audit)
  const runNodes = audit?.workflow.nodes ?? nodes
  const isWatching = live.state !== 'idle'
  const failedNodes = Object.keys(live.nodes).filter(
    (id) => live.nodes[id].status === 'failed',
  )
  const budgetExceeded = live.events.findLast(
    (e) => e.type === 'BudgetExceeded',
  )
  const budgetWarning = live.events.some((e) => e.type === 'BudgetWarning')
  const retryCount = live.events.filter((e) => e.type === 'Retry').length
  const notice =
    live.state === 'cancelled'
      ? {
          tone: 'neutral',
          title: 'Run cancelled',
          body: 'Open a completed step to inspect its output, or resume this run.',
        }
      : budgetExceeded
        ? {
            tone: 'warning',
            title:
              live.state === 'failed'
                ? 'Budget exceeded'
                : 'Budget exceeded earlier',
            body: budgetMessage(budgetExceeded.payload ?? {}),
          }
        : failedNodes.length > 0
          ? {
              tone: 'danger',
              title: `${failedNodes.map(workflowLabel).join(', ')} failed`,
              body:
                failureText(live.events, failedNodes[0]) ??
                'Select the step below to see what happened. Logs has every recorded event.',
            }
          : budgetWarning
            ? {
                tone: 'warning',
                title: 'Budget warning',
                body: 'The run crossed a budget warning threshold.',
              }
            : retryCount > 0
              ? {
                  tone: 'info',
                  title:
                    live.state === 'running'
                      ? 'Run retries'
                      : 'Retries recorded',
                  body: `${retryCount} retr${retryCount === 1 ? 'y' : 'ies'} recorded${live.state === 'running' ? ' so far' : ''}.`,
                }
              : null

  // A run's own page opens the failed step, which carries the same error.
  const shown =
    page &&
    (tab !== 'timeline' ||
      (notice?.tone === 'danger' && audit?.nodes?.[failedNodes[0]]?.error))
      ? null
      : notice

  return (
    <>
      <ReviewPanel />
      {shown && (
        <div className="run-notice" data-tone={shown.tone} role="status">
          <div className="font-medium">{shown.title}</div>
          <div>{shown.body}</div>
        </div>
      )}

      {tab === 'timeline' &&
        (isWatching ? (
          <>
            <RunTimeline live={live} audit={audit} openFailed={page} />
            <DecisionHistory />
          </>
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

/** What the step reported when it failed, in its own words. */
function failureText(events: WFEvent[], step: string) {
  const text = events.findLast(
    (e) => e.type === 'Failure' && e.nodeId === step,
  )?.payload?.error
  return typeof text === 'string' && text ? text : undefined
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

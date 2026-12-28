import { useId, useRef, useState } from 'react'

import { limitMessage } from '../core/budget'
import { workflowLabel } from '../core/labels'
import { useNow } from '../core/now'
import { headline, stepsDone } from '../core/runSteps'
import { useKeptScroll } from '../kept'
import { useLive } from '../liveStore'
import type { ActivityView } from '../sessions'
import { useChangedSinceRun, useStoppedRun } from '../stoppedRun'
import { useWorkspace } from '../store'
import { useWatchedRun } from '../watchedRun'
import { HistoryTable } from './HistoryTable'
import { MetricsPanel } from './MetricsPanel'
import { RaiseLimit, StepRecovery } from './Recovery'
import { DecisionHistory, ReviewPanel } from './ReviewPanel'
import { RunControls } from './RunControls'
import { RunHeading, RunTimeline } from './RunDetail'
import { RunLog } from './RunLog'
import { RunMark } from './RunMark'
import { when } from './eval/shared'
import { SinceItWorked } from './SinceItWorked'
import { Icon } from './Icon'

const activityViews: ActivityView[] = ['timeline', 'logs', 'metrics', 'history']

// How the run goes. Closed it is one line, which opens the rest. It never opens,
// grows or changes tab by itself, and what a run asks of a person is beside the
// canvas (ReviewPanel). Keep the toggle mounted so collapsing activity leaves
// keyboard focus on the same control. The run views only mount when it is open.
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
  page?: {
    onBack?: () => void
    backLabel?: string
    /** Goes to the canvas, on that step. */
    onShowStep: (id: string) => void
  }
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
  const run = useLive((s) => s.activeTabId)
  const documentId = useWorkspace((s) => s.activeDocumentId)
  // Each view of each run keeps its place. A running log stays at its end.
  const place = collapsed
    ? ''
    : `${tab === 'history' ? documentId : run} ${tab}`
  const scroll = useKeptScroll<HTMLDivElement>(
    place,
    tab === 'logs' && state === 'running',
  )
  const started = state !== 'idle'
  // Said once for each state, not at every second of it.
  const says = useLive((s) =>
    s.live.state === 'running' ? 'Running' : headline(s.live, 0),
  )

  return (
    <section
      className="run-monitor flex h-full flex-col border-t border-neutral-200 bg-white"
      aria-label="Run activity"
    >
      {page && (
        <>
          <RunHeading onBack={page.onBack} backLabel={page.backLabel} />
          <ReviewPanel />
        </>
      )}
      <span className="sr-only" role="status">
        {started && says}
      </span>
      <header className="activity-dock-header">
          <h2 className={onToggleCollapsed ? undefined : 'sr-only'}>
            {onToggleCollapsed ? (
              <button
                ref={toggleRef}
                type="button"
                className="activity-dock-toggle"
                onClick={onToggleCollapsed}
                aria-expanded={!collapsed}
                aria-controls={contentId}
              >
                {started ? (
                  <RunState />
                ) : (
                  <>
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
                  </>
                )}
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
          {!collapsed && (
            <div
              className="segmented"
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
        {started && !page && tab !== 'history' && !collapsed && <RunUsage />}
        {started && !page && (collapsed || tab !== 'history') && (
          <RunControls brief={collapsed} />
        )}
        {collapsed && !started && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              onToggleCollapsed?.()
              setTab('history')
              toggleRef.current?.focus()
            }}
          >
            <Icon name="history" />
            History
          </button>
        )}
        {!collapsed && onToggleMaximize && (
            <button
              type="button"
              className="icon-button"
              onClick={onToggleMaximize}
              aria-label={
                maximized ? 'Restore panel height' : 'Expand run activity'
              }
              title={maximized ? 'Restore panel height' : 'Expand run activity'}
            >
              <Icon name="expand" />
            </button>
        )}
      </header>
      <div
        key={place}
        {...scroll}
        id={contentId}
        hidden={collapsed}
        className="activity-content min-h-0 flex-1 overflow-auto text-xs text-neutral-600"
      >
        {!collapsed && (
          <div className="view-in">
            <ActivityContent
              tab={tab}
              page={page !== undefined}
              onShowStep={page?.onShowStep}
            />
          </div>
        )}
      </div>
    </section>
  )
}

/** How the run on screen goes, or how it ended. */
function RunState() {
  const live = useLive((s) => s.live)
  const recorded = useLive((s) => Boolean(s.recorded))
  const now = useNow(live.state === 'running', 1000)
  return (
    <>
      <span className="sr-only">Run activity:</span>{' '}
      <RunMark state={live.state} />
      {recorded && 'Recorded run: '}
      {headline(live, now)}{' '}
      {(live.state === 'running' || live.state === 'paused') && (
        <small>
          {stepsDone(live)} of {Object.keys(live.nodes).length} steps
        </small>
      )}
    </>
  )
}

/** Says that what is on screen happened before, and what makes a real run. */
function RecordedNote() {
  const at = useLive((s) => s.recorded?.at)
  const model = useLive(
    (s) => s.tabs.find((tab) => tab.id === s.activeTabId)?.requestedModel?.model,
  )
  if (!at) return null
  return (
    <div className="run-notice" data-tone="info">
      <strong>This is a recording. Nothing runs now.</strong>
      <div>
        It ran on {when(at)}
        {model && ` with ${model.split('/').at(-1)}`}. To run the workflow yourself, set up a
        model and select Run.
      </div>
    </div>
  )
}

/** What the run on screen took so far. */
function RunUsage() {
  const { totalCostUsd, totalTokens, savedCostUsd } = useLive((s) => s.live)
  return (
    <dl className="run-usage" aria-label="Run usage">
      <div>
        <dt>Cost</dt>
        <dd>${totalCostUsd.toFixed(4)}</dd>
      </div>
      <div>
        <dt>Tokens</dt>
        <dd>{totalTokens}</dd>
      </div>
      {savedCostUsd > 0 && (
        <div>
          <dt>Saved</dt>
          <dd>${savedCostUsd.toFixed(4)}</dd>
        </div>
      )}
    </dl>
  )
}

function ActivityContent({
  tab,
  page,
  onShowStep,
}: {
  tab: ActivityView
  page: boolean
  onShowStep?: (id: string) => void
}) {
  const nodes = useWorkspace((s) => s.nodes)
  const live = useLive((s) => s.live)
  const audit = useLive((s) => s.audit)
  const lost = useLive((s) => s.lost)
  // It is being read, or its first event is on the way.
  const opening = useLive((s) => s.activeTabId !== null && s.live.state === 'idle')
  const ofThisWorkflow = useWatchedRun()
  const runNodes = audit?.workflow.nodes ?? nodes.map((n) => n.data.node)
  const isWatching = live.state !== 'idle'
  const failedNodes = Object.values(live.nodes).filter(
    (n) => n.status === 'failed',
  )
  const rejected = failedNodes.find((n) => n.rejected)
  const { limit } = useStoppedRun()
  const changed = useChangedSinceRun()
  const lastOfLimit = live.events.findLast((e) =>
    ['BudgetWarning', 'BudgetRaised'].includes(e.type),
  )
  const budgetWarning = lastOfLimit?.type === 'BudgetWarning' ? lastOfLimit : undefined
  const retryCount = live.events.filter((e) => e.type === 'Retry').length
  const notice =
    live.state === 'cancelled'
      ? {
          tone: 'neutral',
          title: 'Run cancelled',
          body: 'Open a completed step to inspect its output, or resume this run.',
        }
      : limit
        ? {
            tone: 'warning',
            title: 'The run stopped at its limit',
            body: limitMessage(limit),
          }
        : rejected
          ? {
              tone: 'neutral',
              title: `Stopped at ${workflowLabel(rejected.id)}`,
              body: `${rejected.error?.replace(/[.\s]+$/, '')}. The step changed nothing. Re-run asks for your review again.`,
            }
        : failedNodes.length > 0
          ? {
              tone: 'danger',
              title: `${failedNodes.map((n) => workflowLabel(n.id)).join(', ')} failed`,
              body:
                failedNodes[0].error ||
                'Select the step below to see what happened. Logs has every recorded event.',
            }
          : budgetWarning
            ? {
                tone: 'warning',
                title: budgetWarning.payload?.dimension
                  ? 'The last steps passed the limit'
                  : 'Close to the limit',
                body: budgetWarning.payload?.dimension
                  ? `This run went over its ${budgetWarning.payload.dimension} limit in its last steps. They were paid for, so their results are kept.`
                  : 'This run used 80% of one of its limits.',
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

  // How it went is on the first tab. A run's own page opens the failed step
  // there, which carries the same error.
  const shown =
    tab !== 'timeline' ||
    (page &&
      (notice?.tone === 'danger' || rejected) &&
      audit?.nodes?.[failedNodes[0]?.id]?.error)
      ? null
      : notice

  return (
    <>
      {tab !== 'history' && <RecordedNote />}
      {lost && (
        <div className="run-notice" data-tone="warning" role="status">
          <strong>The connection to the server was lost</strong>
          <div>This is the run as it was then. WEE keeps trying to go back to it.</div>
        </div>
      )}
      {shown && (
        <div className="run-notice" data-tone={shown.tone} role="status">
          <strong>{shown.title}</strong>
          <div>{shown.body}</div>
          {limit && !changed ? (
            <RaiseLimit key={limit.limit} limit={limit} />
          ) : (
            (shown.tone === 'danger' || changed) && <StepRecovery stepId={failedNodes[0].id} />
          )}
        </div>
      )}

      {tab === 'timeline' &&
        (isWatching ? (
          <>
            {live.state === 'failed' && !rejected && audit && (
              <SinceItWorked key={audit.executionId} audit={audit} />
            )}
            <RunTimeline live={live} audit={audit} openFailed={page} />
            <DecisionHistory />
          </>
        ) : opening ? (
          <p className="activity-empty" role="status">
            Opening the run…
          </p>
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
            <RunLog
              key={audit?.executionId}
              live={live}
              nodes={runNodes}
              onShowStep={ofThisWorkflow ? onShowStep : undefined}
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

      {tab === 'history' && <HistoryTable page={page} />}
    </>
  )
}

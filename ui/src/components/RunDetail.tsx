import { useEffect, useRef, useState } from 'react'

import type { Audit } from '../core/audit'
import { duration, exactMoney } from '../core/chartData'
import { useEscape } from '../core/keyboard'
import { workflowLabel } from '../core/labels'
import type { LiveState } from '../core/live'
import { runSteps, type StepSpan } from '../core/runSteps'
import { signal } from '../core/status'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { ArtifactViewer } from './ArtifactViewer'
import { BackLink } from './BackLink'
import { RunControls } from './RunControls'

const count = new Intl.NumberFormat()
const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})

/** Ticks while a run is in flight, so its times keep growing between events. */
function useNow(running: boolean, every: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    const id = setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(id)
  }, [running, every])
  return now
}

const axisTime = (ms: number) =>
  ms < 1000 ? `${Math.round(ms)} ms` : duration(ms)

/** A step still pending when the run is over was skipped or never reached. */
const result = (step: StepSpan, live: LiveState) =>
  step.status === 'pending' && live.endedAt
    ? 'not run'
    : signal(step.status).label

function headline(live: LiveState, ms: number) {
  const failed = Object.values(live.nodes).find((n) => n.status === 'failed')
  switch (live.state) {
    case 'succeeded':
      return `Succeeded in ${duration(ms)}`
    case 'failed':
      return failed ? `Failed at ${workflowLabel(failed.id)}` : 'Failed'
    case 'paused':
      return 'Waiting for your review'
    case 'cancelled':
      return `Cancelled after ${duration(ms)}`
    default:
      return `Running for ${duration(ms)}`
  }
}

/** The top of a run's own page: how it ended, then what it was and what it took. */
export function RunHeading({
  onBack,
  backLabel,
}: {
  onBack?: () => void
  backLabel?: string
}) {
  const live = useLive((s) => s.live)
  const audit = useLive((s) => s.audit)
  const now = useNow(live.state === 'running', 1000)
  if (live.state === 'idle') return null

  const ms = (live.endedAt ?? now) - (live.startedAt ?? now)
  const nodes = Object.values(live.nodes)
  const waited = runSteps(live, audit?.workflow.nodes ?? [], now).steps
    .flatMap((step) => step.waits)
    .reduce((sum, wait) => sum + wait.width * ms, 0)
  const done = nodes.filter((n) =>
    ['succeeded', 'cached'].includes(n.status),
  ).length
  const version = live.version ?? audit?.workflow.version
  return (
    <header className="run-heading">
      {onBack && (
        <BackLink onBack={onBack}>{backLabel ?? 'Back'}</BackLink>
      )}
      <div>
        <h2 data-state={live.state}>{headline(live, ms)}</h2>
        <RunControls />
      </div>
      <p>
        {[
          `${workflowLabel(live.workflow || audit?.workflow.id || 'Run')}${version ? ` ${version}` : ''}`,
          live.startedAt && dateTime.format(live.startedAt),
          live.state === 'failed' && `ran for ${duration(ms)}`,
          waited >= 1000 && `${duration(waited)} waiting for review`,
          `${done} of ${(audit?.workflow.nodes ?? nodes).length} steps done`,
          exactMoney(live.totalCostUsd),
          `${count.format(live.totalTokens)} tokens`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
    </header>
  )
}

/** Every step on the run's own time. Choosing one shows what it produced, and
 *  the arrow keys then walk from step to step. */
export function RunTimeline({
  live,
  audit,
  openFailed = false,
}: {
  live: LiveState
  audit: Audit | null
  /** Starts with the failed step open, so its error is the first thing read. */
  openFailed?: boolean
}) {
  const canvasNodes = useWorkspace((s) => s.nodes)
  const selectNode = useWorkspace((s) => s.selectNode)
  const now = useNow(live.state === 'running', 250)
  const [chosen, setChosen] = useState<{ run?: string; step?: string } | null>(null)
  const list = useRef<HTMLOListElement>(null)
  const nodes = audit?.workflow.nodes ?? canvasNodes.map((n) => n.data.node)
  const { ms, steps } = runSteps(live, nodes, now)
  const open =
    chosen?.run === audit?.executionId
      ? chosen?.step
      : openFailed
        ? steps.find((s) => s.status === 'failed')?.id
        : undefined
  const step = audit ? steps.find(({ id }) => id === open) : undefined

  function close() {
    // Focus first: arriving on a step while one is open would open it again.
    list.current?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus()
    setChosen({ run: audit?.executionId })
  }
  useEscape(step !== undefined, close)

  if (steps.length === 0)
    return <p className="token-muted">No steps recorded for this workflow.</p>

  const waited = steps.some(({ waits }) => waits.length > 0)
  return (
    <div className="run-timeline" data-open={step !== undefined}>
      <div>
        <p className="run-key">
          <i data-kind="ai" /> AI
          <i data-kind="tool" /> Tool
          {waited && (
            <>
              <i data-kind="wait" /> Waiting for approval
            </>
          )}
          <span>Select a step to see its output.</span>
        </p>
        <div className="run-axis" aria-hidden="true">
          <span>0s</span>
          <span>{axisTime(ms / 2)}</span>
          <span>{axisTime(ms)}</span>
        </div>
        <ol ref={list} data-arrows="y">
          {steps.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                title={s.id}
                aria-label={`${s.id}, ${result(s, live)}${s.ms === undefined ? '' : `, ${duration(s.ms)}`}`}
                aria-expanded={audit ? s.id === step?.id : undefined}
                onClick={() => {
                  if (!audit) selectNode(s.id)
                  else if (s.id === step?.id) close()
                  else setChosen({ run: audit.executionId, step: s.id })
                }}
                onFocus={() => {
                  if (step && audit)
                    setChosen({ run: audit.executionId, step: s.id })
                }}
              >
                <span>{workflowLabel(s.id)}</span>
                <Track step={s} />
                <span data-status={s.status}>
                  {s.status === 'succeeded' && s.ms !== undefined
                    ? duration(s.ms)
                    : result(s, live)}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </div>
      {step && audit && <StepOutput
          step={step}
          result={result(step, live)}
          audit={audit}
          onClose={close}
        />}
    </div>
  )
}

function Track({ step }: { step: StepSpan }) {
  return (
    <span className="run-track" aria-hidden="true">
      {step.ms !== undefined && (
        <i
          data-kind={step.status === 'failed' ? 'fail' : step.kind}
          data-running={step.status === 'running'}
          style={{ left: `${step.left * 100}%`, width: `${step.width * 100}%` }}
        />
      )}
      {step.waits.map((wait) => (
        <i
          key={wait.left}
          data-kind="wait"
          style={{ left: `${wait.left * 100}%`, width: `${wait.width * 100}%` }}
        />
      ))}
    </span>
  )
}

function StepOutput({
  step,
  result,
  audit,
  onClose,
}: {
  step: StepSpan
  result: string
  audit: Audit
  onClose: () => void
}) {
  const record = audit.nodes?.[step.id]
  return (
    <section className="run-output" aria-label="Recorded step output">
      <header>
        <h3>{workflowLabel(step.id)}</h3>
        <button
          type="button"
          className="dialog-close"
          aria-label="Close output"
          title="Close output (Esc)"
          onClick={onClose}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </header>
      <dl className="eval-facts">
        <div>
          <dt>Result</dt>
          <dd>{workflowLabel(result)}</dd>
        </div>
        {step.ms !== undefined && (
          <div>
            <dt>Time</dt>
            <dd>{duration(step.ms)}</dd>
          </div>
        )}
        {step.kind === 'ai' && record && (
          <>
            <div>
              <dt>AI cost</dt>
              <dd>{exactMoney(record.costUsd ?? 0)}</dd>
            </div>
            <div>
              <dt>Tokens</dt>
              <dd>{count.format(record.tokens ?? 0)}</dd>
            </div>
          </>
        )}
      </dl>
      {record?.error && <pre className="run-error">{record.error}</pre>}
      {record?.hash ? (
        <ArtifactViewer record={record} />
      ) : (
        !record?.error && (
          <p className="token-muted">No output was recorded for this step.</p>
        )
      )}
    </section>
  )
}

import { useRef } from 'react'

import type { Audit } from '../core/audit'
import { duration, exactMoney } from '../core/chartData'
import { useEscape } from '../core/keyboard'
import { inputLabel, workflowLabel } from '../core/labels'
import type { LiveState } from '../core/live'
import { useNow } from '../core/now'
import { headline, runSteps, stepsDone, type StepSpan } from '../core/runSteps'
import { signal } from '../core/status'
import { useKept } from '../kept'
import { useLive } from '../liveStore'
import { useWorkflowName, useWorkspace } from '../store'
import { searchModelsOf, searchUses } from '../core/searchModels'
import { searchOf } from '../core/searchRecord'
import { refOf } from '../modelSelection'
import { ArtifactViewer } from './ArtifactViewer'
import { BackLink } from './BackLink'
import { Breakable } from './Breakable'
import { Icon } from './Icon'
import { StepRecovery } from './Recovery'
import { RunControls } from './RunControls'
import { SearchDetails } from './SearchDetails'
import { StepWriting } from './StepWriting'

const count = new Intl.NumberFormat()
const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})

const axisTime = (ms: number) =>
  ms < 1000 ? `${Math.round(ms)} ms` : duration(ms)

/** A step still pending when the run is over was skipped or never reached. */
const result = (step: StepSpan, live: LiveState) =>
  step.status === 'pending' && live.endedAt
    ? 'not run'
    : live.nodes[step.id]?.rejected
      ? 'rejected'
      : signal(step.status).label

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
  const nameOf = useWorkflowName()
  if (live.state === 'idle') return null

  const ms = (live.endedAt ?? now) - (live.startedAt ?? now)
  const nodes = Object.values(live.nodes)
  const waited = runSteps(live, audit?.workflow.nodes ?? [], now).steps
    .flatMap((step) => step.waits)
    .reduce((sum, wait) => sum + wait.width * ms, 0)
  const version = live.version ?? audit?.workflow.version
  return (
    <header className="run-heading">
      {onBack && (
        <BackLink onBack={onBack}>{backLabel ?? 'Back'}</BackLink>
      )}
      <div>
        <h2 data-state={live.state}>{headline(live, now)}</h2>
        <RunControls />
      </div>
      <p>
        {[
          `${nameOf(live.workflow || audit?.workflow.id || 'Run')}${version ? ` ${version}` : ''}`,
          live.startedAt && dateTime.format(live.startedAt),
          live.state === 'failed' && `ran for ${duration(ms)}`,
          waited >= 1000 && `${duration(waited)} waiting for review`,
          !audit?.stepTest &&
            `${stepsDone(live)} of ${(audit?.workflow.nodes ?? nodes).length} steps ${live.state === 'succeeded' ? 'ran' : 'done'}`,
          exactMoney(live.totalCostUsd),
          `${count.format(live.totalTokens)} tokens`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {audit?.stepTest && (
        <p>
          A test of {workflowLabel(audit.stepTest.step)} alone.
          {audit.stepTest.source &&
            ` The results of the steps before it come from the run ${audit.stepTest.source}.`}
        </p>
      )}
      {audit && (
        <dl className="run-facts">
          {runFacts(audit).map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>
                <Breakable text={value} />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </header>
  )
}

/** What the run was given: its inputs, and the models that it called. */
function runFacts({ inputs = {}, workflow, workers = {} }: Audit): [string, string][] {
  const searches = searchModelsOf(workflow.nodes)
  const asked = (name: string) => searches.find((s) => s.input === name)
  const steps = new Map<string, string[]>()
  for (const { id, worker } of workflow.nodes) {
    const model = refOf(worker ? workers[worker]?.model : undefined)
    if (model) steps.set(model, [...(steps.get(model) ?? []), workflowLabel(id)])
  }
  return [
    ...Object.entries(inputs)
      .filter(([name]) => !asked(name))
      .map(([name, value]): [string, string] => [inputLabel(name), value || 'Not given']),
    ...[...steps].map(([model, names]): [string, string] => [
      steps.size === 1 ? 'AI steps' : names.join(', '),
      model,
    ]),
    ...searches.map(({ use, input, model }): [string, string] => [
      searchUses[use].label,
      model ?? (inputs[input ?? ''] || searchUses[use].off),
    ]),
  ]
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
  // Unset until the person opens or closes a step of this run.
  const [chosen, setChosen] = useKept<string | null | undefined>(
    `step ${live.executionId}`,
    undefined,
  )
  const list = useRef<HTMLOListElement>(null)
  const pressing = useRef(false)
  const nodes = audit?.workflow.nodes ?? canvasNodes.map((n) => n.data.node)
  const { ms, steps } = runSteps(live, nodes, now)
  const open =
    chosen === undefined && openFailed
      ? steps.find((s) => s.status === 'failed')?.id
      : chosen
  const step = audit ? steps.find(({ id }) => id === open) : undefined

  function close() {
    // Focus first: arriving on a step while one is open would open it again.
    list.current?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus()
    setChosen(null)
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
              <i data-kind="wait" /> Waiting for review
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
                  pressing.current = false
                  if (!audit) selectNode(s.id)
                  else if (s.id === step?.id) close()
                  else setChosen(s.id)
                }}
                onPointerDown={() => (pressing.current = true)}
                onFocus={() => {
                  // A press focuses first and clicks after: the click decides.
                  if (step && audit && !pressing.current)
                    setChosen(s.id)
                  pressing.current = false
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
          error={live.nodes[step.id]?.error}
          audit={audit}
          onClose={close}
        />}
    </div>
  )
}

function Track({ step }: { step: StepSpan }) {
  return (
    <span className="run-track" aria-hidden="true">
      {step.turns.map((turn, i) => {
        const last = i === step.turns.length - 1
        return (
          <i
            key={turn.left}
            data-kind={last && step.status === 'failed' ? 'fail' : step.kind}
            data-running={last && step.status === 'running'}
            style={{ left: `${turn.left * 100}%`, width: `${turn.width * 100}%` }}
          />
        )
      })}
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
  error: reported,
  audit,
  onClose,
}: {
  step: StepSpan
  result: string
  error?: string
  audit: Audit
  onClose: () => void
}) {
  const record = audit.nodes?.[step.id]
  const error = reported ?? record?.error
  const searched = searchOf(audit.events, step.id)
  return (
    <section className="run-output" aria-label="Recorded step output">
      <header>
        <div>
          <h3>{workflowLabel(step.id)}</h3>
          <p>
            {[
              workflowLabel(result),
              step.ms !== undefined && duration(step.ms),
              step.kind === 'ai' && record && exactMoney(record.costUsd ?? 0),
              step.kind === 'ai' &&
                record &&
                `${count.format(record.tokens ?? 0)} tokens`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <button
          type="button"
          className="dialog-close"
          aria-label="Close output"
          title="Close output (Esc)"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </header>
      {error && <pre className="run-error">{error}</pre>}
      <StepRecovery stepId={step.id} />
      {step.kind === 'ai' && <StepWriting stepId={step.id} />}
      {searched && <SearchDetails search={searched} />}
      {record?.hash ? (
        <ArtifactViewer record={record} name={step.id} step={step.id} />
      ) : (
        !error &&
        step.status !== 'running' && (
          <p className="token-muted">No output was recorded for this step.</p>
        )
      )}
    </section>
  )
}

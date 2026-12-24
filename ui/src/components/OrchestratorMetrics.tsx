import { useState } from 'react'
import type { ExecutionSummary } from '../core/audit'
import {
  duration,
  foldRest,
  median,
  money,
  percent,
  sum,
  tally,
  type FlowLink,
} from '../core/chartData'
import { workflowLabel } from '../core/labels'
import { Bars, Flow, Legend, type FlowNode } from './charts'

const dateTime = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})
const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

const maxRuns = 30
const maxTiles = 6
const maxNodes = 6
const maxSteps = 4

const measures = {
  runs: { name: 'Runs', of: () => 1, format: String },
  spend: {
    name: 'AI spend',
    of: (run: ExecutionSummary) => run.spentCostUsd,
    format: money,
  },
  time: {
    name: 'Working time',
    of: workingMs,
    format: duration,
  },
}

const times = [
  {
    label: 'AI steps',
    phrase: 'in AI steps',
    kind: 'ai',
    of: (run: ExecutionSummary) => run.aiMs ?? 0,
  },
  {
    label: 'Tools',
    phrase: 'in tools',
    kind: 'tool',
    of: (run: ExecutionSummary) => run.toolMs ?? 0,
  },
  {
    label: 'Waiting for approval',
    phrase: 'waiting for approval',
    kind: 'wait',
    of: (run: ExecutionSummary) => run.waitMs ?? 0,
  },
] as const

type Kind = 'ok' | 'fail' | 'ai' | 'tool' | 'wait' | 'none'

// OrchestratorMetrics says whether the last finished runs worked, why the others
// failed, what they cost and how each workflow does (REQ-UI-44). Each chart
// leads with what it shows, and gray is left to what needs no attention.
export function OrchestratorMetrics({
  runs,
  loading,
  error,
  titleOf,
  onOpenRun,
}: {
  /** Newest first. */
  runs: ExecutionSummary[]
  loading: boolean
  error: string | null
  titleOf: (run: ExecutionSummary) => string
  onOpenRun: (id: string) => void
}) {
  const [selected, setSelected] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [measure, setMeasure] = useState<keyof typeof measures>('runs')

  if (error)
    return (
      <p className="orchestrator-empty">
        Run metrics are unavailable. Refresh from Recent runs to try again.
      </p>
    )
  if (loading)
    return (
      <p className="orchestrator-empty" role="status">
        Loading run metrics…
      </p>
    )
  if (runs.length === 0)
    return (
      <div className="orchestrator-empty">
        <strong>No runs yet</strong>
        <p>
          Run a workflow to see if it works, why it fails, what it costs and
          where its time goes.
        </p>
      </div>
    )

  const finished = runs
    .filter((run) => run.state !== 'running' && run.state !== 'paused')
    .slice(0, maxRuns)
    .reverse()
  const byWorkflow = new Map<string, ExecutionSummary[]>()
  for (const run of finished) {
    const title = titleOf(run)
    byWorkflow.set(title, [...(byWorkflow.get(title) ?? []), run])
  }
  const workflows = [...byWorkflow].sort((a, b) => b[1].length - a[1].length)
  const workflow = byWorkflow.has(selected) ? selected : ''
  const select = (title: string) => setSelected(workflow === title ? '' : title)

  const inScope = (run: ExecutionSummary) =>
    !workflow || titleOf(run) === workflow
  const running = runs.filter((r) => r.state === 'running' && inScope(r)).length
  const waiting = runs.filter((r) => r.state === 'paused' && inScope(r)).length
  const shown = finished.filter(inScope)
  const succeeded = shown.filter(isSuccess).length
  const failed = shown.filter((run) => run.state === 'failed')

  const spend = sum(shown, (run) => run.spentCostUsd)
  const work = sum(shown, workingMs)
  const failedShares = [
    spend > 0 &&
      `${percent(sum(failed, (run) => run.spentCostUsd) / spend)} of the money`,
    work > 0 && `${percent(sum(failed, workingMs) / work)} of the working time`,
  ].filter(Boolean)

  const costs = foldRest(
    tally(
      shown.flatMap((run) =>
        Object.entries(run.stepCostUsd ?? {}).map(
          ([step, cost]): [string, number] => [workflowLabel(step), cost],
        ),
      ),
    ),
    maxSteps,
    'Other steps',
  )
  const totalCost = sum(costs, ([, cost]) => cost)
  const time = times.map((part) => ({ ...part, total: sum(shown, part.of) }))
  const totalTime = sum(time, ({ total }) => total)
  const longest = time.reduce((a, b) => (b.total > a.total ? b : a))
  const flow = flowOf(finished, titleOf, measures[measure].of)

  return (
    <div className="run-charts">
      <header className="run-hero">
        <div>
          {shown.length > 1 && (
            <p className="run-figure">
              {Math.round((succeeded / shown.length) * 100)}
              <span>%</span>
            </p>
          )}
          <h3 className="run-charts-answer">
            {shown.length === 0
              ? 'No finished runs yet'
              : shown.length === 1
                ? `The last run ${isSuccess(shown[0]) ? 'succeeded' : 'did not succeed'}`
                : `${succeeded} of the last ${shown.length} runs succeeded`}
          </h3>
          <p>
            {workflow && `${workflow} only. `}
            {failed.length > 0 &&
              failedShares.length > 0 &&
              `${failed.length === 1 ? 'The one that failed' : `The ${failed.length} that failed`} used ${failedShares.join(' and ')}.`}
          </p>
        </div>
        {shown.length > 1 && (
          <RunBars
            label="Result of each run, oldest first"
            runs={shown}
            titleOf={titleOf}
            onOpenRun={onOpenRun}
          />
        )}
        <ul className="run-now">
          {running > 0 && <li data-state="running">{running} running</li>}
          {waiting > 0 && (
            <li data-state="paused">{waiting} waiting for approval</li>
          )}
          {workflow && (
            <li>
              <button className="btn" type="button" onClick={() => setSelected('')}>
                Show every workflow
              </button>
            </li>
          )}
        </ul>
      </header>

      {finished.length > 0 && (
        <>
          <section aria-label="From workflow to result" className="run-card">
            <div className="run-charts-heading">
              <h3>{failureStory(finished)}</h3>
              <div className="segmented" role="group" aria-label="Measure by" data-arrows="x">
                {(Object.keys(measures) as (keyof typeof measures)[]).map(
                  (name) => (
                    <button
                      key={name}
                      type="button"
                      aria-pressed={measure === name}
                      onClick={() => setMeasure(name)}
                    >
                      {measures[name].name}
                    </button>
                  ),
                )}
              </div>
            </div>
            {flow.workflows.length > 0 ? (
              <Flow
                label={`${measures[measure].name} by workflow, result and cause`}
                sources={flow.workflows.map(
                  (node): FlowNode =>
                    byWorkflow.has(node.label)
                      ? {
                          ...node,
                          selected: workflow === node.label,
                          onSelect: () => select(node.label),
                        }
                      : node,
                )}
                outcomes={flow.outcomes}
                links={flow.links}
                active={workflow ? flow.idOf(workflow) : undefined}
                format={measures[measure].format}
              />
            ) : (
              <p>
                {measure === 'spend'
                  ? 'These runs cost nothing.'
                  : 'No working time was recorded.'}
              </p>
            )}
            {flow.reasons.length > 0 && (
              <div className="run-reasons">
                <h4 id="run-reasons-title">Why runs fail</h4>
                <Bars
                  labelledBy="run-reasons-title"
                  rows={flow.reasons.map(({ label, value }) => ({
                    label,
                    amount: value,
                    value: measures[measure].format(value),
                    kind: 'fail',
                  }))}
                />
              </div>
            )}
          </section>

          <div className="run-cells" data-row="totals">
            <section aria-labelledby="run-spend-title">
              <h3 id="run-spend-title">AI spend</h3>
              <p className="run-figure">
                {money(succeeded > 0 ? spend / succeeded : spend)}
                <small>
                  {succeeded > 0 ? ' per successful run' : ' and no run succeeded'}
                </small>
              </p>
              <p>
                {spend === 0
                  ? 'These runs cost nothing.'
                  : `${money(spend)} in total, failed runs included`}
              </p>
              {spend > 0 && (
                <RunBars
                  label="AI spend of each run, oldest first"
                  runs={shown}
                  titleOf={titleOf}
                  parts={(run) => [['ai', run.spentCostUsd]]}
                  onOpenRun={onOpenRun}
                />
              )}
            </section>
            <section aria-labelledby="run-steps-title">
              <h3 id="run-steps-title">AI spend by step</h3>
              {costs.length > 0 ? (
                <>
                  <p className="run-figure">
                    {percent(costs[0][1] / totalCost)}
                    <small> goes to {costs[0][0]}</small>
                  </p>
                  <Bars
                    rows={costs.map(([label, amount]) => ({
                      label,
                      amount,
                      value: money(amount),
                      kind: 'ai',
                    }))}
                  />
                </>
              ) : (
                <p>No AI step has cost anything.</p>
              )}
            </section>
            <section aria-labelledby="run-time-title">
              <h3 id="run-time-title">Time</h3>
              {totalTime > 0 ? (
                <>
                  <p className="run-figure">
                    {percent(longest.total / totalTime)}
                    <small> {longest.phrase}</small>
                  </p>
                  <p>{duration(totalTime)} in total</p>
                  <div className="run-split" aria-hidden="true">
                    {time
                      .filter(({ total }) => total > 0)
                      .map(({ kind, total }) => (
                        <i key={kind} data-kind={kind} style={{ flexGrow: total / totalTime }} />
                      ))}
                  </div>
                  <Legend
                    rows={time
                      .filter(({ total }) => total > 0)
                      .map(({ label, kind, total }) => ({
                        label,
                        kind,
                        value: `${duration(total)} · ${percent(total / totalTime)}`,
                      }))}
                  />
                  <RunBars
                    label="Time of each run, oldest first"
                    runs={shown}
                    titleOf={titleOf}
                    parts={(run) => times.map(({ kind, of }) => [kind, of(run)])}
                    onOpenRun={onOpenRun}
                  />
                </>
              ) : (
                <p>Not recorded</p>
              )}
            </section>
          </div>

          <section aria-label="Each workflow" className="run-card">
            <div className="run-charts-heading">
              <h3>{workflowStory(workflows)}</h3>
              <p className="run-key">
                <i data-kind="ok" /> Succeeded, above the line
                <i data-kind="fail" /> Failed, below it
              </p>
            </div>
            <ul className="run-workflows">
              {(showAll ? workflows : workflows.slice(0, maxTiles)).map(
                ([title, own]) => (
                  <li key={title} data-dimmed={Boolean(workflow) && workflow !== title}>
                    <h4>
                      <button
                        type="button"
                        aria-pressed={workflow === title}
                        title={workflow === title ? 'Show every workflow' : `Show only ${title}`}
                        onClick={() => select(title)}
                      >
                        {title}
                      </button>
                    </h4>
                    <RunBars
                      label={`Runs of ${title}, oldest first`}
                      runs={own}
                      titleOf={titleOf}
                      onOpenRun={onOpenRun}
                    />
                    <p>
                      <strong>
                        {own.filter(isSuccess).length} of {own.length}
                      </strong>{' '}
                      succeeded
                    </p>
                    <p>{duration(median(own.map(workingMs)))} typical</p>
                    <p>{money(sum(own, (run) => run.spentCostUsd))}</p>
                  </li>
                ),
              )}
            </ul>
            {workflows.length > maxTiles && (
              <button
                type="button"
                className="run-more"
                onClick={() => setShowAll(!showAll)}
              >
                {showAll
                  ? 'Show fewer workflows'
                  : `Show ${workflows.length - maxTiles} more`}
              </button>
            )}
          </section>
        </>
      )}
    </div>
  )
}

/** One bar per run, in as many places as the charts can hold, so every chart has
 *  the same grid. Without `parts` it shows results: a run that failed goes below
 *  the line, so the result reads without color. Tab reaches the latest run and
 *  the arrows the others. */
function RunBars({
  label,
  runs,
  titleOf,
  parts,
  onOpenRun,
}: {
  label: string
  runs: ExecutionSummary[]
  titleOf: (run: ExecutionSummary) => string
  parts?: (run: ExecutionSummary) => [Kind, number][]
  onOpenRun: (id: string) => void
}) {
  const size = (run: ExecutionSummary) => sum(parts?.(run) ?? [], ([, value]) => value)
  const peak = Math.max(...runs.map(size), 1e-9)
  /** Too thin a part would only be noise on the bar. The details name it. */
  const drawn = (run: ExecutionSummary): [Kind, number][] => {
    const seen = parts?.(run).filter(([, value]) => value > peak * 0.03) ?? []
    const whole = sum(seen, ([, value]) => value)
    return seen.length > 0
      ? seen.map(([kind, value]) => [kind, value / whole])
      : [[parts ? 'none' : kindOf(run), 1]]
  }
  const first = dayOf(runs[0])
  const last = dayOf(runs[runs.length - 1])
  return (
    <div className="run-bars">
      <ol aria-label={label} data-arrows="x" data-results={!parts}>
        {runs.map((run, index) => {
          const details = [
            titleOf(run),
            run.state === 'failed'
              ? `Failed${run.failedStep ? ` at ${workflowLabel(run.failedStep)}` : ''}: ${reasonOf(run)}`
              : resultOf(run),
            `${duration(workingMs(run))}, ${money(run.spentCostUsd)}`,
            dateOf(run),
          ].filter(Boolean)
          return (
            <li key={run.id}>
              <button
                type="button"
                tabIndex={index === runs.length - 1 ? 0 : -1}
                aria-label={details.join('. ')}
                onClick={() => onOpenRun(run.id)}
              >
                <span
                  className="run-bar"
                  data-below={!parts && run.state === 'failed'}
                  style={{ height: parts && `${(size(run) / peak) * 100}%` }}
                >
                  {drawn(run).map(([kind, value]) => (
                    <i key={kind} data-kind={kind} style={{ flexGrow: value }} />
                  ))}
                </span>
                <span
                  className="run-tip"
                  data-side={index < maxRuns / 2 ? 'start' : 'end'}
                  aria-hidden="true"
                >
                  {details.map((text) => (
                    <span key={text}>{text}</span>
                  ))}
                </span>
              </button>
            </li>
          )
        })}
        {Array.from({ length: maxRuns - runs.length }, (_, index) => (
          <li key={index} aria-hidden="true" />
        ))}
      </ol>
      {first && <p>{last === first ? first : `${first} – ${last}`}</p>}
    </div>
  )
}

/** The reason behind most failures, when one stands out. */
function failureStory(runs: ExecutionSummary[]) {
  const failed = runs.filter((run) => run.state === 'failed')
  const reasons = tally(failed.map((run) => [reasonOf(run), 1]))
  if (reasons.length === 0)
    return runs.every(isSuccess) ? 'Every run succeeded' : 'No run failed'
  const [[reason, count], next] = reasons
  if (reasons.length === 1)
    return `${failed.length === 1 ? 'The one failure' : `All ${failed.length} failures`}: ${reason}`
  return count > next[1]
    ? `${count} of ${failed.length} failures: ${reason}`
    : `${failed.length} runs failed, for ${reasons.length} reasons`
}

/** The workflow that fails most, when one stands out. */
function workflowStory(workflows: [string, ExecutionSummary[]][]) {
  const [first, second] = workflows
    .map(([title, runs]) => ({
      title,
      runs: runs.length,
      failed: runs.filter((run) => run.state === 'failed').length,
    }))
    .sort((a, b) => b.failed - a.failed)
  return second && first.failed > second.failed
    ? `${first.title} fails most: ${first.failed} of ${first.runs} runs`
    : 'Each workflow'
}

/** Adds the runs up by workflow and by how they ended: a result, or for a failed
 *  run the reason. */
function flowOf(
  runs: ExecutionSummary[],
  titleOf: (run: ExecutionSummary) => string,
  measure: (run: ExecutionSummary) => number,
) {
  // Ranked by number of runs, so changing the measure keeps the order.
  const names = (labels: string[], other: string) => {
    const ranked = tally(labels.map((label) => [label, 1]))
    const kept = foldRest(ranked, maxNodes, other).map(([label]) => label)
    return {
      order: kept,
      of: (label: string) => (kept.includes(label) ? label : other),
    }
  }
  const titles = names(runs.map(titleOf), 'Other workflows')
  const causes = names(
    runs.filter((run) => run.state === 'failed').map(reasonOf),
    'Other reasons',
  )
  const totals = new Map<string, number>()
  const add = (id: string, value: number) =>
    totals.set(id, (totals.get(id) ?? 0) + value)
  for (const run of runs) {
    const value = measure(run)
    const title = titles.of(titleOf(run))
    const end =
      run.state === 'failed' ? `reason:${causes.of(reasonOf(run))}` : `result:${resultOf(run)}`
    add(`workflow:${title}`, value)
    add(end, value)
    add(`workflow:${title}>${end}`, value)
  }
  const nodes = (kind: string, labels: string[], tone?: FlowNode['tone']) =>
    labels
      .map(
        (label): FlowNode => ({
          id: `${kind}:${label}`,
          label,
          value: totals.get(`${kind}:${label}`) ?? 0,
          tone,
        }),
      )
      .filter(({ value }) => value > 0)
  const workflows = nodes('workflow', titles.order)
  const reasons = nodes('reason', causes.order, 'fail')
  const outcomes = [
    ...nodes('result', ['Succeeded'], 'ok'),
    ...nodes('result', ['Cancelled']),
    ...reasons,
  ]
  return {
    workflows,
    reasons,
    outcomes,
    idOf: (title: string) => `workflow:${titles.of(title)}`,
    links: outcomes.flatMap(({ id: to }) =>
      workflows.map(({ id: from }): FlowLink => ({
        from,
        to,
        value: totals.get(`${from}>${to}`) ?? 0,
      })),
    ),
  }
}

function isSuccess(run: ExecutionSummary) {
  return run.state === 'succeeded' || run.state === 'completed'
}

function kindOf(run: ExecutionSummary): Kind {
  if (isSuccess(run)) return 'ok'
  return run.state === 'failed' ? 'fail' : 'none'
}

function resultOf(run: ExecutionSummary) {
  if (isSuccess(run)) return 'Succeeded'
  return run.state === 'failed' ? 'Failed' : 'Cancelled'
}

function reasonOf(run: ExecutionSummary) {
  return run.failureReason ?? 'Other error'
}

/** Time spent working, so a run left waiting overnight does not dwarf the rest. */
function workingMs(run: ExecutionSummary) {
  return (run.aiMs ?? 0) + (run.toolMs ?? 0)
}

function dateOf(run: ExecutionSummary) {
  const date = new Date(run.startedAt ?? '')
  return Number.isNaN(date.getTime()) ? '' : dateTime.format(date)
}

function dayOf(run: ExecutionSummary) {
  const date = new Date(run.startedAt ?? '')
  return Number.isNaN(date.getTime()) ? '' : day.format(date)
}

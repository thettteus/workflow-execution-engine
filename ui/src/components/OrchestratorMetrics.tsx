import { useState, type CSSProperties } from 'react'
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
import { Donut, Flow, Legend, type FlowNode } from './charts'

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
  runs: { name: 'Runs', of: () => 1, total: 'runs', format: String },
  spend: {
    name: 'AI spend',
    of: (run: ExecutionSummary) => run.spentCostUsd,
    total: 'AI spend',
    format: money,
  },
  time: {
    name: 'Working time',
    of: workingMs,
    total: 'working time',
    format: duration,
  },
}

type Kind = 'ok' | 'fail' | 'ai' | 'tool' | 'wait' | 'none'

// OrchestratorMetrics follows the last finished runs from workflow to result
// and cause, then shows what they cost and how each workflow does (REQ-UI-44).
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
  const time = [
    { label: 'AI steps', kind: 'ai', of: (run: ExecutionSummary) => run.aiMs ?? 0 },
    { label: 'Tools', kind: 'tool', of: (run: ExecutionSummary) => run.toolMs ?? 0 },
    {
      label: 'Waiting for approval',
      kind: 'wait',
      of: (run: ExecutionSummary) => run.waitMs ?? 0,
    },
  ] as const
  const totalTime = sum(time.map(({ of }) => sum(shown, of)), (value) => value)
  const flow = flowOf(finished, titleOf, measures[measure].of)

  return (
    <div className="run-charts">
      <header>
        <div>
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
          <section aria-labelledby="run-flow-title">
            <div className="run-charts-heading">
              <h3 id="run-flow-title">From workflow to result</h3>
              <div className="run-measure" role="group" aria-label="Measure by" data-arrows="x">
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
            {flow.total > 0 ? (
              <Flow
                label={`${measures[measure].name} by workflow, result and cause`}
                columns={[
                  [
                    {
                      id: 'all',
                      label: measures[measure].total,
                      value: flow.total,
                    },
                  ],
                  flow.workflows.map(
                    (node): FlowNode =>
                      byWorkflow.has(node.label)
                        ? {
                            ...node,
                            selected: workflow === node.label,
                            onSelect: () => select(node.label),
                          }
                        : node,
                  ),
                  flow.results,
                  flow.reasons,
                ].filter((column) => column.length > 0)}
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
                <Legend
                  labelledBy="run-reasons-title"
                  rows={flow.reasons.map(({ label, value }) => ({
                    label,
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
              <p className="run-figure">{money(spend)}</p>
              <p>
                {spend === 0
                  ? 'These runs cost nothing.'
                  : succeeded === 0
                    ? 'No run succeeded yet.'
                    : `${money(spend / succeeded)} per successful run, failed runs included`}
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
                <Donut parts={costs} format={money} />
              ) : (
                <p>No AI step has cost anything.</p>
              )}
            </section>
            <section aria-labelledby="run-time-title">
              <h3 id="run-time-title">Time</h3>
              <p className="run-figure">
                {totalTime > 0 ? duration(totalTime) : 'Not recorded'}
              </p>
              {totalTime > 0 && (
                <>
                  <Legend
                    rows={time
                      .map(({ label, kind, of }) => ({
                        label,
                        kind,
                        total: sum(shown, of),
                      }))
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
                    parts={(run) => time.map(({ kind, of }) => [kind, of(run)])}
                    onOpenRun={onOpenRun}
                  />
                </>
              )}
            </section>
          </div>

          <section aria-labelledby="run-workflows-title" className="run-each">
            <div className="run-charts-heading">
              <h3 id="run-workflows-title">Each workflow</h3>
              <p className="run-key">
                <i data-kind="ok" /> Succeeded, above the line
                <i data-kind="fail" /> Failed, below it. Taller bars worked
                longer.
              </p>
            </div>
            <ul className="run-cells">
              {(showAll ? workflows : workflows.slice(0, maxTiles)).map(
                ([title, own]) => (
                  <li key={title} data-dimmed={Boolean(workflow) && workflow !== title}>
                    <h4>{title}</h4>
                    <p className="run-figure">
                      {own.filter(isSuccess).length}
                      <small> of {own.length} succeeded</small>
                    </p>
                    <p>
                      {duration(median(own.map(workingMs)))} typical ·{' '}
                      {money(sum(own, (run) => run.spentCostUsd))}
                    </p>
                    <RunBars
                      label={`Runs of ${title}, oldest first`}
                      runs={own}
                      titleOf={titleOf}
                      parts={(run) => [
                        [
                          isSuccess(run)
                            ? 'ok'
                            : run.state === 'failed'
                              ? 'fail'
                              : 'none',
                          workingMs(run),
                        ],
                      ]}
                      byResult
                      onOpenRun={onOpenRun}
                    />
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

/** One bar per run. `byResult` puts failed runs below the line, so the result
 *  reads without color. Tab reaches the latest run and the arrows the others. */
function RunBars({
  label,
  runs,
  titleOf,
  parts,
  byResult,
  onOpenRun,
}: {
  label: string
  runs: ExecutionSummary[]
  titleOf: (run: ExecutionSummary) => string
  parts: (run: ExecutionSummary) => [Kind, number][]
  byResult?: boolean
  onOpenRun: (id: string) => void
}) {
  const below = (run: ExecutionSummary) =>
    Boolean(byResult) && run.state === 'failed'
  const size = (run: ExecutionSummary) => sum(parts(run), ([, value]) => value)
  const up = Math.max(0, ...runs.filter((run) => !below(run)).map(size))
  const down = Math.max(0, ...runs.filter(below).map(size))
  // A run too short to measure still shows, on its own side of the line.
  const room = Math.max(up + down, 1e-9)
  const line = runs.every(below)
    ? 0
    : runs.some(below)
      ? Math.min(Math.max(up / room, 0.12), 0.88)
      : 1
  const first = dayOf(runs[0])
  const last = dayOf(runs[runs.length - 1])
  return (
    <div className="run-bars">
      <ol aria-label={label} data-arrows="x" style={{ '--line': line } as CSSProperties}>
        {runs.map((run, index) => {
          const isBelow = below(run)
          const peak = isBelow ? down : up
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
                  data-below={isBelow}
                  style={{
                    height: `${(isBelow ? 1 - line : line) * (peak > 0 ? size(run) / peak : 0) * 100}%`,
                  }}
                >
                  {parts(run)
                    .filter(([, value]) => value > 0 || byResult)
                    .map(([kind, value]) => (
                      <i key={kind} data-kind={kind} style={{ flexGrow: value / size(run) || 1 }} />
                    ))}
                </span>
                <span
                  className="run-tip"
                  data-side={index < runs.length / 2 ? 'start' : 'end'}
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
      </ol>
      {first && (
        <p>
          <span>{first}</span>
          {last !== first && <span>{last}</span>}
        </p>
      )}
    </div>
  )
}

/** Adds the runs up along their path: all, workflow, result, and why it failed. */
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
    const result = resultOf(run)
    add('all', value)
    add(`workflow:${title}`, value)
    add(`result:${result}`, value)
    add(`${title}>${result}`, value)
    if (result === 'Failed') {
      const reason = causes.of(reasonOf(run))
      add(`reason:${reason}`, value)
      add(`${title}>${reason}`, value)
    }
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
  const results = [
    ...nodes('result', ['Succeeded'], 'ok'),
    ...nodes('result', ['Cancelled']),
    ...nodes('result', ['Failed'], 'fail'),
  ]
  const reasons = nodes('reason', causes.order, 'fail')
  const workflows = nodes('workflow', titles.order)
  const between = (to: FlowNode[], from?: string): FlowLink[] =>
    to.flatMap((node) =>
      workflows.map(({ id, label }) => ({
        from: from ?? id,
        to: node.id,
        key: id,
        value: totals.get(`${label}>${node.label}`) ?? 0,
      })),
    )
  return {
    total: totals.get('all') ?? 0,
    workflows,
    results,
    reasons,
    idOf: (title: string) => `workflow:${titles.of(title)}`,
    links: [
      ...workflows.map(({ id, value }) => ({ from: 'all', to: id, key: id, value })),
      ...between(results),
      ...between(reasons, 'result:Failed'),
    ],
  }
}

function isSuccess(run: ExecutionSummary) {
  return run.state === 'succeeded' || run.state === 'completed'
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

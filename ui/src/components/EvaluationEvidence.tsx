import { useState } from 'react'

import {
  amount,
  decisionLabels,
  percent,
  simulatePolicy,
  timing,
  type DecisionLabel,
  type EvaluationReport,
} from '../core/evaluationReport'

const number = new Intl.NumberFormat('en', { maximumFractionDigits: 2 })

export type DatasetSources = Record<string, { label: string; href: string }>

const verdictNames = { A: 'Approve', B: 'Comment', C: 'Request changes' } as const
const annotationNames = {
  human: 'Human review',
  'reviewed-teacher': 'Reviewed teacher',
  fixture: 'Fixture',
}

export function DatasetEvidence({
  report,
  sources,
  onOpenSourceRun,
}: {
  report: EvaluationReport
  sources?: DatasetSources
  onOpenSourceRun: (id: string) => Promise<boolean>
}) {
  const manifest = report.dataset
  const cohorts = [...new Set(report.cases.map((row) => row.cohort))].sort()
  const [verdict, setVerdict] = useState<DecisionLabel | ''>('')
  const [query, setQuery] = useState('')
  const [openingRun, setOpeningRun] = useState<string>()
  const [missingRun, setMissingRun] = useState<string>()
  const term = query.trim().toLowerCase()
  const counts = { A: 0, B: 0, C: 0 }
  for (const row of report.cases) counts[row.expected] += 1
  const rows = report.cases.filter((row) => {
    if (verdict && row.expected !== verdict) return false
    const source = row.trace && sources?.[row.trace.executionId]
    return !term || [source?.label, row.id, row.cohort, row.group, row.annotation?.reason]
      .some((value) => value?.toLowerCase().includes(term))
  })

  async function openRun(caseId: string, executionId: string) {
    setOpeningRun(caseId)
    setMissingRun(undefined)
    try {
      if (!await onOpenSourceRun(executionId)) setMissingRun(caseId)
    } catch {
      setMissingRun(caseId)
    } finally {
      setOpeningRun(undefined)
    }
  }

  return (
    <div className="evaluation-content evaluation-dataset">
      <section aria-labelledby="evaluation-dataset-cases">
        <div className="evaluation-section-heading evaluation-dataset-heading">
          <div>
            <h2 id="evaluation-dataset-cases">Ground truth</h2>
            <p>Review the expected verdict and reasoning for each case.</p>
          </div>
          <label className="evaluation-dataset-search">
            <span>Search cases</span>
            <input
              type="search"
              className="workspace-input"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="PR, case ID, or reason"
            />
          </label>
        </div>
        <div className="evaluation-verdict-filters" role="group" aria-label="Filter by verdict">
          <button type="button" className="btn" aria-pressed={verdict === ''} onClick={() => setVerdict('')}>
            All <span>{report.cases.length}</span>
          </button>
          {decisionLabels.map((label) => (
            <button key={label} type="button" className="btn" aria-pressed={verdict === label} onClick={() => setVerdict(label)}>
              {verdictNames[label]} <span>{counts[label]}</span>
            </button>
          ))}
        </div>
        <p className="evaluation-note evaluation-dataset-count" role="status">
          {rows.length === report.cases.length ? `${rows.length} cases` : `${rows.length} of ${report.cases.length} cases`}
        </p>
        {rows.length ? (
          <ul className="evaluation-dataset-cases">
            {rows.map((row) => {
              const trace = row.trace
              const source = trace && sources?.[trace.executionId]
              return (
                <li key={row.id}>
                  <details>
                    <summary>
                      <span className="evaluation-dataset-case-name">{source?.label ?? row.id}</span>
                      <span className="evaluation-dataset-case-cohort">{row.cohort}</span>
                      <span className="evaluation-dataset-verdict" data-verdict={row.expected}>
                        {verdictNames[row.expected]}
                      </span>
                    </summary>
                    <div className="evaluation-dataset-case-body">
                      {row.annotation ? (
                        <>
                          <p>{row.annotation.reason}</p>
                          <small>{annotationNames[row.annotation.source]}</small>
                        </>
                      ) : (
                        <p className="evaluation-note">No annotation reason was included.</p>
                      )}
                      <div className="evaluation-dataset-case-actions">
                        {source && <a href={source.href} target="_blank" rel="noreferrer">Open source</a>}
                        {trace && (
                          <button
                            type="button"
                            className="btn"
                            disabled={openingRun !== undefined}
                            onClick={() => void openRun(row.id, trace.executionId)}
                          >
                            {openingRun === row.id ? 'Opening run…' : 'Open recorded run'}
                          </button>
                        )}
                      </div>
                      {missingRun === row.id && (
                        <p className="evaluation-note" role="status">This run is unavailable in the current workspace.</p>
                      )}
                    </div>
                  </details>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="evaluation-unavailable">No cases match these filters.</p>
        )}
      </section>
      {manifest && (
        <details className="evaluation-disclosure">
          <summary>Dataset manifest</summary>
          <div className="evaluation-ledger">
            <dl className="evaluation-definition">
              <dt>Dataset</dt>
              <dd>{manifest.id}</dd>
              <dt>Digest</dt>
              <dd>
                <code>{manifest.digest}</code>
              </dd>
              <dt>Test frozen</dt>
              <dd>
                {manifest.testFrozen === undefined
                  ? 'Not recorded'
                  : manifest.testFrozen
                    ? 'Yes'
                    : 'No'}
              </dd>
              <dt>Overlapping groups</dt>
              <dd>{manifest.groupOverlap ?? 'Not checked'}</dd>
              <dt>Duplicate inputs</dt>
              <dd>{manifest.duplicateInputs ?? 'Not checked'}</dd>
              <dt>Excluded records</dt>
              <dd>{manifest.excluded ?? 'Not recorded'}</dd>
            </dl>
            <dl className="evaluation-splits">
              {(['train', 'validation', 'test'] as const).map((split) => (
                <div key={split}>
                  <dt>{split}</dt>
                  <dd>{number.format(manifest.splits[split])}</dd>
                </div>
              ))}
            </dl>
          </div>
        </details>
      )}
      <details className="evaluation-disclosure">
        <summary>Label support by cohort</summary>
        {!manifest && <p className="evaluation-note">Split metadata was not included in this report.</p>}
        <div className="evaluation-table-frame">
          <table className="evaluation-table">
            <thead>
              <tr>
                <th scope="col">Cohort</th>
                <th scope="col">Groups</th>
                {decisionLabels.map((label) => (
                  <th scope="col" key={label}>{verdictNames[label]}</th>
                ))}
                <th scope="col">Cases</th>
              </tr>
            </thead>
            <tbody>
              {cohorts.map((cohort) => {
                const rows = report.cases.filter((row) => row.cohort === cohort)
                return (
                  <tr key={cohort}>
                    <th scope="row">{cohort}</th>
                    <td>{new Set(rows.map((row) => row.group)).size}</td>
                    {decisionLabels.map((label) => (
                      <td key={label}>
                        {rows.filter((row) => row.expected === label).length}
                      </td>
                    ))}
                    <td>{rows.length}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}

export function TrainingEvidence({ report }: { report: EvaluationReport }) {
  const train = report.training
  if (!train)
    return (
      <div className="evaluation-content">
        <h2>Training evidence</h2>
        <p className="evaluation-unavailable">
          This report has no training observations. Add the trainer metadata and
          recorded loss samples to plot the run.
        </p>
      </div>
    )

  const model = report.models.find((item) => item.id === train.modelId)!
  const samples = [...train.samples].sort((a, b) => a.step - b.step)
  const curves: Series[] = [
    {
      name: 'Training loss',
      className: 'plot-observed',
      points: samples.flatMap(({ step, trainLoss }) =>
        trainLoss === undefined ? [] : [{ x: step, y: trainLoss }],
      ),
    },
    {
      name: 'Validation loss',
      className: 'plot-reference',
      points: samples.flatMap(({ step, validationLoss }) =>
        validationLoss === undefined ? [] : [{ x: step, y: validationLoss }],
      ),
    },
  ]
  const maxLoss = Math.max(
    0.01,
    ...curves.flatMap(({ points }) => points.map(({ y }) => y)),
  )
  const lastSample = samples.at(-1)

  return (
    <div className="evaluation-content">
      <section>
        <div className="evaluation-section-heading">
          <div>
            <h2>Training evidence</h2>
            <p>
              Use the loss series to inspect the run. Use the paired evaluation
              to measure decision quality.
            </p>
          </div>
        </div>
        <div className="evaluation-ledger">
          <dl className="evaluation-definition">
            <dt>Model</dt>
            <dd>
              {model.name} <code>{model.ref}</code>
            </dd>
            <dt>Adapter digest</dt>
            <dd>{model.adapterDigest ?? 'Not recorded'}</dd>
            <dt>Trainer</dt>
            <dd>{train.trainer ?? 'Not recorded'}</dd>
            <dt>Hardware</dt>
            <dd>{report.hardware ?? 'Not recorded'}</dd>
          </dl>
          <dl className="evaluation-definition">
            <dt>Wall time</dt>
            <dd>{timing(train.wallTimeMs)}</dd>
            <dt>Peak memory</dt>
            <dd>
              {train.peakMemoryBytes === undefined
                ? '—'
                : `${number.format(train.peakMemoryBytes / 1024 ** 3)} GiB`}
            </dd>
            <dt>Recorded training cost</dt>
            <dd>{amount(train.costUsd)}</dd>
            <dt>Checkpoint step</dt>
            <dd>{train.checkpointStep ?? 'Not recorded'}</dd>
          </dl>
        </div>
        {train.checkpointReason && (
          <p className="evaluation-note">{train.checkpointReason}</p>
        )}
      </section>
      <section>
        <h2>Loss by step</h2>
        {!lastSample ? (
          <p className="evaluation-unavailable">
            No loss samples were recorded.
          </p>
        ) : (
          <>
            <Plot
              title="Recorded training and validation loss by step"
              description="Lines show the loss values supplied by the report. Recorded values are available in the table below."
              series={curves}
              xMax={Math.max(lastSample.step, train.checkpointStep ?? 0, 1)}
              yMax={maxLoss}
              xLabel="Training step"
              yLabel="Loss"
              formatX={(value) => number.format(value)}
              formatY={(value) => number.format(value)}
              marker={train.checkpointStep}
            />
            <details className="evaluation-disclosure">
              <summary>Recorded loss values ({samples.length})</summary>
              <div className="evaluation-table-frame evaluation-scroll-table">
                <table className="evaluation-table">
                  <thead>
                    <tr>
                      <th scope="col">Step</th>
                      <th scope="col">Training loss</th>
                      <th scope="col">Validation loss</th>
                    </tr>
                  </thead>
                  <tbody>
                    {samples.map(({ step, trainLoss, validationLoss }) => (
                      <tr key={step}>
                        <th scope="row">
                          {step}
                          {step === train.checkpointStep && ' · checkpoint'}
                        </th>
                        <td>{trainLoss ?? '—'}</td>
                        <td>{validationLoss ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </section>
    </div>
  )
}

export function RoutingEvidence({ report }: { report: EvaluationReport }) {
  const routing = report.routing
  const [threshold, setThreshold] = useState(routing?.validationThreshold ?? 1)
  if (!routing)
    return (
      <div className="evaluation-content">
        <h2>Fallback simulation</h2>
        <p className="evaluation-unavailable">
          The report has no routing policy. Include candidate scores and the
          reference model to compare coverage and risk.
        </p>
      </div>
    )
  const candidate = report.models.find(
    (model) => model.id === routing.candidateId,
  )!
  const fallback = report.models.find(
    (model) => model.id === routing.fallbackId,
  )!
  const current = simulatePolicy(
    report.cases,
    candidate.id,
    fallback.id,
    threshold,
  )
  const initial = routing.validationThreshold
  const evaluated = [
    ...new Set([
      threshold,
      ...(initial === undefined ? [] : [initial]),
      ...Array.from({ length: 21 }, (_, index) => index / 20),
    ]),
  ]
    .sort((a, b) => b - a)
    .map((value) => ({
      threshold: value,
      ...simulatePolicy(report.cases, candidate.id, fallback.id, value),
    }))
  const points = evaluated.flatMap(({ coverage, risk }) =>
    risk === undefined ? [] : [{ x: coverage, y: risk }],
  )
  const selected =
    current.risk === undefined ? [] : [{ x: current.coverage, y: current.risk }]
  const savings = current.cost
    ? current.cost.baseline - current.cost.policy
    : undefined

  return (
    <div className="evaluation-content">
      <section>
        <div className="evaluation-section-heading">
          <div>
            <h2>Fallback simulation</h2>
            <p>
              {candidate.name} handles cases at or above the selected threshold.
              C, missing scores, and failed attempts go to {fallback.name}.
            </p>
          </div>
        </div>
        <p className="evaluation-note">
          Simulated on {report.cases.length} labeled cases · {current.scored}{' '}
          scored ·{' '}
          {routing.scoreKind === 'calibrated'
            ? 'Reported calibrated scores'
            : 'Raw scores'}
        </p>
        {current.scored === 0 ? (
          <p className="evaluation-unavailable">
            No candidate scores are available. The report cannot establish a
            threshold or a risk–coverage curve.
          </p>
        ) : (
          <>
            <div className="evaluation-threshold">
              <label htmlFor="evaluation-threshold">
                Score threshold <output>{threshold}</output>
              </label>
              <input
                id="evaluation-threshold"
                type="range"
                min="0"
                max="1"
                step="0.001"
                value={threshold}
                onChange={(event) => setThreshold(Number(event.target.value))}
              />
              <span className="token-muted">
                {initial === undefined
                  ? 'Exploratory threshold'
                  : `Reported validation threshold: ${initial}`}
              </span>
              {initial !== undefined && initial !== threshold && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => setThreshold(initial)}
                >
                  Use validation threshold
                </button>
              )}
            </div>
            <div className="evaluation-ledger">
              <dl className="evaluation-definition">
                <dt>Handled locally</dt>
                <dd>
                  {current.accepted} / {report.cases.length} (
                  {percent(current.coverage)})
                </dd>
                <dt>Routed to fallback</dt>
                <dd>{current.fallback}</dd>
                <dt>Fallback calls avoided</dt>
                <dd>
                  {current.accepted} vs. routing all cases to the reference
                </dd>
              </dl>
              <dl className="evaluation-definition">
                <dt>Errors among accepted</dt>
                <dd>
                  {current.accepted
                    ? `${current.mistakes} / ${current.accepted} (${percent(current.risk)})`
                    : '—'}
                </dd>
                <dt>Missed actionable cases</dt>
                <dd>{current.missedActionable}</dd>
                <dt>Inference spend avoided</dt>
                <dd>
                  {savings === undefined
                    ? 'Incomplete cost observations'
                    : amount(savings)}
                </dd>
              </dl>
            </div>
            {current.cost && (
              <p className="evaluation-note">
                Reference: {amount(current.cost.baseline)} · simulated policy:{' '}
                {amount(current.cost.policy)}. Recorded inference costs only.
                Training and local resource costs are separate.
              </p>
            )}
          </>
        )}
      </section>
      {current.scored > 0 && (
        <section>
          <h2>Risk vs. coverage</h2>
          <p className="evaluation-note">
            Risk is the share of mistakes among cases accepted by the candidate.
            Thresholds with zero accepted cases have no measured risk.
          </p>
          {points.length ? (
            <Plot
              title="Simulated risk versus local coverage"
              description="Horizontal axis is the share handled locally. Vertical axis is the error rate among accepted cases. Recorded values appear below."
              series={[
                {
                  name: 'Policy thresholds',
                  className: 'plot-observed',
                  points,
                },
                {
                  name: 'Selected threshold',
                  className: 'plot-reference',
                  points: selected,
                },
              ]}
              xMax={1}
              yMax={1}
              xLabel="Coverage"
              yLabel="Risk"
              formatX={percent}
              formatY={percent}
            />
          ) : (
            <p className="evaluation-unavailable">
              All cases route to the reference across the simulated thresholds.
            </p>
          )}
          <details className="evaluation-disclosure">
            <summary>Threshold results</summary>
            <div className="evaluation-table-frame evaluation-scroll-table">
              <table className="evaluation-table">
                <thead>
                  <tr>
                    <th scope="col">Threshold</th>
                    <th scope="col">Accepted</th>
                    <th scope="col">Coverage</th>
                    <th scope="col">Risk</th>
                    <th scope="col">Missed A</th>
                  </tr>
                </thead>
                <tbody>
                  {evaluated.map((point) => (
                    <tr key={point.threshold}>
                      <th scope="row">{point.threshold}</th>
                      <td>{point.accepted}</td>
                      <td>{percent(point.coverage)}</td>
                      <td>{percent(point.risk)}</td>
                      <td>{point.missedActionable}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </section>
      )}
    </div>
  )
}

interface Series {
  name: string
  className: string
  points: { x: number; y: number }[]
}

function Plot({
  title,
  description,
  series,
  xMax,
  yMax,
  xLabel,
  yLabel,
  formatX,
  formatY,
  marker,
}: {
  title: string
  description: string
  series: Series[]
  xMax: number
  yMax: number
  xLabel: string
  yLabel: string
  formatX: (value: number) => string
  formatY: (value: number) => string
  marker?: number
}) {
  const width = 600
  const height = 220
  const left = 62
  const top = 26
  const right = 578
  const bottom = 174
  const x = (n: number) => left + (n / xMax) * (right - left)
  const y = (n: number) => bottom - (n / yMax) * (bottom - top)
  const shown = series.filter((item) => item.points.length > 0)
  return (
    <figure className="evaluation-plot">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={title}
        className="evaluation-chart"
      >
        <desc>{description}</desc>
        {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
          <g key={fraction}>
            <line
              x1={left}
              x2={right}
              y1={y(yMax * fraction)}
              y2={y(yMax * fraction)}
              className="plot-grid"
            />
            <text x={left - 8} y={y(yMax * fraction) + 4} textAnchor="end">
              {formatY(yMax * fraction)}
            </text>
          </g>
        ))}
        <text x={8} y={15}>
          {yLabel}
        </text>
        <text x={left} y={bottom + 19}>
          {formatX(0)}
        </text>
        <text x={right} y={bottom + 19} textAnchor="end">
          {formatX(xMax)}
        </text>
        <text x={(left + right) / 2} y={height - 8} textAnchor="middle">
          {xLabel}
        </text>
        {marker !== undefined && (
          <line
            x1={x(marker)}
            x2={x(marker)}
            y1={top}
            y2={bottom}
            className="plot-marker"
          />
        )}
        {shown.map((item) =>
          item.points.length === 1 ? (
            <circle
              key={item.name}
              cx={x(item.points[0].x)}
              cy={y(item.points[0].y)}
              r={4}
              className={item.className}
            />
          ) : (
            <polyline
              key={item.name}
              points={item.points
                .map((point) => `${x(point.x)},${y(point.y)}`)
                .join(' ')}
              className={item.className}
            />
          ),
        )}
      </svg>
      <figcaption className="evaluation-chart-legend">
        {shown.map((item) => (
          <span key={item.name} className={item.className}>
            {item.name}
          </span>
        ))}
        {marker !== undefined && (
          <span className="plot-marker">Step {marker} checkpoint</span>
        )}
      </figcaption>
    </figure>
  )
}

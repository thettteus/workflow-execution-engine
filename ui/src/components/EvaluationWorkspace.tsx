import { Activity, useEffect, useRef, useState, type ChangeEvent } from 'react'

import { useEscape } from '../core/keyboard'
import { transition } from '../core/transition'
import {
  amount,
  bucket,
  decisionLabels,
  evaluationReportSchema,
  maxReportBytes,
  pairedOutcome,
  parseEvaluationReport,
  percent,
  resultFor,
  scoreModel,
  timing,
  type DecisionBucket,
  type DecisionLabel,
  type EvaluationCase,
  type EvaluationModel,
  type EvaluationReport,
  type EvaluationResult,
} from '../core/evaluationReport'
import { downloadText } from '../download'
import { EvalRuns } from './EvalRuns'
import {
  DatasetEvidence,
  RoutingEvidence,
  TrainingEvidence,
  type DatasetSources,
} from './EvaluationEvidence'
import { DiffView } from './DiffView'
import { Icon } from './Icon'

const views = ['Comparison', 'Dataset', 'Training', 'Routing'] as const
const buckets: DecisionBucket[] = [...decisionLabels, 'unavailable']
const outcomes = [
  'improved',
  'regressed',
  'both correct',
  'both wrong',
  'unpaired',
] as const
type Outcome = (typeof outcomes)[number]
type MatrixFilter = {
  modelId: string
  expected: DecisionLabel
  observed: DecisionBucket
}

const sourceLabels = {
  recorded: 'Recorded inputs',
  fixture: 'Fixture data',
  mixed: 'Mixed sources',
}

export function EvaluationWorkspace({
  visible,
  onOpenSourceRun,
  onOpenSettings,
  onOpenEditor,
}: {
  visible: boolean
  onOpenSourceRun: (id: string) => Promise<boolean>
  onOpenSettings?: () => void
  onOpenEditor?: () => void
}) {
  const [loaded, setLoaded] = useState<{
    report: EvaluationReport
    fileName: string
    version: number
    savedReportId?: string
    sources?: DatasetSources
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [primaryAction, setPrimaryAction] = useState<{
    label: string
    onClick: () => void
  } | null>(null)
  const file = useRef<HTMLInputElement>(null)

  async function load(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const selected = input.files?.[0]
    input.value = ''
    if (!selected) return
    setError('')
    setBusy(true)
    try {
      if (selected.size > maxReportBytes)
        throw new Error('Open a report smaller than 4 MB.')
      const report = parseEvaluationReport(await selected.text())
      setLoaded((previous) => ({
        report,
        fileName: selected.name,
        version: (previous?.version ?? 0) + 1,
      }))
    } catch (problem) {
      setError(
        problem instanceof Error
          ? problem.message
          : 'Could not open this report.',
      )
    } finally {
      setBusy(false)
    }
  }

  function downloadSchema() {
    downloadText(
      JSON.stringify(evaluationReportSchema, null, 2),
      'wee-evaluation-report.schema.json',
    )
  }

  function openSavedDataset(id: string, raw: unknown, sources: DatasetSources) {
    const report = parseEvaluationReport(JSON.stringify(raw))
    setLoaded({ report, savedReportId: id, sources, fileName: `${id}.labeled.json`, version: 1 })
  }

  function leaveReport() {
    transition(() => {
      setLoaded(null)
      setError('')
    }, 'back')
  }
  useEscape(visible && loaded !== null, leaveReport)

  return (
    <main
      hidden={!visible}
      className={visible ? 'evaluation-workspace' : 'hidden'}
      aria-label="Evaluation workspace"
    >
      <input
        ref={file}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(event) => void load(event)}
        data-testid="evaluation-report-input"
      />
      <div className="orchestrator-inner evaluation-inner">
        <header className="orchestrator-heading" aria-labelledby="evaluation-title">
          <div>
            <h1 id="evaluation-title">Evaluations</h1>
            <p>
              {loaded
                ? `${loaded.report.cases.length} labeled cases · ${sourceLabels[loaded.report.source]}`
                : 'Compare recorded workflow decisions with other models.'}
            </p>
            {loaded && (
              <p className="evaluation-meta">
                <code title={loaded.fileName}>{loaded.report.experimentId}</code>
                <span>Rubric {loaded.report.rubricVersion}</span>
                {loaded.report.cacheMode && <span>Cache {loaded.report.cacheMode}</span>}
              </p>
            )}
          </div>
          <div className="orchestrator-row-actions" role="group" aria-label="Evaluation actions">
            {loaded && (
              <button type="button" className="btn" title="Back (Esc)" onClick={leaveReport}>
                {loaded.savedReportId ? 'Back to results' : 'Back to evaluations'}
              </button>
            )}
            {!loaded && primaryAction && (
              <button type="button" className="btn btn-primary" onClick={primaryAction.onClick}>
                {primaryAction.label}
              </button>
            )}
            {loaded && (
              <button type="button" className="btn" onClick={downloadSchema}>
                <Icon name="download" />
                Download report schema
              </button>
            )}
            {(!loaded || !loaded.savedReportId) && <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => file.current?.click()}
            >
              <Icon name="folder" />
              {busy ? 'Checking report…' : loaded ? 'Replace report' : 'Open labeled report'}
            </button>}
          </div>
        </header>
        {error && <p className="evaluation-error" role="alert">{error}</p>}
        {loaded ? (
          <EvaluationReportView
            key={loaded.version}
            report={loaded.report}
            onOpenSourceRun={onOpenSourceRun}
            initialView={loaded.savedReportId ? 'Dataset' : 'Comparison'}
            sources={loaded.sources}
          />
        ) : (
          <Activity mode={visible ? 'visible' : 'hidden'}>
            <EvalRuns
              onOpenSourceRun={onOpenSourceRun}
              onOpenSettings={onOpenSettings}
              onOpenEditor={onOpenEditor}
              onRegisterPrimaryAction={setPrimaryAction}
              onOpenDataset={openSavedDataset}
            />
          </Activity>
        )}
      </div>
    </main>
  )
}

function EvaluationReportView({
  report,
  onOpenSourceRun,
  initialView,
  sources,
}: {
  report: EvaluationReport
  onOpenSourceRun: (id: string) => Promise<boolean>
  initialView: (typeof views)[number]
  sources?: DatasetSources
}) {
  const [view, setView] = useState(initialView)
  const availableViews = views.filter((item) =>
    (item !== 'Training' || report.training) && (item !== 'Routing' || report.routing),
  )
  return (
    <div className="evaluation-report">
      <nav data-arrows="xy" className="segmented evaluation-tabs" aria-label="Report views">
        {availableViews.map((item) => (
          <button
            key={item}
            type="button"
            className="activity-tab"
            onClick={() => setView(item)}
            aria-pressed={view === item}
          >
            {item}
          </button>
        ))}
      </nav>
      {view === 'Comparison' && (
        <Comparison report={report} onOpenSourceRun={onOpenSourceRun} />
      )}
      {view === 'Dataset' && (
        <DatasetEvidence report={report} sources={sources} onOpenSourceRun={onOpenSourceRun} />
      )}
      {view === 'Training' && <TrainingEvidence report={report} />}
      {view === 'Routing' && <RoutingEvidence report={report} />}
    </div>
  )
}

function Comparison({
  report,
  onOpenSourceRun,
}: {
  report: EvaluationReport
  onOpenSourceRun: (id: string) => Promise<boolean>
}) {
  const [baselineId, setBaseline] = useState(
    report.models.find((model) => model.kind === 'reference')?.id ??
      report.models.find((model) => model.kind === 'base')?.id ??
      report.models[0].id,
  )
  const [candidateId, setCandidate] = useState(
    report.models.find(
      (model) => model.kind === 'adapter' && model.id !== baselineId,
    )?.id ?? report.models.find((model) => model.id !== baselineId)!.id,
  )
  const [cohort, setCohort] = useState('')
  const [outcome, setOutcome] = useState<Outcome | ''>('')
  const [matrix, setMatrix] = useState<MatrixFilter | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  const casesTitle = useRef<HTMLHeadingElement>(null)
  const base = report.models.find((model) => model.id === baselineId)!
  const candidate = report.models.find((model) => model.id === candidateId)!
  const cohorts = [...new Set(report.cases.map((row) => row.cohort))].sort()
  const rows = report.cases.filter(
    (row) => cohort === '' || row.cohort === cohort,
  )
  const baselineScore = scoreModel(rows, baselineId)
  const candidateScore = scoreModel(rows, candidateId)
  const pairs = rows.map((row) => ({
    row,
    outcome: pairedOutcome(row, baselineId, candidateId),
  }))
  const counts = Object.fromEntries(
    outcomes.map((item) => [
      item,
      pairs.filter((pair) => pair.outcome === item).length,
    ]),
  )
  const filtered = pairs.filter(
    (pair) =>
      (!outcome || pair.outcome === outcome) &&
      (!matrix ||
        (pair.row.expected === matrix.expected &&
          bucket(resultFor(pair.row, matrix.modelId)) === matrix.observed)),
  )
  const selectedCase = filtered.find(({ row }) => row.id === selected)?.row
  const pageSize = 20
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize))

  function resetCases() {
    setMatrix(null)
    setOutcome('')
    setSelected(null)
    setPage(0)
  }

  function selectMatrix(next: MatrixFilter) {
    setOutcome('')
    setPage(0)
    setSelected(null)
    setMatrix(next)
    casesTitle.current?.focus()
  }

  function setPairFilter(next: Outcome) {
    setMatrix(null)
    setPage(0)
    setSelected(null)
    setOutcome((current) => (current === next ? '' : next))
  }

  return (
    <div className="evaluation-content">
      <section aria-labelledby="comparison-title">
        <div className="evaluation-section-heading">
          <div>
            <h2 id="comparison-title">Paired comparison</h2>
            <p>
              Compare each decision with its expected label on the same cases.
            </p>
          </div>
          <div className="evaluation-filters">
            <label>
              Baseline
              <select
                value={baselineId}
                onChange={(event) => {
                  setBaseline(event.target.value)
                  resetCases()
                }}
              >
                {report.models.map((model) => (
                  <option
                    key={model.id}
                    value={model.id}
                    disabled={model.id === candidateId}
                  >
                    {model.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Candidate
              <select
                value={candidateId}
                onChange={(event) => {
                  setCandidate(event.target.value)
                  resetCases()
                }}
              >
                {report.models.map((model) => (
                  <option
                    key={model.id}
                    value={model.id}
                    disabled={model.id === baselineId}
                  >
                    {model.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Cohort
              <select
                value={cohort}
                onChange={(event) => {
                  setCohort(event.target.value)
                  resetCases()
                }}
              >
                <option value="">All cohorts</option>
                {cohorts.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>
          </div>
        </div>
        <div className="evaluation-table-frame">
          <table className="evaluation-table">
            <thead>
              <tr>
                <th scope="col">Metric</th>
                <th scope="col">{base.name}</th>
                <th scope="col">{candidate.name}</th>
              </tr>
            </thead>
            <tbody>
              <MetricRow
                label="Cases attempted"
                base={`${baselineScore.attempted} / ${rows.length}`}
                candidate={`${candidateScore.attempted} / ${rows.length}`}
              />
              <MetricRow
                label="Correct decisions"
                base={`${baselineScore.correct} / ${rows.length}`}
                candidate={`${candidateScore.correct} / ${rows.length}`}
              />
              <MetricRow
                label="Actionable recall (A)"
                base={recall(baselineScore)}
                candidate={recall(candidateScore)}
              />
              <MetricRow
                label="Macro F1"
                base={percent(baselineScore.macroF1)}
                candidate={percent(candidateScore.macroF1)}
              />
              <MetricRow
                label="Failures"
                base={baselineScore.failed}
                candidate={candidateScore.failed}
              />
              <MetricRow
                label="p50 / p95 latency"
                base={latencySummary(baselineScore)}
                candidate={latencySummary(candidateScore)}
              />
              <MetricRow
                label="Recorded spend"
                base={costSummary(baselineScore)}
                candidate={costSummary(candidateScore)}
              />
            </tbody>
          </table>
        </div>
        <p className="evaluation-note">
          Correctness uses all labeled cases. Macro F1 averages the labels
          represented in this cohort. Latency and spend use measured values.
        </p>
        <div
          className="evaluation-pair-filters"
          role="group"
          aria-labelledby="pair-filter-label"
        >
          <span id="pair-filter-label">Filter cases</span>
          {outcomes.map((item) => (
            <button
              key={item}
              type="button"
              className="btn"
              aria-pressed={outcome === item}
              onClick={() => setPairFilter(item)}
            >
              <strong>{counts[item]}</strong> {item}
            </button>
          ))}
        </div>
      </section>
      <section aria-labelledby="matrices-title">
        <div className="evaluation-section-heading">
          <div>
            <h2 id="matrices-title">Confusion matrices</h2>
            <p>
              A: actionable · B: unsupported or non-actionable · C: insufficient
              context. Select a cell to inspect its cases.
            </p>
          </div>
        </div>
        <div className="evaluation-matrices">
          <Matrix
            model={base}
            score={baselineScore}
            filter={matrix}
            onSelect={selectMatrix}
          />
          <Matrix
            model={candidate}
            score={candidateScore}
            filter={matrix}
            onSelect={selectMatrix}
          />
        </div>
      </section>
      <section aria-labelledby="cases-title">
        <div className="evaluation-section-heading">
          <div>
            <h2 id="cases-title" ref={casesTitle} tabIndex={-1}>
              Cases
            </h2>
            <p>
              {filtered.length} of {rows.length} cases
              {matrix &&
                ` · expected ${matrix.expected}, observed ${matrix.observed === 'unavailable' ? 'no decision' : matrix.observed}`}
            </p>
          </div>
          {(outcome || matrix) && (
            <button type="button" className="btn" onClick={resetCases}>
              Clear case filter
            </button>
          )}
        </div>
        <div className={selectedCase ? 'evaluation-case-grid' : ''}>
          <div className="min-w-0">
            <div className="evaluation-table-frame">
              <table className="evaluation-table">
                <thead>
                  <tr>
                    <th scope="col">Case</th>
                    <th scope="col">Expected</th>
                    <th scope="col">{base.name}</th>
                    <th scope="col">{candidate.name}</th>
                    <th scope="col">Pair result</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered
                    .slice(page * pageSize, (page + 1) * pageSize)
                    .map(({ row, outcome: pair }) => (
                      <tr key={row.id} data-selected={selected === row.id}>
                        <th scope="row">
                          <button
                            type="button"
                            className="evaluation-case-link"
                            aria-expanded={selected === row.id}
                            aria-controls={
                              selected === row.id
                                ? 'evaluation-case-inspector'
                                : undefined
                            }
                            onClick={() =>
                              setSelected((current) =>
                                current === row.id ? null : row.id,
                              )
                            }
                          >
                            {row.id}
                          </button>
                          <small>{row.cohort}</small>
                        </th>
                        <td>{row.expected}</td>
                        <td>{decisionText(resultFor(row, baselineId))}</td>
                        <td>{decisionText(resultFor(row, candidateId))}</td>
                        <td data-outcome={pair}>{pair}</td>
                      </tr>
                    ))}
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={5}>No cases match this filter.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {pageCount > 1 && (
              <div className="evaluation-paging">
                <button
                  type="button"
                  className="btn"
                  disabled={page === 0}
                  onClick={() => {
                    setPage(page - 1)
                    setSelected(null)
                  }}
                >
                  Previous
                </button>
                <span>
                  Page {page + 1} of {pageCount}
                </span>
                <button
                  type="button"
                  className="btn"
                  disabled={page + 1 >= pageCount}
                  onClick={() => {
                    setPage(page + 1)
                    setSelected(null)
                  }}
                >
                  Next
                </button>
              </div>
            )}
          </div>
          {selectedCase && (
            <CaseInspector
              key={selectedCase.id}
              row={selectedCase}
              models={[base, candidate]}
              report={report}
              onOpenSourceRun={onOpenSourceRun}
              onClose={() => {
                setSelected(null)
                casesTitle.current?.focus()
              }}
            />
          )}
        </div>
      </section>
    </div>
  )
}

function MetricRow({
  label,
  base,
  candidate,
}: {
  label: string
  base: string | number
  candidate: string | number
}) {
  return (
    <tr>
      <th scope="row">{label}</th>
      <td>{base}</td>
      <td>{candidate}</td>
    </tr>
  )
}

type Score = ReturnType<typeof scoreModel>

function recall(score: Score) {
  return score.actionable.actual
    ? `${percent(score.actionable.correct / score.actionable.actual)} (${score.actionable.correct}/${score.actionable.actual})`
    : '—'
}

function latencySummary(score: Score) {
  return score.latencyCount
    ? `${timing(score.p50)} / ${timing(score.p95)} (n=${score.latencyCount})`
    : '—'
}

function costSummary(score: Score) {
  return score.priced
    ? `${amount(score.costUsd)} (${score.priced}/${score.total} cases)`
    : '—'
}

function decisionText(result?: EvaluationResult) {
  if (!result || result.status === 'skipped') return 'Not run'
  return result.status === 'ok' ? result.label : result.status
}

function Matrix({
  model,
  score,
  filter,
  onSelect,
}: {
  model: EvaluationModel
  score: Score
  filter: MatrixFilter | null
  onSelect: (cell: MatrixFilter) => void
}) {
  return (
    <div className="evaluation-table-frame">
      <table className="evaluation-table evaluation-matrix">
        <caption>
          {model.name} <span>· expected × observed</span>
        </caption>
        <thead>
          <tr>
            <th scope="col">Expected</th>
            {buckets.map((item) => (
              <th key={item} scope="col">
                {item === 'unavailable' ? 'None' : item}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {decisionLabels.map((expected) => (
            <tr key={expected}>
              <th scope="row">{expected}</th>
              {buckets.map((observed) => {
                const count = score.matrix[expected][observed]
                const active =
                  filter?.modelId === model.id &&
                  filter.expected === expected &&
                  filter.observed === observed
                return (
                  <td key={observed} data-diagonal={observed === expected}>
                    <button
                      type="button"
                      disabled={count === 0}
                      aria-pressed={active}
                      onClick={() =>
                        onSelect({ modelId: model.id, expected, observed })
                      }
                      aria-label={`${model.name}: expected ${expected}, observed ${observed === 'unavailable' ? 'no decision' : observed}, ${count} cases`}
                    >
                      {count}
                    </button>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** A report keeps the lines a finding was about, not the name of their file. */
const withFile = (hunk: string) =>
  hunk.startsWith('@@ ') ? `--- a/code\n+++ b/code\n${hunk}` : hunk

function CaseInspector({
  row,
  models,
  report,
  onOpenSourceRun,
  onClose,
}: {
  row: EvaluationCase
  models: EvaluationModel[]
  report: EvaluationReport
  onOpenSourceRun: (id: string) => Promise<boolean>
  onClose: () => void
}) {
  const title = useRef<HTMLHeadingElement>(null)
  const [opening, setOpening] = useState(false)
  const [runError, setRunError] = useState('')
  const source = row.trace
  useEffect(() => title.current?.focus(), [])

  async function openRun() {
    if (!source) return
    setOpening(true)
    setRunError('')
    try {
      if (!(await onOpenSourceRun(source.executionId))) {
        setRunError(
          'This execution could not be opened on the configured server.',
        )
      }
    } catch {
      setRunError(
        'This execution could not be opened on the configured server.',
      )
    } finally {
      setOpening(false)
    }
  }

  return (
    <aside
      id="evaluation-case-inspector"
      className="evaluation-inspector"
      aria-labelledby="evaluation-case-title"
    >
      <div className="evaluation-section-heading">
        <h3 id="evaluation-case-title" ref={title} tabIndex={-1}>
          {row.id}
        </h3>
        <button type="button" className="btn" onClick={onClose}>
          Close case
        </button>
      </div>
      <dl className="evaluation-definition">
        <dt>Expected</dt>
        <dd>{row.expected}</dd>
        <dt>Group / cohort</dt>
        <dd>
          {row.group} / {row.cohort}
        </dd>
        <dt>Rubric</dt>
        <dd>{report.rubricVersion}</dd>
        <dt>Label source</dt>
        <dd>{row.annotation?.source ?? 'Not recorded'}</dd>
      </dl>
      {row.annotation && <p>{row.annotation.reason}</p>}
      <h4>Model decisions</h4>
      {models.map((model) => {
        const result = resultFor(row, model.id)
        return (
          <div className="evaluation-model-detail" key={model.id}>
            <strong>
              {model.name}: {decisionText(result)}
            </strong>
            <code>{model.ref}</code>
            {model.adapterDigest && (
              <p>
                Adapter <code>{model.adapterDigest}</code>
              </p>
            )}
            {result && (
              <p className="token-muted">
                {timing(result.latencyMs)} · {amount(result.costUsd)} ·{' '}
                {result.tokens ?? '—'} tokens
              </p>
            )}
            {result?.detail && <p>{result.detail}</p>}
          </div>
        )
      })}
      {row.finding || row.diffHunk ? (
        <>
          <h4>Recorded input</h4>
          {row.finding && <p>{row.finding}</p>}
          {row.diffHunk && (
            <DiffView text={withFile(row.diffHunk)} />
          )}
        </>
      ) : (
        <p className="token-muted">
          The report has no input text for this case.
        </p>
      )}
      <h4>Lineage</h4>
      <dl className="evaluation-definition">
        <dt>Dataset</dt>
        <dd>{report.dataset?.id ?? 'Not recorded'}</dd>
        {report.dataset && (
          <>
            <dt>Dataset hash</dt>
            <dd>
              <code>{report.dataset.digest}</code>
            </dd>
          </>
        )}
        <dt>Report</dt>
        <dd>{report.experimentId}</dd>
        {source && (
          <>
            <dt>Execution</dt>
            <dd>
              <code>{source.executionId}</code>
            </dd>
            <dt>Node / attempt</dt>
            <dd>
              {source.nodeId} / {source.attempt ?? '—'}
            </dd>
            {source.artifactSha256 && (
              <>
                <dt>Artifact hash</dt>
                <dd>
                  <code>{source.artifactSha256}</code>
                </dd>
              </>
            )}
          </>
        )}
      </dl>
      {source && (
        <button
          type="button"
          className="btn"
          onClick={() => void openRun()}
          disabled={opening}
        >
          <Icon name="open" />
          {opening ? 'Opening execution…' : 'Open source execution'}
        </button>
      )}
      {runError && (
        <p className="evaluation-error" role="alert">
          {runError}
        </p>
      )}
    </aside>
  )
}

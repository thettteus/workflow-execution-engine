import { useEffect, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { downloadText } from '../../download'
import {
  fetchEvalLabeledReport,
  fetchEvalReport,
  saveEvalAnnotation,
  type EvalReport,
  type EvalAnnotation,
} from '../../liveClient'
import { useLive } from '../../liveStore'
import { BackLink } from '../BackLink'
import { Menu } from '../Menu'
import { Agreement, Segments, Verdict } from './Card'
import { CaseMap } from './CaseMap'
import { Cases } from './Cases'
import {
  type Group,
  MIN_DISAGREEMENTS_REVIEWED,
  MIN_REFERENCE_CASES,
  candidateOf,
  caseSource,
  copyText,
  message,
  modelName,
  needsVerdict,
  openCase,
  pct,
  providerOf,
  secs,
  usd,
  verdictLabel,
  when,
} from './shared'
import { Icon } from '../Icon'

export type OpenDataset = (
  id: string,
  labeled: unknown,
  sources: Record<string, { label: string; href: string }>,
) => void

export function ReportLoader({
  id,
  onBack,
  onOpenSourceRun,
  onOpenDataset,
}: {
  id: string
  onBack: () => void
  onOpenSourceRun: (id: string) => Promise<boolean>
  onOpenDataset?: OpenDataset
}) {
  const baseUrl = useLive((s) => s.serverUrl)
  const [report, setReport] = useState<EvalReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    fetchEvalReport(baseUrl, id).then(setReport, (e: unknown) =>
      setError(message(e)),
    )
  }, [baseUrl, id])
  return (
    <section aria-label="Evaluation results">
      <BackLink onBack={onBack}>Evaluations</BackLink>
      {error && (
        <p className="evaluation-error" role="alert">
          {error}
        </p>
      )}
      {!report && !error && <p className="eval-help">Loading results…</p>}
      {report && (
        <ReportView
          report={report}
          baseUrl={baseUrl}
          onOpenSourceRun={onOpenSourceRun}
          onOpenDataset={onOpenDataset}
          onSaveAnnotation={async (annotation) => {
            const annotations = await saveEvalAnnotation(baseUrl, report.id, annotation)
            setReport((current) => current ? { ...current, annotations } : current)
          }}
        />
      )}
    </section>
  )
}

/** ProofItem is one thing the evaluation still needs, with how far along it is. */
function ProofItem({
  value,
  goal,
  children,
}: {
  value: number
  goal: number
  children: ReactNode
}) {
  const done = value >= goal
  return (
    <li data-kind={done ? 'ok' : 'wait'}>
      <span className="sr-only">{done ? 'Done: ' : 'To do: '}</span>
      <span>{children}</span>
      <Segments value={Math.min(value, goal)} total={goal} />
    </li>
  )
}

function ReportView({
  report,
  baseUrl,
  onOpenSourceRun,
  onSaveAnnotation,
  onOpenDataset,
}: {
  report: EvalReport
  baseUrl: string
  onOpenSourceRun: (id: string) => Promise<boolean>
  onSaveAnnotation: (annotation: EvalAnnotation) => Promise<void>
  onOpenDataset?: OpenDataset
}) {
  const fields = report.agree.join(' and ')
  // An earlier version could propose a switch without enough cases.
  const proposed =
    report.recommendation.startsWith('Proposed') &&
    report.scores.some((s) => s.agreementLow >= report.minAgreement)
  const cases = (n: number) => `${n} ${n === 1 ? 'case' : 'cases'}`
  const reviewedCaseKeys = new Set(
    (report.annotations ?? []).map((a) => `${a.executionId}\x00${a.node}`),
  )
  const disagreementKeys = new Set(
    report.rows.filter(needsVerdict).map((row) => `${row.executionId}\x00${row.node}`),
  )
  // Matches the "Needs review" cards: one per recorded input with an unreviewed disagreement.
  const reviewTarget = new Set(
    report.rows
      .filter((row) => needsVerdict(row) && !reviewedCaseKeys.has(`${row.executionId}\x00${row.node}`))
      .map((row) => row.executionId),
  ).size
  const reviewedCases = reviewedCaseKeys.size
  const reviewedDisagreements = [...disagreementKeys].filter((key) => reviewedCaseKeys.has(key)).length
  const completed = !report.partial && !report.cancelled
  const enoughReviewed = reviewedDisagreements >= MIN_DISAGREEMENTS_REVIEWED
  // What the case list shows: the next one to review, or one picked in the map.
  const [request, setRequest] = useState<{ group: Group; nonce: number }>()
  const [actionStatus, setActionStatus] = useState('')
  const [downloadingLabeled, setDownloadingLabeled] = useState(false)
  const [showLabeledLink, setShowLabeledLink] = useState(false)
  const [openingDataset, setOpeningDataset] = useState(false)
  const labeledUrl = `${baseUrl.replace(/\/$/, '')}/api/evals/reports/${encodeURIComponent(report.id)}/labeled`
  const openDataset = async () => {
    if (!onOpenDataset) return
    setOpeningDataset(true)
    setActionStatus('')
    try {
      const labeled = await fetchEvalLabeledReport(baseUrl, report.id)
      const sources = Object.fromEntries(
        Object.entries(report.runs ?? {}).flatMap(([id, inputs]) => {
          const source = caseSource(inputs)
          return source ? [[id, source] as const] : []
        }),
      )
      onOpenDataset(report.id, labeled, sources)
    } catch (err) {
      setActionStatus(`Could not open the dataset: ${message(err)}`)
    } finally {
      setOpeningDataset(false)
    }
  }
  const downloadLabeled = async () => {
    setDownloadingLabeled(true)
    setShowLabeledLink(false)
    setActionStatus('')
    try {
      const labeled = await fetchEvalLabeledReport(baseUrl, report.id)
      downloadText(JSON.stringify(labeled, null, 2), `${report.id}.labeled.json`, 'application/json')
      setActionStatus('Labeled report download started.')
    } catch (err) {
      setActionStatus(`Could not download the labeled report: ${message(err)}`)
    } finally {
      setShowLabeledLink(true)
      setDownloadingLabeled(false)
    }
  }
  const evidenceMarkdown = `# Evaluation evidence\n\nReport: ${report.id}\nWorker: ${report.worker}\nReference: ${report.reference}\nCases: ${report.cases}\nReference cost: US$ ${(report.referenceCostUsd ?? 0).toFixed(4)}\nCandidate spend: US$ ${report.spentUsd.toFixed(4)}\nReviewed cases: ${reviewedCases}\n\n| Candidate | Contract pass rate | Agreement | 95% interval | Mean cost |\n|---|---:|---:|---:|---:|\n${report.scores.map((score) => `| ${score.provider}:${score.model} | ${pct(score.passRate)} | ${pct(score.agreement)} | ${pct(score.agreementLow)}–${pct(score.agreementHigh)} | ${usd(score.meanCostUsd)} |`).join('\n')}\n\nAgreement is not correctness; independent ground truth is recorded separately.`
  const best = report.scores.find((score) => score.agreementLow >= report.minAgreement)

  function showCases(group: Group, executionId?: string) {
    flushSync(() => setRequest({ group, nonce: (request?.nonce ?? 0) + 1 }))
    openCase(executionId)
  }

  return (
    <>
      <header className="run-heading">
        <div>
          <h2 data-state={proposed ? 'succeeded' : undefined}>
            {proposed && best
              ? `Evidence supports trying ${best.model}`
              : 'Not enough evidence to switch'}
          </h2>
          <div className="eval-report-actions" role="group" aria-label="Report actions">
            {onOpenDataset && reviewedCases > 0 && (
              <button
                type="button"
                className="btn"
                disabled={openingDataset}
                onClick={() => void openDataset()}
              >
                <Icon name="open" />
                {openingDataset ? 'Opening dataset…' : 'Open dataset'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={reviewTarget === 0}
              onClick={() => showCases('needs-review')}
            >
              Review next ({reviewTarget})
            </button>
            <Menu
              label="Report options"
              items={[
                {
                  label: 'Copy report ID',
                  icon: 'copy',
                  onSelect: () =>
                    void copyText(report.id).then(
                      () => setActionStatus('Report ID copied.'),
                      () => setActionStatus(`Clipboard unavailable. Report ID: ${report.id}`),
                    ),
                },
                {
                  label: 'Copy evidence',
                  icon: 'copy',
                  onSelect: () =>
                    void copyText(evidenceMarkdown).then(
                      () => setActionStatus('Evidence copied as Markdown.'),
                      () => {
                        downloadText(evidenceMarkdown, `${report.id}-evidence.md`)
                        setActionStatus('Clipboard unavailable. Evidence downloaded as a Markdown file.')
                      },
                    ),
                },
                {
                  label: downloadingLabeled
                    ? 'Preparing download…'
                    : reviewedCases === 0
                      ? 'Download labeled report (record a verdict first)'
                      : 'Download labeled report',
                  icon: 'download',
                  disabled: reviewedCases === 0 || downloadingLabeled,
                  onSelect: () => void downloadLabeled(),
                },
              ]}
            />
          </div>
        </div>
        <p>
          {report.worker} · {cases(report.cases)} already answered by{' '}
          <span title={report.reference}>{modelName(report.reference)}</span>,
          sent again to {report.scores.length === 1 ? 'one model' : `${report.scores.length} models`} · {when(report.createdAt)}
        </p>
        <p role="status">
          {actionStatus}
          {showLabeledLink && <> <a href={labeledUrl} target="_blank" rel="noreferrer">Open direct download</a></>}
        </p>
      </header>
      {(report.partial || report.cancelled) && (
        <p className="eval-warning">
          {report.cancelled
            ? 'This evaluation was stopped early.'
            : 'This evaluation hit its spend limit.'}{' '}
          {report.notRun ?? 0} answers were not requested, so these results
          cover only part of the cases.
        </p>
      )}
      {report.cases < 10 && (
        <p className="eval-warning">
          {cases(report.cases)} is too few to conclude anything: read the
          answers below case by case. Record at least 15 runs of this step
          before trusting the numbers.
        </p>
      )}

      <div className="eval-report">
      <section aria-labelledby="eval-models-title">
        <h3 id="eval-models-title">How often each model gave the same {fields}</h3>
        <p>
          The marker is the share that matched. The solid part is what the
          evidence supports so far: a model is ready to try when it reaches the
          line.
        </p>
        <div className="eval-cards">
        {report.scores.map((s) => {
          const name = `${s.provider}:${s.model}`
          const mine = report.rows.filter((r) => candidateOf(r) === name)
          const agreed = mine.filter((r) => r.agree).length
          const failed = mine.filter((r) => r.status === 'error')
          const invalid = mine.filter(
            (r) => r.status === 'contract_violation',
          ).length
          const answered = mine.length - failed.length
          // Against what the same cases cost with the model that answered them.
          const saved =
            report.referenceCostUsd && s.meanCostUsd > 0
              ? 1 - s.meanCostUsd / (report.referenceCostUsd / report.cases)
              : undefined
          const reviewed = mine.filter((r) =>
            report.annotations?.some(
              (a) => a.executionId === r.executionId && a.node === r.node,
            ),
          )
          const humanCorrect = reviewed.filter((r) => {
            const annotation = report.annotations?.find(
              (a) => a.executionId === r.executionId && a.node === r.node,
            )
            return annotation && verdictLabel(r.values?.[0]) === annotation.expected
          }).length
          return (
            <article key={name} className="eval-card" aria-label={name}>
              <header>
                <div>
                  <h3 title={name}>{modelName(name)}</h3>
                  <span>{providerOf(name)}</span>
                </div>
                {answered > 0 && (
                  <Verdict tone={s.agreementLow >= report.minAgreement ? 'go' : 'wait'}>
                    {s.agreementLow >= report.minAgreement
                      ? 'Meets threshold'
                      : 'Not enough evidence yet'}
                  </Verdict>
                )}
              </header>
              {answered > 0 && (
                <p className="eval-figure">
                  {Math.round((agreed / mine.length) * 100)}
                  <span>%</span>
                  <small>{agreed} of {mine.length} answers match</small>
                </p>
              )}
              {answered === 0 ? (
                <>
                  <Verdict tone="stop">No answers</Verdict>
                  <p className="eval-help">
                    All {failed.length} {failed.length === 1 ? 'call' : 'calls'}{' '}
                    failed, so nothing was compared.
                  </p>
                  {failed[0]?.error && (
                    <p className="eval-error-text">{failed[0].error}</p>
                  )}
                  <p className="eval-help">
                    Usually a missing API key or a model server that is not
                    running where wee runs.
                  </p>
                </>
              ) : (
                <>
                  <Agreement
                    named={false}
                    goal={report.minAgreement}
                    candidates={[
                      {
                        name,
                        cases: mine.length,
                        agreed,
                        low: s.agreementLow,
                        high: s.agreementHigh,
                      },
                    ]}
                  />
                  {(failed.length > 0 || invalid > 0) && (
                    <p className="eval-error-text">
                      {[
                        failed.length > 0 &&
                          `${failed.length} ${failed.length === 1 ? 'call' : 'calls'} failed`,
                        invalid > 0 &&
                          `${invalid} ${invalid === 1 ? 'answer' : 'answers'} broke the output format`,
                      ]
                        .filter(Boolean)
                        .join(', ')}
                    </p>
                  )}
                  <dl className="eval-facts">
                    <div>
                      <dt>Cost per case</dt>
                      <dd>
                        {usd(s.meanCostUsd)}
                        {saved !== undefined && (
                          <span
                            className="eval-pill"
                            data-tone={saved > 0 ? 'go' : 'wait'}
                            title={`than ${modelName(report.reference)} on the same cases`}
                          >
                            {pct(Math.abs(saved))} {saved > 0 ? 'less' : 'more'}
                            <span className="sr-only"> than {modelName(report.reference)}</span>
                          </span>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Time per case</dt>
                      <dd>{secs(s.meanLatencyMs)}</dd>
                    </div>
                    {reviewed.length > 0 && (
                      <div>
                        <dt>Human-reviewed</dt>
                        <dd>{humanCorrect}/{reviewed.length} correct</dd>
                      </div>
                    )}
                  </dl>
                </>
              )}
            </article>
          )
        })}
      </div>
      </section>

      <CaseMap report={report} onOpenCase={(id) => showCases('all', id)} />

      <div className="eval-cards">
        <section className="eval-card eval-proof" aria-label="Proof progress">
          <header>
            <h3>Proof progress</h3>
            <Verdict tone={enoughReviewed ? 'go' : 'wait'}>
              {enoughReviewed ? 'Ready for evidence' : 'Review in progress'}
            </Verdict>
          </header>
          <ol>
            <ProofItem
              value={report.cases}
              goal={MIN_REFERENCE_CASES}
            >
              {Math.min(report.cases, MIN_REFERENCE_CASES)} /{' '}
              {MIN_REFERENCE_CASES} reference cases recorded
            </ProofItem>
            <ProofItem
              value={reviewedDisagreements}
              goal={MIN_DISAGREEMENTS_REVIEWED}
            >
              {Math.min(reviewedDisagreements, MIN_DISAGREEMENTS_REVIEWED)} /{' '}
              {MIN_DISAGREEMENTS_REVIEWED} disagreements reviewed
            </ProofItem>
            <ProofItem value={Number(completed)} goal={1}>
              Evaluation completed within cap
            </ProofItem>
            <ProofItem value={Math.min(reviewedCases, 1)} goal={1}>
              Labeled evidence saved
            </ProofItem>
          </ol>
        </section>
        <section className="eval-card" aria-label="Evaluation summary">
          <h3>What this means</h3>
          <p>{report.recommendation}</p>
          <p>
            The same answer as {modelName(report.reference)} is not proof of a
            correct one. Read each disagreement and record your own verdict.
            Nothing was changed: you decide.
          </p>
          <dl className="eval-facts">
            <div>
              <dt>Spent here</dt>
              <dd>{usd(report.spentUsd)}</dd>
            </div>
            <div>
              <dt>{modelName(report.reference)} cost for the same cases</dt>
              <dd>{report.referenceCostUsd ? usd(report.referenceCostUsd) : 'Not recorded'}</dd>
            </div>
          </dl>
        </section>
      </div>
      </div>

      <Cases
        id="eval-review-cases"
        rows={report.rows}
        agree={report.agree}
        reference={report.reference}
        runs={report.runs}
        outputs={report.outputs}
        annotations={report.annotations}
        onSaveAnnotation={onSaveAnnotation}
        onOpenSourceRun={onOpenSourceRun}
        request={request}
        title="Evidence by case"
      />

      <details className="eval-details">
        <summary>Technical details</summary>
        <dl className="eval-facts">
          <div>
            <dt>Report</dt>
            <dd>
              <code>{report.id}</code>
            </dd>
          </div>
          <div>
            <dt>Spent</dt>
            <dd>
              {usd(report.spentUsd)} of a ${report.maxCostUsd.toFixed(2)}{' '}
              limit
            </dd>
          </div>
          <div>
            <dt>To propose a switch</dt>
            <dd>
              valid output in at least {pct(report.minPassRate)} of cases, and
              the same answer in at least {pct(report.minAgreement)} with 95%
              confidence
            </dd>
          </div>
          {report.skipped && report.skipped.length > 0 && (
            <div>
              <dt>Runs left out</dt>
              <dd>
                {report.skipped.length} (a repeated input, or one that could not
                be rebuilt)
              </dd>
            </div>
          )}
        </dl>
        <button
          type="button"
          className="btn"
          onClick={() =>
            downloadText(
              JSON.stringify(
                { ...report, runs: undefined, outputs: undefined },
                null,
                2,
              ),
              `${report.id}.json`,
            )
          }
        >
          <Icon name="download" />
          Download report JSON
        </button>
      </details>
    </>
  )
}

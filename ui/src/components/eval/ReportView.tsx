import { useEffect, useState, type ReactNode } from 'react'
import { downloadText } from '../../download'
import {
  fetchEvalLabeledReport,
  fetchEvalReport,
  saveEvalAnnotation,
  type EvalReport,
  type EvalAnnotation,
} from '../../liveClient'
import { useLive } from '../../liveStore'
import { Cases } from './Cases'
import {
  MIN_DISAGREEMENTS_REVIEWED,
  MIN_REFERENCE_CASES,
  candidateOf,
  caseSource,
  copyText,
  message,
  modelName,
  needsVerdict,
  pct,
  providerOf,
  secs,
  usd,
  verdictLabel,
  when,
} from './shared'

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
      <button type="button" className="eval-back" onClick={onBack}>
        ← Evaluations
      </button>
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

function ProofItem({ done, children }: { done: boolean; children: ReactNode }) {
  return (
    <li data-done={done}>
      <span aria-hidden="true">{done ? '✓' : '○'}</span>
      <span className="eval-sr-only">{done ? 'Done: ' : 'To do: '}</span>
      <strong>{children}</strong>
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
  const proposed = report.recommendation.startsWith('Proposed')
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
  const enoughCases = report.cases >= MIN_REFERENCE_CASES
  const completed = !report.partial && !report.cancelled
  const enoughReviewed = reviewedDisagreements >= MIN_DISAGREEMENTS_REVIEWED
  const [reviewNextNonce, setReviewNextNonce] = useState(0)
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
  return (
    <>
      <div className="eval-report-heading">
        <div>
          <h2 className="eval-page-title">Results for {report.worker}</h2>
          <p className="eval-help">Report <code>{report.id}</code> · {reviewedCases} reviewed</p>
        </div>
        <div className="eval-report-actions" role="group" aria-label="Report actions">
          {onOpenDataset && reviewedCases > 0 && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={openingDataset}
              onClick={() => void openDataset()}
            >
              {openingDataset ? 'Opening dataset…' : 'Open dataset'}
            </button>
          )}
          <button
            type="button"
            className="btn"
            onClick={() =>
              void copyText(report.id).then(
                () => setActionStatus('Report ID copied.'),
                () => setActionStatus(`Clipboard unavailable. Report ID: ${report.id}`),
              )
            }
          >
            Copy report ID
          </button>
          <button
            type="button"
            className="btn"
            onClick={() =>
              void copyText(evidenceMarkdown).then(
                () => setActionStatus('Evidence copied as Markdown.'),
                () => {
                  downloadText(evidenceMarkdown, `${report.id}-evidence.md`)
                  setActionStatus('Clipboard unavailable. Evidence downloaded as a Markdown file.')
                },
              )
            }
          >
            Copy evidence
          </button>
          <button
            type="button"
            className="btn"
            disabled={reviewedCases === 0 || downloadingLabeled}
            title={reviewedCases === 0 ? 'Record at least one verdict first' : undefined}
            onClick={() => void downloadLabeled()}
          >
            {downloadingLabeled ? 'Preparing download…' : 'Download labeled report'}
          </button>
        </div>
      </div>
      <p className="eval-help" role="status">
        {actionStatus}
        {showLabeledLink && <> <a href={labeledUrl} target="_blank" rel="noreferrer">Open direct download</a></>}
      </p>
      <p className="eval-subtitle">
        {cases(report.cases)}. Each one is an input{' '}
        <strong title={report.reference}>{modelName(report.reference)}</strong>{' '}
        already answered, sent again to the models below. Two answers count as
        the same when their <code>{fields}</code> match. ·{' '}
        {when(report.createdAt)}
      </p>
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

      <section className="eval-report-overview" aria-label="Evaluation summary">
        <div className="eval-overview-decision">
          <span className="eval-overview-label">Decision</span>
          <strong>
            {proposed
              ? 'Evidence supports trying a different model'
              : 'Not enough evidence to switch.'}
          </strong>
          <p>{report.recommendation}</p>
        </div>
        <dl className="eval-overview-stats">
          <div>
            <dt>Cases</dt>
            <dd>{report.cases}</dd>
          </div>
          <div>
            <dt>Models compared</dt>
            <dd>{report.scores.length}</dd>
          </div>
          <div>
            <dt>Spent</dt>
            <dd>{usd(report.spentUsd)}</dd>
          </div>
          <div>
            <dt>Reference cost</dt>
            <dd>{usd(report.referenceCostUsd ?? 0)}</dd>
          </div>
        </dl>
      </section>

      <section className="eval-review-banner" aria-label="Ground truth review">
        <div>
          <strong>Review ground truth</strong>
          <p>
            Model agreement is not correctness. Read each disagreement and
            record your independent verdict with a reason.
          </p>
        </div>
        <div className="eval-review-progress">
          <strong>{reviewedCases} / {report.cases}</strong>
          <span>cases reviewed</span>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setReviewNextNonce((nonce) => nonce + 1)
              const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
              document.getElementById('eval-review-cases')?.scrollIntoView?.({ behavior: reduce ? 'auto' : 'smooth' })
            }}
          >
            Review next ({reviewTarget})
          </button>
        </div>
      </section>

      <section className="eval-proof-checklist" aria-label="Proof progress">
        <div className="eval-proof-heading">
          <div>
            <strong>Proof progress</strong>
            <p>Evidence needed to close this evaluation.</p>
          </div>
          <span className={`eval-chip ${enoughReviewed ? 'eval-chip-agree' : 'eval-chip-reference'}`}>
            {enoughReviewed ? 'Ready for evidence' : 'Review in progress'}
          </span>
        </div>
        <ol>
          <ProofItem done={enoughCases}>
            {Math.min(report.cases, MIN_REFERENCE_CASES)} / {MIN_REFERENCE_CASES} reference cases recorded
          </ProofItem>
          <ProofItem done={completed}>Evaluation completed within cap</ProofItem>
          <ProofItem done={enoughReviewed}>
            {Math.min(reviewedDisagreements, MIN_DISAGREEMENTS_REVIEWED)} / {MIN_DISAGREEMENTS_REVIEWED} disagreements reviewed
          </ProofItem>
          <ProofItem done={reviewedCases > 0}>Labeled evidence saved</ProofItem>
        </ol>
      </section>

      <div className="eval-section-heading">
        <div>
          <h3 className="eval-section-title">Candidate comparison</h3>
          <p className="eval-help">
            Candidates are compared with <strong>{modelName(report.reference)}</strong> on <strong>{fields}</strong>.
            Reference spend is shown separately from evaluation spend.
          </p>
        </div>
      </div>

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
              <div className="eval-card-heading">
                <h3 title={name}>
                  {modelName(name)} <small>{providerOf(name)}</small>
                </h3>
                <span className={`eval-chip ${s.agreementLow >= report.minAgreement ? 'eval-chip-agree' : 'eval-chip-different'}`}>
                  {s.agreementLow >= report.minAgreement ? 'Meets threshold' : 'Needs review'}
                </span>
              </div>
              {answered === 0 ? (
                <>
                  <p className="eval-big eval-bad">No answers</p>
                  <p>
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
                  <p className="eval-big">
                    {pct(mine.length ? agreed / mine.length : 0)}
                  </p>
                  <p>
                    {agreed} of {mine.length} cases matched on {fields}
                  </p>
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
                      <dd>{usd(s.meanCostUsd)}</dd>
                    </div>
                    <div>
                      <dt>Time per case</dt>
                      <dd>{secs(s.meanLatencyMs)}</dd>
                    </div>
                    {s.n >= 10 && (
                      <div>
                        <dt>Same answer, likely</dt>
                        <dd>
                          {pct(s.agreementLow)}–{pct(s.agreementHigh)}
                        </dd>
                      </div>
                    )}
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

      <p className="eval-verdict">
        Nothing was changed; you decide. The same answer as{' '}
        {modelName(report.reference)} is not proof of a correct one: read the
        evidence below.
      </p>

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
        reviewNextNonce={reviewNextNonce}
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
              {usd(report.spentUsd)} of a US$ {report.maxCostUsd.toFixed(2)}{' '}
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
          Download report JSON
        </button>
      </details>
    </>
  )
}

import { type ReactNode } from 'react'
import { type EvalJob, type EvalReportSummary } from '../../liveClient'
import {
  DEFAULT_MIN_AGREEMENT,
  MIN_REFERENCE_CASES,
  modelName,
  pct,
  secs,
  usd,
  when,
} from './shared'

type Tone = 'go' | 'wait' | 'stop'

const icons: Record<Tone, string> = {
  go: 'M8 2.25a5.75 5.75 0 1 0 0 11.5 5.75 5.75 0 0 0 0-11.5zM5.5 8.2l1.8 1.8 3.3-3.7',
  wait: 'M8 2.25a5.75 5.75 0 1 0 0 11.5 5.75 5.75 0 0 0 0-11.5zM8 5v3.2l2 1.3',
  stop: 'M8 2.25a5.75 5.75 0 1 0 0 11.5 5.75 5.75 0 0 0 0-11.5zM5.5 8h5',
}

/** Verdict says how something ended, with a mark beside the words. */
export function Verdict({
  tone,
  children,
}: {
  tone: Tone
  children: ReactNode
}) {
  return (
    <p className="eval-verdict" data-tone={tone}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path
          d={icons[tone]}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {children}
    </p>
  )
}

export interface Candidate {
  name: string
  cases: number
  agreed: number
  /** Where the true share likely is, with 95% confidence. */
  low?: number
  high?: number
  latencyMs?: number
  costUsd?: number
}

/** Agreement places each model on one 0–100% scale: a dot for the answers that
 *  matched, a band for how sure that is, and a line at the share needed. */
export function Agreement({
  candidates,
  goal,
  named = true,
}: {
  candidates: Candidate[]
  goal: number
  /** Off where the card around it already names the model and its share. */
  named?: boolean
}) {
  return (
    <div className="eval-scale">
      <ul>
        {candidates.map((c) => {
          const share = c.cases ? c.agreed / c.cases : 0
          const low = c.low ?? share
          const high = c.high ?? share
          return (
            <li key={c.name}>
              {named && <div>
                <span title={c.name}>{modelName(c.name)}</span>
                {c.cases > 0 && c.latencyMs !== undefined && (
                  <small>
                    {secs(c.latencyMs)}
                    {c.costUsd
                      ? ` and ${usd(c.costUsd)} per case`
                      : ' per case, free'}
                  </small>
                )}
                {c.cases > 0 ? (
                  <strong>
                    {c.agreed}/{c.cases}
                  </strong>
                ) : (
                  <small>No answers</small>
                )}
              </div>}
              <div
                className="eval-scale-track"
                data-met={c.cases > 0 && low >= goal}
                aria-hidden="true"
              >
                {c.cases > 0 && (
                  <>
                    <span
                      className="eval-scale-band"
                      style={{ left: `${low * 100}%`, right: `${100 - high * 100}%` }}
                    />
                    <span
                      className="eval-scale-dot"
                      style={{ left: `${share * 100}%` }}
                    />
                  </>
                )}
                <span
                  className="eval-scale-goal"
                  style={{ left: `${goal * 100}%` }}
                />
              </div>
            </li>
          )
        })}
      </ul>
      <div className="eval-scale-axis" aria-hidden="true">
        <span>0%</span>
        <span style={{ left: `${goal * 100}%` }}>{pct(goal)} needed</span>
      </div>
    </div>
  )
}

/** ReportCard is one finished evaluation: the verdict, then the evidence. */
export function ReportCard({
  report,
  onOpen,
}: {
  report: EvalReportSummary
  onOpen: () => void
}) {
  const results = report.results ?? []
  // Reports saved before the threshold was recorded carry none.
  const goal = report.minAgreement || DEFAULT_MIN_AGREEMENT
  const [tone, verdict]: [Tone, string] = results.every((r) => r.cases === 0)
    ? ['stop', 'Stopped before any model answered']
    : results.some((r) => (r.agreementLow ?? 0) >= goal) &&
        report.recommendation.startsWith('Proposed')
      ? ['go', 'Evidence supports trying a different model']
      : report.cases < MIN_REFERENCE_CASES
        ? ['wait', `Too few cases to decide: ${report.cases} of ${MIN_REFERENCE_CASES}`]
        : ['stop', 'No model matched often enough to switch']
  return (
    <article className="eval-card" data-evaluation={report.id}>
      <header>
        <h3>{report.worker}</h3>
        <time dateTime={report.createdAt}>{when(report.createdAt)}</time>
      </header>
      <Verdict tone={tone}>{verdict}</Verdict>
      <Agreement
        goal={goal}
        candidates={results.map((r) => ({
          name: r.candidate,
          cases: r.cases,
          agreed: r.agreed,
          low: r.agreementLow,
          high: r.agreementHigh,
          latencyMs: r.meanLatencyMs,
          costUsd: r.meanCostUsd,
        }))}
      />
      <footer>
        <p>
          {[
            `Against ${report.reference ? modelName(report.reference) : 'the original model'}`,
            report.spentUsd > 0 && `${usd(report.spentUsd)} spent`,
            `${report.reviewedCases ?? 0} of ${report.cases} reviewed`,
            report.cancelled
              ? 'stopped early'
              : report.partial && 'spend limit reached',
          ]
            .filter(Boolean)
            .join(', ')}
        </p>
        <button type="button" className="btn" onClick={onOpen}>
          View results
        </button>
      </footer>
    </article>
  )
}

/** JobCard is an evaluation that ended without a report. */
export function JobCard({ job, onOpen }: { job: EvalJob; onOpen: () => void }) {
  return (
    <article className="eval-card" data-evaluation={job.id}>
      <header>
        <h3>{job.request.worker}</h3>
        <time dateTime={job.startedAt}>{when(job.startedAt)}</time>
      </header>
      <Verdict tone="stop">
        {job.state === 'interrupted'
          ? `Interrupted after ${job.done} of ${job.total || '?'} answers`
          : `Failed: ${job.error ?? 'unknown error'}`}
      </Verdict>
      <progress
        max={job.total || 1}
        value={job.done}
        aria-label="Answers received"
      />
      <footer>
        <p>
          Against{' '}
          {job.request.reference
            ? modelName(job.request.reference)
            : 'the original model'}
        </p>
        <button type="button" className="btn" onClick={onOpen}>
          View evaluation
        </button>
      </footer>
    </article>
  )
}

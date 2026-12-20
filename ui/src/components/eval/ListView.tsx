import { type EvalJob, type EvalReportSummary, type EvalSource } from '../../liveClient'
import { modelName, usd, when, type View } from './shared'

export function ListView({
  sources,
  jobs,
  reports,
  onNew,
  onOpen,
  onOpenEditor,
}: {
  sources: EvalSource[] | null
  jobs: EvalJob[]
  reports: EvalReportSummary[]
  onNew: () => void
  onOpen: (v: View) => void
  onOpenEditor?: () => void
}) {
  // A finished job is listed through its report; one without a report alone.
  const unfinished = jobs.filter((j) => !j.reportId && j.state !== 'running')
  const usable = (sources ?? []).filter((s) => s.fields.length > 0)
  const nothingRecorded = sources !== null && usable.length === 0
  const inputs = usable.reduce((n, s) => n + s.inputs, 0)
  const first = reports.length === 0 && unfinished.length === 0
  const start = nothingRecorded ? (
    onOpenEditor && (
      <button type="button" className="btn btn-primary" onClick={onOpenEditor}>
        Go to the Editor and run a workflow
      </button>
    )
  ) : (
    <button
      type="button"
      className="btn btn-primary"
      onClick={onNew}
      disabled={sources === null}
    >
      New evaluation
    </button>
  )
  return (
    <>
      {first ? (
        <section
          className="evaluation-empty eval-hero"
          aria-labelledby="eval-intro-title"
        >
          <div>
            <h2 id="eval-intro-title">
              Would a cheaper model give the same answers?
            </h2>
            <p>
              Take what your AI steps already answered, ask other models the
              exact same thing, and see side by side where they agree.
            </p>
            <p className="eval-hero-status" role="status">
              {sources === null
                ? 'Looking for recorded runs…'
                : nothingRecorded
                  ? 'No AI step has run in this workspace yet, so there is nothing to compare. Run a workflow once, then come back.'
                  : `Ready: ${inputs} recorded ${inputs === 1 ? 'input' : 'inputs'} from ${usable.length} AI ${usable.length === 1 ? 'step' : 'steps'} in this workspace.`}
            </p>
            {start}
          </div>
          <dl
            className="evaluation-evidence-index"
            aria-label="Where everything comes from"
          >
            <div>
              <dt>The questions: your past runs</dt>
              <dd>
                Every time a workflow runs, wee saves what each AI step received
                and what it answered. Those saved inputs are what the other
                models get. Nothing to upload.
              </dd>
            </div>
            <div>
              <dt>The models: this computer or a provider</dt>
              <dd>
                Models served here by Ollama, LM Studio, or MLX are free.
                OpenAI, Anthropic, or a connection from Settings charge per
                call, up to a limit you set.
              </dd>
            </div>
            <div>
              <dt>The result: same answer or not</dt>
              <dd>
                For each input, what your current model said next to what the
                other one said, and how many matched.
              </dd>
            </div>
            <div>
              <dt>Your workflow: unchanged</dt>
              <dd>Nothing switches models on its own. You decide.</dd>
            </div>
          </dl>
        </section>
      ) : null}
      {(reports.length > 0 || unfinished.length > 0) && (
        <section aria-labelledby="eval-past-title">
          <h2 id="eval-past-title" className="eval-section-title">
            Past evaluations
          </h2>
          <div className="eval-history-grid">
                {unfinished.map((j) => (
                  <article key={j.id} className="eval-history-card">
                    <div className="eval-history-card-head">
                      <span className="eval-tag">In progress</span>
                      <time>{when(j.startedAt)}</time>
                    </div>
                    <h3>{j.request.worker}</h3>
                    <p className="eval-help">
                      Comparing against {j.request.reference ? modelName(j.request.reference) : 'the original model'}.
                    </p>
                    <p className="eval-history-status">
                      {j.state === 'interrupted'
                        ? `Interrupted after ${j.done} of ${j.total || '?'} answers`
                        : `Failed: ${j.error ?? 'unknown error'}`}
                    </p>
                    <button type="button" className="btn" onClick={() => onOpen({ kind: 'job', id: j.id })}>
                      View evaluation
                    </button>
                  </article>
                ))}
                {reports.map((r) => (
                  <article key={r.id} className="eval-history-card">
                    <div className="eval-history-card-head">
                      <span className={`eval-tag ${r.partial || r.cancelled ? 'eval-tag-warning' : 'eval-tag-success'}`}>
                        {r.cancelled ? 'Stopped' : r.partial ? 'Partial' : 'Complete'}
                      </span>
                      <time>{when(r.createdAt)}</time>
                    </div>
                    <h3>{r.worker}</h3>
                    <p className="eval-help">
                      Reference <strong>{modelName(r.reference)}</strong> · {r.cases} {r.cases === 1 ? 'case' : 'cases'}
                    </p>
                    <div className="eval-history-models">
                      {(r.results ?? []).map((x) => (
                        <span key={x.candidate} className="eval-chip eval-chip-different">
                          <small>{modelName(x.candidate)}</small>
                          <strong>{x.agreed}/{x.cases}</strong>
                        </span>
                      ))}
                    </div>
                    <dl className="eval-mini-stats">
                      <div><dt>Reference cost</dt><dd>{usd(r.referenceCostUsd ?? 0)}</dd></div>
                      <div><dt>Evaluation cost</dt><dd>{usd(r.spentUsd)}</dd></div>
                      <div><dt>Reviewed</dt><dd>{r.reviewedCases ?? 0}/{r.cases}</dd></div>
                    </dl>
                    <button type="button" className="btn" onClick={() => onOpen({ kind: 'report', id: r.id })}>
                      View results
                    </button>
                  </article>
                ))}
          </div>
        </section>
      )}
    </>
  )
}

/** ModelGroup is one place models can come from, for the "models to try" step. */
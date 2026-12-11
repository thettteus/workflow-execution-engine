import { type EvalJob } from '../../liveClient'
import { Cases } from './Cases'
import { modelName, usd } from './shared'

export function JobView({
  job,
  onBack,
  onOpenSourceRun,
  onCancel,
}: {
  job?: EvalJob
  onBack: () => void
  onOpenSourceRun: (id: string) => Promise<boolean>
  onCancel: () => void
}) {
  return (
    <section aria-label="Evaluation">
      <button type="button" className="eval-back" onClick={onBack}>
        ← Evaluations
      </button>
      {!job ? (
        <p className="eval-help">Loading…</p>
      ) : (
        <>
          <div className="eval-job-heading">
            <div>
              <span className="eval-overview-label">
                {job.state === 'running'
                  ? 'Evaluation in progress'
                  : 'Evaluation'}
              </span>
              <h2 className="eval-page-title">{job.request.worker}</h2>
              <p className="eval-subtitle">
                Comparing {job.request.candidates.map(modelName).join(', ')}{' '}
                against{' '}
                {modelName(job.request.reference ?? 'the original model')}.
              </p>
            </div>
            {job.state === 'running' && (
              <button type="button" className="btn" onClick={onCancel}>
                Stop evaluation
              </button>
            )}
          </div>
          {job.state === 'running' ? (
            <section
              className="eval-job-progress"
              aria-label="Evaluation progress"
            >
              <div className="eval-job-progress-heading">
                <strong>
                  {job.done} of {job.total || '…'} answers received
                </strong>
                <span>{usd(job.spentUsd)} spent</span>
              </div>
              <progress
                max={job.total || 1}
                value={job.done}
                aria-label="Answers received"
              />
              {job.rows?.length ? (
                <p className="eval-help">
                  Answers are appearing below as each model finishes.
                </p>
              ) : (
                <p className="eval-job-empty" role="status">
                  The first answers will appear here as soon as a model
                  responds.
                </p>
              )}
            </section>
          ) : (
            <p className="eval-subtitle">
              {job.state === 'interrupted'
                ? 'The service stopped during this evaluation. Answers received and their cost were kept; start a new evaluation to finish.'
                : `It failed: ${job.error ?? 'unknown error'}.`}{' '}
              {job.done} of {job.total || '?'} answers, {usd(job.spentUsd)}{' '}
              spent.
            </p>
          )}
          {(job.state !== 'running' || (job.rows?.length ?? 0) > 0) && (
            <Cases
              rows={job.rows ?? []}
              agree={job.request.agree}
              reference={job.request.reference ?? 'Original model'}
              onOpenSourceRun={onOpenSourceRun}
              initialGroup={job.state === 'running' ? 'all' : undefined}
              title={
                job.state === 'running' ? 'Live evidence' : 'Evidence by case'
              }
            />
          )}
        </>
      )}
    </section>
  )
}

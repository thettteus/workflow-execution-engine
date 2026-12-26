import { type EvalJob } from '../../liveClient'
import { BackLink } from '../BackLink'
import { Segments } from './Card'
import { Cases } from './Cases'
import { modelName, usd } from './shared'
import { Icon } from '../Icon'

export function JobView({
  job,
  loading,
  onBack,
  onOpenSourceRun,
  onCancel,
}: {
  job?: EvalJob
  loading: boolean
  onBack: () => void
  onOpenSourceRun: (id: string) => Promise<boolean>
  onCancel: () => void
}) {
  return (
    <section aria-label="Evaluation">
      <BackLink onBack={onBack}>Evaluations</BackLink>
      {!job ? (
        <p className="eval-help">
          {loading ? 'Loading…' : 'This evaluation is not on this server.'}
        </p>
      ) : (
        <>
          <header className="run-heading">
            <div>
              <h2 data-state={job.state === 'failed' ? 'failed' : undefined}>
                {job.state === 'running'
                  ? 'Evaluation in progress'
                  : job.state === 'interrupted'
                    ? `Interrupted after ${job.done} of ${job.total || '?'} answers`
                    : 'Evaluation failed'}
              </h2>
              {job.state === 'running' && (
                <button type="button" className="btn" onClick={onCancel}>
                  <Icon name="stop" />
                  Stop evaluation
                </button>
              )}
            </div>
            <p>
              {job.request.worker} · comparing{' '}
              {job.request.candidates.map(modelName).join(', ')} against{' '}
              {modelName(job.request.reference ?? 'the original model')}
            </p>
          </header>
          {job.state === 'running' ? (
            <section
              className="eval-card"
              aria-label="Evaluation progress"
            >
              <header>
                <h3>
                  {job.done} of {job.total || '…'} answers received
                </h3>
                <span>{usd(job.spentUsd)} spent</span>
              </header>
              <Segments
                value={job.done}
                total={job.total}
                label="Answers received"
              />
              {job.rows?.length ? (
                <p className="eval-help">
                  Answers are appearing below as each model finishes.
                </p>
              ) : (
                <p className="eval-help" role="status">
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

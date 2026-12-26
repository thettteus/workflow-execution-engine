import { useCallback, useEffect, useState } from 'react'
import {
  cancelEval,
  fetchEvalHistory,
  fetchEvalJob,
  fetchEvalSources,
  startEval,
  type EvalJob,
  type EvalReportSummary,
  type EvalSource,
} from '../liveClient'
import { detailOf } from '../browserHistory'
import { useEscape } from '../core/keyboard'
import { transition } from '../core/transition'
import { useKept } from '../kept'
import { useLive } from '../liveStore'
import { Segments } from './eval/Card'
import { JobView } from './eval/JobView'
import { ListView } from './eval/ListView'
import { NewEvaluation } from './eval/NewEvaluation'
import { ReportLoader, type OpenDataset } from './eval/ReportView'
import { message, modelName, usd, type View } from './eval/shared'
import { Icon } from './Icon'

// EvalRuns answers "would another model give the same answers?" from the
// workspace's recorded runs: start an evaluation, follow it, and read saved
// results (REQ-ROUTE-13). Reading results calls no model.
export function EvalRuns({
  onOpenSourceRun,
  onOpenSettings,
  onOpenEditor,
  onOpenDataset,
  onRegisterPrimaryAction,
}: {
  onOpenSourceRun: (id: string) => Promise<boolean>
  onOpenSettings?: () => void
  onOpenEditor?: () => void
  onOpenDataset?: OpenDataset
  onRegisterPrimaryAction?: (
    action: { label: string; onClick: () => void } | null,
  ) => void
}) {
  const baseUrl = useLive((s) => s.serverUrl)
  const [view, setView] = useKept<View>(detailOf('evaluations'), { kind: 'list' })
  const [sources, setSources] = useState<EvalSource[] | null>(null)
  const [jobs, setJobs] = useState<EvalJob[]>([])
  const [reports, setReports] = useState<EvalReportSummary[]>([])
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(
    () =>
      Promise.all([fetchEvalSources(baseUrl), fetchEvalHistory(baseUrl)]).then(
        ([s, h]) => {
          setSources(s)
          setJobs(h.jobs)
          setReports(h.reports)
          setError(null)
        },
        (e: unknown) => setError(message(e)),
      ),
    [baseUrl],
  )

  useEffect(() => {
    void reload()
  }, [reload])

  const running = jobs.find((j) => j.state === 'running') ?? null
  const runningId = running?.id

  // The page of an evaluation shows its results once it has any, also to someone
  // who comes back after it ended. It stays the same place, so Back leaves it.
  const job =
    view.kind === 'job' ? jobs.find((j) => j.id === view.id) : undefined
  const reportId = view.kind === 'report' ? view.id : job?.reportId

  // Follow the running evaluation.
  useEffect(() => {
    if (!runningId) return
    const timer = window.setInterval(() => {
      fetchEvalJob(baseUrl, runningId).then(
        (j) => {
          setJobs((all) => all.map((x) => (x.id === j.id ? j : x)))
          if (j.state !== 'running') void reload()
        },
        () => undefined,
      )
    }, 1000)
    return () => window.clearInterval(timer)
  }, [baseUrl, runningId, reload])

  const open = (next: View) => transition(() => setView(next), 'forward')

  useEffect(() => {
    const canStart = (sources ?? []).some((s) => s.fields.length > 0)
    if (view.kind === 'list' && canStart && !running && onRegisterPrimaryAction) {
      onRegisterPrimaryAction({
        label: 'New evaluation',
        onClick: () => transition(() => setView({ kind: 'new' }), 'forward'),
      })
    } else {
      onRegisterPrimaryAction?.(null)
    }
    return () => onRegisterPrimaryAction?.(null)
  }, [onRegisterPrimaryAction, running, sources, view.kind, setView])

  function back() {
    const from = reportId ?? (view.kind === 'job' ? view.id : '')
    transition(() => setView({ kind: 'list' }), 'back')
    // Return to the card that was opened, also for the keyboard.
    window.setTimeout(
      () =>
        document
          .querySelector<HTMLElement>(`[data-evaluation="${CSS.escape(from)}"] .btn`)
          ?.focus(),
      50,
    )
  }
  useEscape(view.kind === 'report' || view.kind === 'job', back)

  return (
    <div className="evaluation-content eval-page">
      {error && (
        <p className="evaluation-error" role="alert">
          {error}
        </p>
      )}
      {running && view.kind !== 'job' && (
        <RunningBanner
          job={running}
          onCancel={() =>
            void cancelEval(baseUrl, running.id).catch((e: unknown) =>
              setError(message(e)),
            )
          }
        />
      )}
      {view.kind === 'list' && (
        <ListView
          sources={sources}
          jobs={jobs}
          reports={reports}
          onNew={() => open({ kind: 'new' })}
          onOpen={open}
          onOpenEditor={onOpenEditor}
        />
      )}
      {view.kind === 'new' && (
        <NewEvaluation
          sources={sources ?? []}
          busy={running !== null}
          onOpenSettings={onOpenSettings}
          onBack={back}
          onStart={async (req) => {
            const started = await startEval(baseUrl, req)
            setJobs((all) => [started, ...all])
            setView({ kind: 'job', id: started.id })
          }}
        />
      )}
      {reportId && (
        <ReportLoader
          key={reportId}
          id={reportId}
          onBack={back}
          onOpenSourceRun={onOpenSourceRun}
          onOpenDataset={onOpenDataset}
        />
      )}
      {view.kind === 'job' && !reportId && (
        <JobView
          job={job}
          loading={sources === null}
          onBack={back}
          onOpenSourceRun={onOpenSourceRun}
          onCancel={() => {
            if (running)
              void cancelEval(baseUrl, running.id).catch((e: unknown) =>
                setError(message(e)),
              )
          }}
        />
      )}
    </div>
  )
}

function RunningBanner({
  job,
  onCancel,
}: {
  job: EvalJob
  onCancel: () => void
}) {
  return (
    <section className="eval-card" aria-label="Evaluation in progress">
      <header>
        <h3>
          Trying {job.request.candidates.map(modelName).join(', ')} on{' '}
          {job.request.worker}
        </h3>
        <button type="button" className="btn" onClick={onCancel}>
          <Icon name="stop" />
          Stop
        </button>
      </header>
      <Segments value={job.done} total={job.total} label="Answers received" />
      <p className="eval-help">
        {job.done} of {job.total || '…'} answers, {usd(job.spentUsd)} spent of
        a ${job.request.maxCostUsd.toFixed(2)} limit
      </p>
    </section>
  )
}

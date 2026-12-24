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
import { useEscape } from '../core/keyboard'
import { transition } from '../core/transition'
import { useLive } from '../liveStore'
import { Segments } from './eval/Card'
import { JobView } from './eval/JobView'
import { ListView } from './eval/ListView'
import { NewEvaluation } from './eval/NewEvaluation'
import { ReportLoader, type OpenDataset } from './eval/ReportView'
import { message, modelName, usd, type View } from './eval/shared'

// EvalRuns answers "would another model give the same answers?" from the
// workspace's recorded runs: start an evaluation, follow it, and read saved
// results (REQ-ROUTE-13). Reading results calls no model.
export function EvalRuns({
  onOpenSourceRun,
  onOpenSettings,
  onOpenEditor,
  onOpenDataset,
  initialReportId,
  onRegisterPrimaryAction,
}: {
  onOpenSourceRun: (id: string) => Promise<boolean>
  onOpenSettings?: () => void
  onOpenEditor?: () => void
  onOpenDataset?: OpenDataset
  initialReportId?: string
  onRegisterPrimaryAction?: (
    action: { label: string; onClick: () => void } | null,
  ) => void
}) {
  const baseUrl = useLive((s) => s.serverUrl)
  const [view, setView] = useState<View>(
    initialReportId ? { kind: 'report', id: initialReportId } : { kind: 'list' },
  )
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

  // Follow the running evaluation; when it ends, show its results to a user
  // still waiting on it.
  useEffect(() => {
    if (!runningId) return
    const timer = window.setInterval(() => {
      fetchEvalJob(baseUrl, runningId).then(
        (j) => {
          setJobs((all) => all.map((x) => (x.id === j.id ? j : x)))
          if (j.state === 'running') return
          void reload()
          setView((v) =>
            v.kind === 'job' && v.id === j.id && j.reportId
              ? { kind: 'report', id: j.reportId }
              : v,
          )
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
  }, [onRegisterPrimaryAction, running, sources, view.kind])

  function back() {
    const from = view.kind === 'report' || view.kind === 'job' ? view.id : ''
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
      {view.kind === 'report' && (
        <ReportLoader
          key={view.id}
          id={view.id}
          onBack={back}
          onOpenSourceRun={onOpenSourceRun}
          onOpenDataset={onOpenDataset}
        />
      )}
      {view.kind === 'job' && (
        <JobView
          job={jobs.find((j) => j.id === view.id)}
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

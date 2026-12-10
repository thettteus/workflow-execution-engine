import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from 'react'

import { downloadText } from '../download'
import {
  cancelEval,
  fetchEvalHistory,
  fetchEvalLabeledReport,
  fetchEvalJob,
  fetchEvalReport,
  fetchConnectionModels,
  fetchEvalSources,
  fetchLocalModels,
  fetchSettings,
  saveEvalAnnotation,
  startEval,
  type EvalJob,
  type EvalReport,
  type EvalAnnotation,
  type EvalReportSummary,
  type EvalRequest,
  type EvalRow,
  type EvalSource,
} from '../liveClient'
import { useLive } from '../liveStore'
import { KNOWN_PROVIDER_OPTIONS } from '../modelSelection'

const pct = (n: number) => `${Math.round(n * 100)}%`
const usd = (n: number) => (n === 0 ? 'free' : `US$ ${n.toFixed(4)}`)
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`
const when = (iso: string) => iso.replace('T', ' ').slice(0, 16)
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** modelName shows "local-mlx:mlx-community/Qwen3-4B-4bit" as "Qwen3-4B-4bit". */
function modelName(ref: string): string {
  const model = ref.includes(':') ? ref.slice(ref.indexOf(':') + 1) : ref
  return model.split('/').pop() || ref
}

function modelVersionDate(ref: string): string | null {
  return /-(\d{4}-\d{2}-\d{2})$/.exec(modelName(ref))?.[1] ?? null
}

function modelShortName(ref: string): string {
  const name = modelName(ref)
  return name.replace(/-\d{4}-\d{2}-\d{2}$/, '')
}

function modelFamily(ref: string): string {
  const name = modelName(ref)
  const gpt = /^gpt-(\d+)/i.exec(name)
  if (gpt) return `GPT-${gpt[1]}`
  if (/^o\d/i.test(name)) return 'o-series'
  return 'Other models'
}

function groupEvaluationModels(models: string[]) {
  const grouped = new Map<string, string[]>()
  for (const model of models) {
    const family = modelFamily(model)
    grouped.set(family, [...(grouped.get(family) ?? []), model])
  }
  return [...grouped.entries()]
    .sort(([left], [right]) => {
      const leftNumber = /^GPT-(\d+)$/.exec(left)?.[1]
      const rightNumber = /^GPT-(\d+)$/.exec(right)?.[1]
      if (leftNumber && rightNumber)
        return Number(leftNumber) - Number(rightNumber)
      if (leftNumber) return -1
      if (rightNumber) return 1
      if (left === 'o-series') return -1
      if (right === 'o-series') return 1
      return left.localeCompare(right)
    })
    .map(
      ([label, entries]) =>
        [
          label,
          entries.sort((left, right) =>
            modelShortName(left).localeCompare(
              modelShortName(right),
              undefined,
              {
                numeric: true,
              },
            ),
          ),
        ] as const,
    )
}

// The reference, under any provider that serves the same model, is not a candidate.
const modelOf = (ref: string) => ref.slice(ref.indexOf(':') + 1)

const providerOf = (ref: string) =>
  ref.startsWith('local-') ? 'local' : ref.split(':')[0]

const answer = (vs?: unknown[]) =>
  vs && vs.length > 0
    ? vs.map((v) => (v == null ? 'no answer' : String(v))).join(' · ')
    : 'no answer'

const candidateOf = (r: EvalRow) => `${r.provider}:${r.model}`

function verdictLabel(value: unknown): 'A' | 'B' | 'C' | undefined {
  const normalized = String(value ?? '').toLowerCase().replace('_', '-')
  if (normalized === 'a' || normalized === 'approve') return 'A'
  if (normalized === 'b' || normalized === 'comment') return 'B'
  if (normalized === 'c' || normalized === 'request-changes') return 'C'
  return undefined
}

/** caseLabel names a case by its run's first text input: a pull request URL as owner/repo#N. */
function caseLabel(
  inputs?: Record<string, unknown> | null,
): { text: string; href?: string } | null {
  for (const v of Object.values(inputs ?? {})) {
    if (typeof v !== 'string') continue
    const pr = v.match(
      /^https:\/\/(?:api\.)?github\.com\/(?:repos\/)?([^/]+)\/([^/]+)\/pulls?\/(\d+)/,
    )
    if (pr)
      return {
        text: `${pr[1]}/${pr[2]}#${pr[3]}`,
        href: `https://github.com/${pr[1]}/${pr[2]}/pull/${pr[3]}`,
      }
    return { text: v.length > 60 ? `${v.slice(0, 57)}…` : v }
  }
  return null
}

type CaseSource = { kind: 'PR' | 'Issue' | 'Branch' | 'Commit' | 'URL'; label: string; href: string }

function caseSource(inputs?: Record<string, unknown> | null): CaseSource | null {
  for (const value of Object.values(inputs ?? {})) {
    if (typeof value !== 'string' || !/^https?:\/\//.test(value)) continue
    const pr = value.match(/^https:\/\/(?:api\.)?github\.com\/(?:repos\/)?([^/]+)\/([^/]+)\/pulls?\/(\d+)/)
    if (pr) return { kind: 'PR', label: `${pr[1]}/${pr[2]}#${pr[3]}`, href: `https://github.com/${pr[1]}/${pr[2]}/pull/${pr[3]}` }
    const issue = value.match(/^https:\/\/(?:api\.)?github\.com\/(?:repos\/)?([^/]+)\/([^/]+)\/issues\/(\d+)/)
    if (issue) return { kind: 'Issue', label: `${issue[1]}/${issue[2]}#${issue[3]}`, href: `https://github.com/${issue[1]}/${issue[2]}/issues/${issue[3]}` }
    const branch = value.match(/^https:\/\/(?:api\.)?github\.com\/(?:repos\/)?([^/]+)\/([^/]+)\/tree\/(.+)$/)
    if (branch) return { kind: 'Branch', label: `${branch[1]}/${branch[2]}:${branch[3]}`, href: `https://github.com/${branch[1]}/${branch[2]}/tree/${branch[3]}` }
    const commit = value.match(/^https:\/\/(?:api\.)?github\.com\/(?:repos\/)?([^/]+)\/([^/]+)\/commits?\/([^/]+)/)
    if (commit) return { kind: 'Commit', label: `${commit[1]}/${commit[2]}@${commit[3].slice(0, 8)}`, href: `https://github.com/${commit[1]}/${commit[2]}/commit/${commit[3]}` }
    return { kind: 'URL', label: value.length > 56 ? `${value.slice(0, 53)}…` : value, href: value }
  }
  return null
}

async function copyText(value: string): Promise<void> {
  if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable')
  await navigator.clipboard.writeText(value)
}

// Proof checklist targets: enough recorded inputs, and enough human verdicts on disagreements.
const MIN_REFERENCE_CASES = 15
const MIN_DISAGREEMENTS_REVIEWED = 3

const needsVerdict = (r: EvalRow) => r.status !== 'passed' || !r.agree

const groups = [
  { id: 'needs-review', label: 'Needs review' },
  { id: 'differ', label: 'Different answer' },
  { id: 'invalid', label: 'Failed or invalid' },
  { id: 'reviewed', label: 'Reviewed' },
  { id: 'all', label: 'All' },
] as const
type Group = (typeof groups)[number]['id']

function inGroup(r: EvalRow, g: Group, reviewed: boolean): boolean {
  if (g === 'needs-review') return !reviewed && needsVerdict(r)
  if (g === 'differ') return r.status === 'passed' && !r.agree
  if (g === 'invalid') return r.status !== 'passed'
  if (g === 'reviewed') return reviewed
  return true
}

type View =
  | { kind: 'list' }
  | { kind: 'new' }
  | { kind: 'report'; id: string }
  | { kind: 'job'; id: string }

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

  useEffect(() => {
    const canStart = (sources ?? []).some((s) => s.fields.length > 0)
    if (view.kind === 'list' && canStart && !running && onRegisterPrimaryAction) {
      onRegisterPrimaryAction({
        label: 'New evaluation',
        onClick: () => setView({ kind: 'new' }),
      })
    } else {
      onRegisterPrimaryAction?.(null)
    }
    return () => onRegisterPrimaryAction?.(null)
  }, [onRegisterPrimaryAction, running, sources, view.kind])

  const back = () => setView({ kind: 'list' })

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
          onNew={() => setView({ kind: 'new' })}
          onOpen={setView}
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
    <section className="eval-running" aria-label="Evaluation in progress">
      <div>
        <span className="eval-running-kicker">Evaluation in progress</span>
        <strong>
          Trying {job.request.candidates.map(modelName).join(', ')} on{' '}
          {job.request.worker}
        </strong>
        <p>
          {job.done} of {job.total || '…'} answers · {usd(job.spentUsd)} spent
          of a US$ {job.request.maxCostUsd.toFixed(2)} limit
        </p>
        <progress
          max={job.total || 1}
          value={job.done}
          aria-label="Answers received"
        />
      </div>
      <button type="button" className="btn" onClick={onCancel}>
        Stop
      </button>
    </section>
  )
}

function ListView({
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
interface ModelGroup {
  id: string
  title: string
  note: string
  free?: boolean
  models: string[]
  /** Why the provider could not list its models. */
  error?: string
}

const hostedKeys: Record<string, string> = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
}

/** loadModelGroups lists models wee can call: local servers, the hosted
 * providers it knows, and the model connections saved in Settings. */
async function loadModelGroups(baseUrl: string): Promise<ModelGroup[]> {
  const [local, settings] = await Promise.all([
    fetchLocalModels(baseUrl).catch(() => []),
    fetchSettings(baseUrl).catch(() => null),
  ])
  const groups: ModelGroup[] = local
    .filter((s) => s.models.length > 0)
    .map((s) => ({
      id: s.id,
      title: `${s.label}, on this computer`,
      note: `Free. Found running on this computer at ${s.baseUrl}; nothing leaves your machine.`,
      free: true,
      models: s.models.map((m) => `${s.id}:${m}`),
    }))
  // Every list below comes from the provider itself, never from wee.
  const listed = (id: string) =>
    fetchConnectionModels(baseUrl, id).then(
      (models) => ({ models: models.map((m) => `${id}:${m}`) }),
      (e: unknown) => ({
        models: [] as string[],
        error: e instanceof Error ? e.message : String(e),
      }),
    )
  for (const p of KNOWN_PROVIDER_OPTIONS) {
    if (!hostedKeys[p.id]) continue
    groups.push({
      id: p.id,
      title: p.label,
      note: `Charged per call by ${p.label}. Uses the key in ${settings?.providerKeyEnv?.[p.id] || hostedKeys[p.id]} where wee runs. The models ${p.label} lists for that key:`,
      ...(await listed(p.id)),
    })
  }
  const taken = new Set(groups.map((g) => g.id))
  // A saved connection to a server already found running is the same models twice.
  const url = (u?: string) => (u ?? '').replace(/\/+$/, '')
  const running = new Set(local.map((s) => url(s.baseUrl)))
  for (const c of settings?.connections ?? []) {
    if (
      c.kind !== 'model-provider' ||
      taken.has(c.id) ||
      running.has(url(c.baseUrl))
    )
      continue
    groups.push({
      id: c.id,
      title: c.label,
      note: `Your “${c.label}” connection in Settings${c.baseUrl ? `, at ${c.baseUrl}` : ''}. The models it lists:`,
      ...(await listed(c.id)),
    })
  }
  return groups
}

const wizardSteps = ['Step to test', 'Models to try', 'Check and start']

function NewEvaluation({
  sources,
  busy,
  onBack,
  onStart,
  onOpenSettings,
}: {
  sources: EvalSource[]
  busy: boolean
  onBack: () => void
  onStart: (req: EvalRequest) => Promise<void>
  onOpenSettings?: () => void
}) {
  const id = useId()
  const baseUrl = useLive((s) => s.serverUrl)
  const [step, setStep] = useState(0)
  const [chosenWorker, setWorker] = useState('')
  const [chosenReference, setReference] = useState('')
  const [chosenAgree, setAgree] = useState<string[] | null>(null)
  const [models, setModels] = useState<string[]>([])
  const [catalog, setCatalog] = useState<ModelGroup[] | null>(null)
  const [typed, setTyped] = useState('')
  const [runs, setRuns] = useState('')
  const [cap, setCap] = useState('0.10')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void loadModelGroups(baseUrl).then(setCatalog)
  }, [baseUrl])

  // Only steps with output fields can be compared.
  const usable = sources.filter((s) => s.fields.length > 0)
  const worker = chosenWorker || usable[0]?.worker || ''
  const source = usable.find((s) => s.worker === worker)
  const references = source?.references ?? []
  const reference = references.length === 1 ? references[0] : chosenReference
  // Lists and objects (such as a list of issues) almost never match word for
  // word, so only single-value fields are offered for the comparison.
  const comparable = source?.comparable ?? source?.fields ?? []
  const shownOnly = (source?.fields ?? []).filter(
    (f) => !comparable.includes(f),
  )
  const agree =
    chosenAgree ??
    (comparable.includes('verdict') ? ['verdict'] : comparable.slice(0, 1))
  const stepName = (s?: EvalSource) =>
    s?.steps?.length ? s.steps.join(', ') : (s?.worker ?? '')

  const toggle = (m: string) =>
    setModels(
      models.includes(m) ? models.filter((x) => x !== m) : [...models, m],
    )
  const typedValid = /^[^\s:]+:\S+$/.test(typed.trim())
  const addTyped = () => {
    const v = typed.trim()
    if (!models.includes(v)) setModels([...models, v])
    setTyped('')
  }

  const blockers = [
    !source
      ? 'Pick a step.'
      : references.length > 1 && !reference
        ? 'Choose whose answers to compare against.'
        : '',
    models.length === 0 ? 'Pick at least one model.' : '',
    agree.length === 0
      ? 'Choose at least one field that must match.'
      : !(Number(cap) > 0)
        ? 'Set a spend limit above zero.'
        : busy
          ? 'Another evaluation is running. Wait for it or stop it.'
          : '',
  ]
  const missing = blockers[step]
  const calls = (source?.inputs ?? 0) * models.length
  const paid = models.some(
    (m) => !catalog?.find((g) => g.free && g.models.includes(m)),
  )

  return (
    <section aria-labelledby={`${id}-title`}>
      <button type="button" className="eval-back" onClick={onBack}>
        ← Evaluations
      </button>
      <div>
        <h2 id={`${id}-title`} className="eval-page-title">
          New evaluation
        </h2>
        <ol className="eval-progress" aria-label="Progress">
          {wizardSteps.map((label, i) => (
            <li
              key={label}
              aria-current={i === step ? 'step' : undefined}
              data-done={i < step || undefined}
            >
              {i + 1}. {label}
            </li>
          ))}
        </ol>
      </div>

      <form
        className="eval-form"
        onSubmit={async (event) => {
          event.preventDefault()
          if (missing || !source) return
          if (step < 2) {
            setStep(step + 1)
            return
          }
          setSaving(true)
          setError(null)
          try {
            const ids = runs.split(/[\s,]+/).filter(Boolean)
            await onStart({
              worker: source.worker,
              reference: reference || undefined,
              candidates: models,
              agree,
              executions: ids.length > 0 ? ids : undefined,
              maxCostUsd: Number(cap),
            })
          } catch (e) {
            setError(message(e))
          } finally {
            setSaving(false)
          }
        }}
      >
        {step === 0 && (
          <fieldset className="eval-step">
            <legend>Which step of your workflow do you want to test?</legend>
            <p className="eval-help">
              An AI step is a box on your workflow&apos;s canvas that asks a
              model to do something, such as reviewing a pull request. Every
              time it runs, wee records what it received and what it answered.
              Pick one: its recorded inputs are what the other models will see.
              The list below comes from the runs recorded in this workspace.
            </p>
            <div className="eval-options">
              {usable.map((s) => (
                <label key={s.worker} className="eval-option">
                  <input
                    type="radio"
                    name={`${id}-worker`}
                    checked={s.worker === worker}
                    onChange={() => {
                      setWorker(s.worker)
                      setReference('')
                      setAgree(null)
                    }}
                  />
                  <span>
                    <strong>{stepName(s)}</strong>
                    {s.objective && <span>{s.objective}</span>}
                    <small>
                      {s.inputs} recorded {s.inputs === 1 ? 'input' : 'inputs'}{' '}
                      · answered by {s.references.map(modelName).join(', ')} ·
                      step definition {s.worker}
                    </small>
                  </span>
                </label>
              ))}
            </div>
            {references.length > 1 && (
              <>
                <label className="eval-field">
                  <span>Compare against the answers of</span>
                  <select
                    className="workspace-input"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                  >
                    <option value="">Choose a model</option>
                    {references.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="eval-help">
                  More than one model answered these runs. Pick the one you use
                  today, so every case is compared with the same model.
                </p>
              </>
            )}
          </fieldset>
        )}

        {step === 1 && (
          <fieldset className="eval-step">
            <legend>Which models should try the same inputs?</legend>
            <p className="eval-help">
              Each model you pick gets the {source?.inputs} recorded{' '}
              {source?.inputs === 1 ? 'input' : 'inputs'} of{' '}
              <strong>{stepName(source)}</strong>, one call per input. Pick
              cheaper or local models to see whether they could replace{' '}
              <strong>{modelName(reference)}</strong>.
            </p>
            {catalog === null && (
              <p className="eval-help">Looking for models…</p>
            )}
            {catalog !== null && !catalog.some((g) => g.free) && (
              <p className="eval-note">
                No model is running on this computer. To try one for free, start
                Ollama, LM Studio, or an MLX server, then come back to this
                step.
              </p>
            )}
            {catalog?.map((g) => (
              <div
                key={g.id}
                className="eval-group"
                role="group"
                aria-label={g.title}
              >
                <p>
                  <strong>{g.title}</strong>{' '}
                  <span className="eval-help">{g.note}</span>
                </p>
                {g.models.length === 0 ? (
                  <p className="eval-help">
                    {g.error
                      ? `Could not list its models: ${g.error}`
                      : 'It lists no models.'}{' '}
                    Type one below.
                  </p>
                ) : (
                  <div className="eval-model-families">
                    {groupEvaluationModels(
                      g.models.filter((m) => modelOf(m) !== modelOf(reference)),
                    ).map(([family, entries]) => (
                      <section className="eval-model-family" key={family}>
                        <div className="eval-model-family-heading">
                          <strong>{family}</strong>
                          <span>{entries.length} models</span>
                        </div>
                        <div className="eval-model-grid">
                          {entries.map((m) => {
                            const date = modelVersionDate(m)
                            return (
                              <label
                                key={m}
                                className="eval-model-option"
                                title={m}
                              >
                                <input
                                  type="checkbox"
                                  checked={models.includes(m)}
                                  onChange={() => toggle(m)}
                                />
                                <span>
                                  <strong>{modelShortName(m)}</strong>
                                  {date && <small>{date}</small>}
                                </span>
                              </label>
                            )
                          })}
                        </div>
                      </section>
                    ))}
                  </div>
                )}
              </div>
            ))}
            <details>
              <summary>A model not listed here</summary>
              <div className="eval-add">
                <label className="eval-field">
                  <span>Provider and model, as provider:model</span>
                  <input
                    className="workspace-input"
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        if (typedValid) addTyped()
                      }
                    }}
                    placeholder="openai:gpt-4o-mini"
                  />
                </label>
                <button
                  type="button"
                  className="btn"
                  disabled={!typedValid}
                  onClick={addTyped}
                >
                  Add
                </button>
              </div>
              {models
                .filter((m) => !catalog?.some((g) => g.models.includes(m)))
                .map((m) => (
                  <label key={m} className="eval-checks">
                    <input type="checkbox" checked onChange={() => toggle(m)} />
                    {m}
                  </label>
                ))}
            </details>
            {onOpenSettings && (
              <p className="eval-help">
                Want another provider?{' '}
                <button
                  type="button"
                  className="eval-link"
                  onClick={onOpenSettings}
                >
                  Add a connection in Settings
                </button>
              </p>
            )}
          </fieldset>
        )}

        {step === 2 && source && (
          <fieldset className="eval-step">
            <legend>Check and start</legend>
            <p className="eval-summary">
              wee will send the {source.inputs} recorded{' '}
              {source.inputs === 1 ? 'input' : 'inputs'} of{' '}
              <strong>{stepName(source)}</strong> to{' '}
              <strong>{models.map(modelName).join(', ')}</strong> ({calls}{' '}
              {calls === 1 ? 'call' : 'calls'}) and compare each answer with
              what <strong>{modelName(reference)}</strong> said. Your workflow
              and its runs do not change.
            </p>
            <div className="eval-field">
              <span>An answer counts as the same when these fields match</span>
              <div className="eval-checks">
                {comparable.map((f) => (
                  <label key={f}>
                    <input
                      type="checkbox"
                      checked={agree.includes(f)}
                      onChange={(e) =>
                        setAgree(
                          e.target.checked
                            ? [...agree, f]
                            : agree.filter((x) => x !== f),
                        )
                      }
                    />
                    {f}
                  </label>
                ))}
              </div>
              <small className="eval-help">
                Pick the field that carries the decision, such as a verdict.
                {shownOnly.length > 0 &&
                  ` ${shownOnly.join(', ')} ${shownOnly.length === 1 ? 'is a list or text' : 'are lists or text'} that rarely match${shownOnly.length === 1 ? 'es' : ''} word for word: shown in every case for you to read, not compared.`}
              </small>
            </div>
            <label className="eval-field eval-narrow">
              <span>Spend limit (US$)</span>
              <input
                className="workspace-input"
                type="number"
                min="0.01"
                step="0.01"
                value={cap}
                onChange={(e) => setCap(e.target.value)}
              />
            </label>
            <p className="eval-help">
              {paid
                ? 'wee stops starting new calls once this much is spent, and keeps what it got.'
                : 'Every model you picked is free, so nothing will be spent.'}
            </p>
            <details>
              <summary>Use only some recorded runs</summary>
              <label className="eval-field">
                <span>
                  Run ids, one per line. Leave empty to use every run.
                </span>
                <textarea
                  className="workspace-input"
                  rows={2}
                  value={runs}
                  onChange={(e) => setRuns(e.target.value)}
                />
              </label>
            </details>
          </fieldset>
        )}

        {error && (
          <p className="evaluation-error" role="alert">
            {error}
          </p>
        )}
        <div className="eval-submit">
          {step > 0 && (
            <button
              type="button"
              className="btn"
              onClick={() => setStep(step - 1)}
            >
              Back
            </button>
          )}
          <button
            type="submit"
            className="btn btn-primary"
            disabled={missing !== '' || saving}
            aria-describedby={missing ? `${id}-missing` : undefined}
          >
            {step < 2 ? 'Next' : saving ? 'Starting…' : 'Start evaluation'}
          </button>
          {missing && (
            <span id={`${id}-missing`} className="eval-help">
              {missing}
            </span>
          )}
        </div>
      </form>
    </section>
  )
}

type OpenDataset = (
  id: string,
  labeled: unknown,
  sources: Record<string, { label: string; href: string }>,
) => void

function ReportLoader({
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

function JobView({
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

const isLong = (key: string, v: string) =>
  key === 'snippet' || v.includes('\n') || v.length > 80

/** Answer shows one model's full answer: single values first, then each list
 * item on its own, with quoted code kept as code. */
function Answer({
  output,
  agree,
  fallback,
}: {
  output: unknown
  agree: string[]
  fallback?: unknown[]
}) {
  if (output === null || typeof output !== 'object' || Array.isArray(output)) {
    return <p>{answer(fallback)}</p>
  }
  const entries = Object.entries(output as Record<string, unknown>)
  const single = entries.filter(([, v]) => v === null || typeof v !== 'object')
  const lists = entries.filter(([, v]) => v !== null && typeof v === 'object')
  return (
    <div className="eval-answer">
      <dl className="eval-answer-values">
        {single.map(([k, v]) => (
          <div key={k} data-compared={agree.includes(k) || undefined}>
            <dt>{k}</dt>
            <dd>{String(v)}</dd>
          </div>
        ))}
      </dl>
      {lists.map(([k, v]) => {
        const items = Array.isArray(v) ? v : [v]
        return (
          <div key={k}>
            <p className="eval-answer-list-title">
              {k} ({items.length})
            </p>
            {items.length === 0 ? (
              <p className="eval-help">none</p>
            ) : (
              <ol className="eval-items">
                {items.map((item, i) => (
                  <li key={i}>
                    <Item item={item} />
                  </li>
                ))}
              </ol>
            )}
          </div>
        )
      })}
    </div>
  )
}

function Item({ item }: { item: unknown }) {
  if (item === null || typeof item !== 'object') return <>{String(item)}</>
  // Severity leads the heading; a message always reads as prose and code as code.
  const e = Object.entries(item as Record<string, unknown>).sort(
    ([a], [b]) => Number(b === 'severity') - Number(a === 'severity'),
  )
  const prose = (k: string, v: unknown) =>
    k === 'message' || isLong(k, String(v))
  const short = e.filter(([k, v]) => !prose(k, v))
  const long = e
    .filter(([k, v]) => prose(k, v))
    .sort(([a], [b]) => Number(a === 'snippet') - Number(b === 'snippet'))
  const severity = (item as Record<string, unknown>).severity
  return (
    <>
      <p className="eval-item-head">
        {short.map(([k, v]) => (
          <span
            key={k}
            data-severity={k === 'severity' ? String(severity) : undefined}
            title={k}
          >
            {k === 'line' ? `line ${String(v)}` : String(v)}
          </span>
        ))}
      </p>
      {long.map(([k, v]) =>
        k === 'snippet' || String(v).includes('\n') ? (
          <pre key={k} className="eval-snippet">
            <code>{String(v)}</code>
          </pre>
        ) : (
          <p key={k}>{String(v)}</p>
        ),
      )}
    </>
  )
}

function Cases({
  id,
  rows,
  agree,
  reference,
  runs,
  outputs,
  annotations = [],
  onSaveAnnotation,
  onOpenSourceRun,
  initialGroup = 'differ',
  reviewNextNonce = 0,
  title = 'Case by case',
}: {
  id?: string
  rows: EvalRow[]
  agree: string[]
  reference: string
  runs?: EvalReport['runs']
  outputs?: EvalReport['outputs']
  annotations?: EvalAnnotation[]
  onSaveAnnotation?: (annotation: EvalAnnotation) => Promise<void>
  onOpenSourceRun: (id: string) => Promise<boolean>
  initialGroup?: Group
  reviewNextNonce?: number
  title?: string
}) {
  const [filter, setFilter] = useState<{ group: Group; candidate: string; review: number }>(
    { group: initialGroup, candidate: '', review: reviewNextNonce },
  )
  const currentFilter = filter.review === reviewNextNonce
    ? filter
    : { group: 'needs-review' as const, candidate: '', review: reviewNextNonce }
  const { group, candidate } = currentFilter
  const [reviewConfirmation, setReviewConfirmation] = useState('')
  const candidates = useMemo(() => [...new Set(rows.map(candidateOf))], [rows])
  const reviewed = (r: EvalRow) =>
    annotations.some((a) => a.executionId === r.executionId && a.node === r.node)
  const pick = (r: EvalRow, g: Group) =>
    inGroup(r, g, reviewed(r)) && (!candidate || candidateOf(r) === candidate)
  const shown = rows.filter((r) => pick(r, group))
  // One card per recorded input, with every model's answer side by side.
  const byCase = new Map<string, EvalRow[]>()
  for (const r of shown)
    byCase.set(r.executionId, [...(byCase.get(r.executionId) ?? []), r])
  return (
    <section id={id} aria-labelledby="eval-cases-title">
      <h3 id="eval-cases-title" className="eval-section-title">
        {title}
      </h3>
      <div className="eval-toolbar">
        <div role="group" aria-label="Show cases" className="eval-tabs">
          {groups.map((g) => (
            <button
              key={g.id}
              type="button"
              aria-pressed={group === g.id}
              onClick={() => setFilter({ ...currentFilter, group: g.id })}
            >
              {g.label} ({rows.filter((r) => pick(r, g.id)).length})
            </button>
          ))}
        </div>
        {candidates.length > 1 && (
          <label className="eval-inline">
            Model
            <select
              className="workspace-input"
              value={candidate}
              onChange={(e) => setFilter({ ...currentFilter, candidate: e.target.value })}
            >
              <option value="">All models</option>
              {candidates.map((c) => (
                <option key={c} value={c}>
                  {modelName(c)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {group === 'needs-review' && (
        <p className="eval-annotation-selection" role="status">{reviewConfirmation}</p>
      )}
      {byCase.size === 0 ? (
        <p className="eval-help">No cases in this group.</p>
      ) : (
        [...byCase].map(([id, caseRows]) => {
          const label = caseLabel(runs?.[id])
          const source = caseSource(runs?.[id])
          const ref = caseRows[0]
          const annotation = annotations.find(
            (a) => a.executionId === id && a.node === ref.node,
          )
          return (
            <article
              key={id}
              className="eval-case"
              aria-label={label?.text ?? id}
            >
              <header className="eval-case-head">
                {source ? (
                  <a className="eval-source-chip" href={source.href} target="_blank" rel="noreferrer">
                    <span>{source.kind}</span>
                    <strong>{source.label}</strong>
                  </a>
                ) : label?.href ? (
                  <a href={label.href} target="_blank" rel="noreferrer">{label.text}</a>
                ) : (
                  <strong>{label?.text ?? id}</strong>
                )}
                <button
                  type="button"
                  className="eval-run-link"
                  onClick={() => void onOpenSourceRun(id)}
                  aria-label={`Open recorded run ${id}`}
                >
                  recorded run
                </button>
              </header>
              <div className="eval-case-snapshot" aria-label="Case summary">
                <div className="eval-case-chips">
                  <span className="eval-chip eval-chip-reference">
                    <small>Reference</small>
                    <strong>{answer(ref.referenceValues)}</strong>
                  </span>
                {caseRows.map((r) => (
                  <span
                    key={candidateOf(r)}
                    className={`eval-chip ${
                      r.status !== 'passed'
                        ? 'eval-chip-error'
                        : r.agree
                          ? 'eval-chip-agree'
                          : 'eval-chip-different'
                    }`}
                  >
                    <small>{modelName(candidateOf(r))}</small>
                    <strong>
                      {r.status === 'passed'
                        ? answer(r.values)
                        : r.status === 'error'
                          ? 'Call failed'
                          : 'Invalid output'}
                    </strong>
                  </span>
                ))}
                </div>
              </div>
              <details className="eval-case-details">
                <summary>Details, cost, and full diff</summary>
                <div className="eval-case-stats" aria-label="Case metrics">
                  {caseRows.map((r) => (
                    <div key={candidateOf(r)} className="eval-stat">
                      <small>{modelName(candidateOf(r))}</small>
                      <strong>{usd(r.costUsd)}</strong>
                      <span>{secs(r.latencyMs)}</span>
                    </div>
                  ))}
                </div>
                <div className="eval-case-columns">
                  <section className="eval-column">
                    <h4>
                      {modelName(reference)} <small>reference</small>
                    </h4>
                    <Answer
                      output={outputs?.[ref.referenceHash]}
                      agree={agree}
                      fallback={ref.referenceValues}
                    />
                  </section>
                  {caseRows.map((r) => (
                    <section key={candidateOf(r)} className="eval-column">
                      <h4 title={candidateOf(r)}>
                        {modelName(candidateOf(r))}{' '}
                        <span
                          className={
                            r.agree ? 'eval-match eval-match-yes' : 'eval-match'
                          }
                        >
                          {r.status === 'error'
                            ? 'Call failed'
                            : r.status === 'contract_violation'
                              ? 'Invalid output'
                              : r.agree
                                ? `Same ${agree.join(' · ')}`
                                : `Different ${agree.join(' · ')}`}
                        </span>
                      </h4>
                      {r.status === 'passed' ? (
                        <Answer
                          output={
                            r.outputHash ? outputs?.[r.outputHash] : undefined
                          }
                          agree={agree}
                          fallback={r.values}
                        />
                      ) : (
                        <p className="eval-error-text">
                          {r.error ?? 'No answer.'}
                        </p>
                      )}
                      <p className="eval-help">
                        {secs(r.latencyMs)} · {usd(r.costUsd)}
                      </p>
                    </section>
                  ))}
                </div>
              </details>
              {onSaveAnnotation && (
                <AnnotationEditor
                  annotation={annotation}
                  onSave={async (expected, reason) => {
                    await onSaveAnnotation({
                      executionId: id,
                      node: ref.node,
                      group: 'pr-review',
                      cohort: 'test',
                      expected,
                      source: 'human',
                      reason,
                      observed: Object.fromEntries(
                        caseRows.flatMap((row) => {
                          const label = verdictLabel(row.values?.[0])
                          return label ? [[candidateOf(row), label]] : []
                        }),
                      ),
                    })
                    if (group === 'needs-review') {
                      setReviewConfirmation(`Ground truth saved for ${source?.label ?? label?.text ?? id}.`)
                    }
                  }}
                />
              )}
            </article>
          )
        })
      )}
    </section>
  )
}

function AnnotationEditor({
  annotation,
  onSave,
}: {
  annotation?: EvalAnnotation
  onSave: (expected: EvalAnnotation['expected'], reason: string) => Promise<void>
}) {
  const [reason, setReason] = useState(annotation?.reason ?? '')
  const [selected, setSelected] = useState<EvalAnnotation['expected'] | undefined>(
    annotation?.expected,
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const trimmedReason = reason.trim()
  const isSaved = annotation?.expected === selected && annotation?.reason.trim() === trimmedReason
  const save = async () => {
    if (!selected || !trimmedReason || isSaved || saving) return
    setSaving(true)
    setError(null)
    try {
      await onSave(selected, trimmedReason)
    } catch (e) {
      setError(message(e))
    } finally {
      setSaving(false)
    }
  }
  return (
    <section className="eval-annotation" aria-label="Independent ground truth">
      <strong>Independent ground truth</strong>
      <span className="eval-help">This does not change the workflow or model outputs.</span>
      <div className="eval-annotation-actions" role="group" aria-label="Choose ground truth">
        {(['A', 'B', 'C'] as const).map((label) => (
          <button
            key={label}
            type="button"
            className={`btn ${selected === label ? 'btn-primary eval-annotation-selected' : ''}`}
            disabled={saving}
            aria-pressed={selected === label}
            onClick={() => {
              setSelected(label)
              setError(null)
            }}
          >
            {label === 'A' ? 'Approve (A)' : label === 'B' ? 'Comment (B)' : 'Request changes (C)'}
          </button>
        ))}
      </div>
      <p className="eval-annotation-selection" role="status">
        {isSaved ? 'Ground truth saved.' : annotation ? 'Unsaved changes.' : null}
      </p>
      <textarea
        className="workspace-input eval-annotation-reason"
        rows={4}
        value={reason}
        disabled={saving}
        onChange={(e) => {
          setReason(e.target.value)
          setError(null)
        }}
        placeholder="Why is this verdict correct?"
        aria-label="Ground truth reason"
      />
      <button
        type="button"
        className="btn btn-primary"
        disabled={!selected || !trimmedReason || saving || isSaved}
        onClick={() => void save()}
      >
        {saving ? 'Saving…' : isSaved ? 'Saved' : annotation ? 'Save changes' : 'Save ground truth'}
      </button>
      {annotation && <small className="eval-help">Saved annotation source: {annotation.source}</small>}
      {error && <p className="evaluation-error" role="alert">{error}</p>}
    </section>
  )
}

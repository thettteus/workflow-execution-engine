import { useMemo, useState } from 'react'
import { type EvalReport, type EvalAnnotation, type EvalRow } from '../../liveClient'
import {
  type Group,
  answer,
  shortAnswer,
  candidateOf,
  caseLabel,
  caseSource,
  groups,
  inGroup,
  message,
  modelName,
  secs,
  usd,
  verdictLabel,
} from './shared'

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

export function Cases({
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
  request,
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
  /** A new nonce shows this group again, for every model. */
  request?: { group: Group; nonce: number }
  title?: string
}) {
  const nonce = request?.nonce ?? 0
  const [filter, setFilter] = useState<{ group: Group; candidate: string; nonce: number }>(
    { group: initialGroup, candidate: '', nonce },
  )
  const currentFilter =
    request && filter.nonce !== nonce
      ? { group: request.group, candidate: '', nonce }
      : filter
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
        <div role="group" aria-label="Show cases" className="eval-tabs" data-arrows="x">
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
        <div className="eval-case-list" data-arrows="y">
        {[...byCase].map(([id, caseRows]) => {
          const label = caseLabel(runs?.[id])
          const source = caseSource(runs?.[id])
          const ref = caseRows[0]
          const annotation = annotations.find(
            (a) => a.executionId === id && a.node === ref.node,
          )
          return (
            <article key={id} aria-label={label?.text ?? id}>
              {/* One name for all, so opening a case closes the one before it. */}
              <details className="eval-case" data-case={id} name="eval-case">
                <summary>
                  <strong>{source?.label ?? label?.text ?? id}</strong>
                  <span className="eval-case-chips">
                    {ref.referenceValues && (
                      <span className="eval-chip">
                        <small>{modelName(reference)}</small>
                        {answer(ref.referenceValues)}
                      </span>
                    )}
                    {caseRows.map((r) => (
                      <span
                        key={candidateOf(r)}
                        className="eval-chip"
                        data-kind={
                          r.status !== 'passed' ? 'fail' : r.agree ? 'ok' : 'wait'
                        }
                      >
                        <small>{modelName(candidateOf(r))}</small>
                        {shortAnswer(r)}
                      </span>
                    ))}
                  </span>
                  {annotation && <small>Reviewed</small>}
                </summary>
                <p className="eval-case-links">
                  {(source ?? label)?.href && (
                    <a href={(source ?? label)?.href} target="_blank" rel="noreferrer">
                      Open {source?.label ?? label?.text}
                    </a>
                  )}
                  <button
                    type="button"
                    className="eval-run-link"
                    onClick={() => void onOpenSourceRun(id)}
                    aria-label={`Open recorded run ${id}`}
                  >
                    Open the recorded run
                  </button>
                </p>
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
              </details>
            </article>
          )
        })}
        </div>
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

import { useMemo, useState } from 'react'
import { type EvalReport, type EvalAnnotation, type EvalRow } from '../../liveClient'
import { Compare } from './Compare'
import { YourVerdict } from './YourVerdict'
import {
  type Group,
  type VerdictLabel,
  answerWords,
  shortAnswer,
  candidateOf,
  caseLabel,
  caseSource,
  groups,
  inGroup,
  modelName,
  needsVerdict,
  openCase,
  verdictLabel,
} from './shared'
import { Icon } from '../Icon'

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
  const differing = rows.filter(needsVerdict)
  const toReview = [...new Set(differing.map((r) => r.executionId))]
  const waits = (key: string) =>
    differing.some((r) => r.executionId === key && !reviewed(r))
  const pending = [...byCase.keys()].filter(waits)
  // A saved verdict is one of approve, comment or request changes. Asking for
  // one makes no sense when the models answered something else.
  const known = rows.flatMap((r) => [r.values?.[0], r.referenceValues?.[0]]).filter((v) => v != null)
  const takesVerdicts = known.length === 0 || known.some((value) => verdictLabel(value))
  return (
    <section id={id} aria-labelledby="eval-cases-title">
      <h3 id="eval-cases-title" className="eval-section-title">
        {title}
      </h3>
      <div className="eval-toolbar">
        <div role="group" aria-label="Show cases" className="segmented" data-arrows="x">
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
      {onSaveAnnotation && !takesVerdicts && (
        <p className="eval-help">
          You can record your own verdict only when a step answers approve,
          comment or request changes.
        </p>
      )}
      {byCase.size === 0 ? (
        <p className="eval-help">
          {group === 'needs-review' && toReview.length > 0
            ? 'Every disagreement has your verdict.'
            : 'No cases in this group.'}
        </p>
      ) : (
        <div className="eval-case-list" data-arrows="y">
        {[...byCase].map(([id, caseRows]) => {
          const label = caseLabel(runs?.[id])
          const source = caseSource(runs?.[id])
          const link = source ?? label
          const name = link ? ('label' in link ? link.label : link.text) : id
          const ref = caseRows[0]
          const at = pending.indexOf(id)
          const next = pending[at + 1] ?? pending.find((other) => other !== id)
          const annotation = annotations.find(
            (a) => a.executionId === id && a.node === ref.node,
          )
          return (
            <article key={id} aria-label={label?.text ?? id}>
              {/* One name for all, so opening a case closes the one before it. */}
              <details className="eval-case" data-case={id} name="eval-case">
                <summary>
                  <strong>{name}</strong>
                  <span className="eval-case-chips">
                    {ref.referenceValues && (
                      <span className="eval-chip">
                        <small>{modelName(reference)}</small>
                        {answerWords(ref.referenceValues)}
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
                <Compare
                  agree={agree}
                  sides={[
                    {
                      model: reference,
                      output: outputs?.[ref.referenceHash],
                      values: ref.referenceValues,
                    },
                    ...caseRows.map((row) => ({
                      model: candidateOf(row),
                      output: row.outputHash ? outputs?.[row.outputHash] : undefined,
                      values: row.values,
                      row,
                    })),
                  ]}
                />
                <p className="eval-case-links">
                  {link?.href && (
                    <a
                      className="btn"
                      href={source?.kind === 'PR' ? `${link.href}/files` : link.href}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Read {source?.kind === 'PR' ? 'the change' : 'the source'} on{' '}
                      {new URL(link.href).hostname}
                    </a>
                  )}
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void onOpenSourceRun(id)}
                    aria-label={`Open recorded run ${id}`}
                  >
                    <Icon name="open" />
                    Open the recorded run
                  </button>
                </p>
                {onSaveAnnotation && takesVerdicts && (
                  <YourVerdict
                    annotation={annotation}
                    saidBy={saidBy(reference, caseRows)}
                    progress={`${toReview.filter((key) => !waits(key)).length} of ${toReview.length} disagreements reviewed`}
                    hasNext={next !== undefined}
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
                      if (group === 'needs-review')
                        setReviewConfirmation(`Verdict saved for ${name}.`)
                      if (!annotation && next)
                        requestAnimationFrame(() => openCase(next))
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

/** Which models gave each verdict on a case. */
function saidBy(reference: string, rows: EvalRow[]) {
  const result: Record<VerdictLabel, string[]> = { A: [], B: [], C: [] }
  for (const [model, value] of [
    [reference, rows[0].referenceValues?.[0]],
    ...rows.map((row) => [candidateOf(row), row.values?.[0]]),
  ] as [string, unknown][]) {
    const label = verdictLabel(value)
    if (label) result[label].push(modelName(model))
  }
  return result
}

import type { CSSProperties } from 'react'
import type { EvalReport } from '../../liveClient'
import { answer, candidateOf, caseLabel, modelName, needsVerdict, shortAnswer } from './shared'

/** Opens the details towards the middle, so they never leave the card. */
function placeTip({ currentTarget }: { currentTarget: HTMLElement }) {
  const row = currentTarget.closest('ol')!.getBoundingClientRect()
  const { left } = currentTarget.getBoundingClientRect()
  const tip = currentTarget.lastElementChild as HTMLElement
  tip.dataset.side = left - row.left < row.width / 2 ? 'start' : 'end'
}

/** Every case against every model. A different answer is a larger dot than a
 *  matching one and a failed one is hollow, so the pattern reads without color. Cases where the most
 *  models differ come first, in the same column for every model. */
export function CaseMap({
  report,
  onOpenCase,
}: {
  report: EvalReport
  onOpenCase: (executionId: string) => void
}) {
  const models = [...new Set(report.rows.map(candidateOf))]
  const byCase = new Map<string, Map<string, EvalReport['rows'][number]>>()
  for (const row of report.rows) {
    const own = byCase.get(row.executionId) ?? new Map()
    byCase.set(row.executionId, own.set(candidateOf(row), row))
  }
  const differing = (id: string) =>
    [...byCase.get(id)!.values()].filter(needsVerdict).length
  const cases = [...byCase.keys()].sort((a, b) => differing(b) - differing(a))
  const some = cases.filter((id) => differing(id) > 0).length
  const every = cases.filter((id) => differing(id) === models.length).length
  return (
    <section className="eval-card" aria-labelledby="eval-map-title">
      <header>
        <h3 id="eval-map-title">Where answers differ</h3>
        <p className="run-key">
          <i data-kind="ok" /> Same answer
          <i data-kind="wait" /> Different
          <i data-kind="fail" /> Failed or invalid
        </p>
      </header>
      <p>
        {some === 0
          ? 'Every model gave the same answer in every case.'
          : `${some} of ${cases.length} cases got a different answer${models.length > 1 && every > 0 ? `, ${every} of them from every model` : ''}. Select one to compare the answers.`}
      </p>
      <div
        className="case-map"
        style={{ '--cases': cases.length } as CSSProperties}
      >
        {models.map((model) => (
          <div key={model}>
            <span title={model}>{modelName(model)}</span>
            <ol aria-label={`Cases answered by ${modelName(model)}`} data-arrows="x">
              {cases.map((id, index) => {
                const row = byCase.get(id)?.get(model)
                const kind = !row
                  ? undefined
                  : row.status !== 'passed'
                    ? 'fail'
                    : row.agree
                      ? 'ok'
                      : 'wait'
                const details = [
                  caseLabel(report.runs?.[id])?.text ?? id,
                  !row
                    ? 'Not asked'
                    : kind === 'fail' || !row.values
                      ? shortAnswer(row)
                      : row.agree
                        ? `Same answer: ${answer(row.values)}`
                        : `Different: ${answer(row.values)} instead of ${answer(row.referenceValues)}`,
                ]
                return (
                  <li key={id}>
                    <button
                      type="button"
                      tabIndex={index === 0 ? 0 : -1}
                      aria-label={details.join('. ')}
                      onClick={() => onOpenCase(id)}
                      onPointerEnter={placeTip}
                      onFocus={placeTip}
                    >
                      <i data-kind={kind} />
                      <span className="run-tip" aria-hidden="true">
                        {details.map((text) => (
                          <span key={text}>{text}</span>
                        ))}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ol>
          </div>
        ))}
      </div>
    </section>
  )
}

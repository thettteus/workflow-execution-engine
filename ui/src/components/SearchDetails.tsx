import { duration } from '../core/chartData'
import { searchUses } from '../core/searchModels'
import type { SearchRecord } from '../core/searchRecord'
import { modelOf, shortName } from '../modelSelection'
import { Part } from './fields'

const count = new Intl.NumberFormat()
const plural = (n: number, one: string) => `${count.format(n)} ${one}${n === 1 ? '' : 's'}`

const uses = { meaning: searchUses.embedding.label, order: searchUses.reranker.label }
const reasons = {
  section: ['Chosen section', 'The step named this section.'],
  words: ['Words', 'It has words of the question.'],
  meaning: ['Meaning', 'It says something close to the question.'],
} as const

/** SearchDetails shows how a search went: the models it called, and why each
 *  passage is in what it gave (REQ-UI-73). */
export function SearchDetails({ search }: { search: SearchRecord }) {
  const models = search.models ?? []
  const given = search.given ?? []
  const scored = given.some((p) => p.score !== undefined)
  return (
    <div className="rows">
      <Part
        label="How it searched"
        value={
          models.length > 0
            ? models.map(({ model }) => shortName(modelOf(model)?.model ?? model)).join(', ')
            : 'Words only'
        }
      >
        {models.length === 0 ? (
          <p className="field-hint">It compared words, and called no model.</p>
        ) : (
          <ul className="search-models">
            {models.map((m) => (
              <li key={m.use}>
                <strong>{uses[m.use]}</strong>
                <span title={m.model}>{m.model}</span>
                <small>
                  {[
                    plural(m.requests, 'request'),
                    plural(m.texts, 'text'),
                    m.saved ? `${count.format(m.saved)} kept from an earlier search` : '',
                    duration(m.durationMs),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </li>
            ))}
          </ul>
        )}
      </Part>
      <Part
        label="Why each passage"
        value={`${count.format(given.length)} of ${plural(search.passages, 'passage')}`}
      >
        {given.length === 0 ? (
          <p className="field-hint">No passage was given.</p>
        ) : (
          <>
            <p className="field-hint">
              {scored
                ? 'The best first. The number is how well the passage answers, says the model that orders them.'
                : 'The best first, by the place of each one in the lists that found it.'}
            </p>
            <ol className="search-given" aria-label="Passages, the best first">
              {given.map((p, i) => (
                <li key={`${p.place} ${i}`}>
                  <span className="row-text">
                    <strong>{p.under || p.place}</strong>
                    <small>{p.place}</small>
                  </span>
                  <span className="search-reasons">
                    {p.by.map((by) => (
                      <span key={by} data-by={by} title={reasons[by][1]}>
                        {reasons[by][0]}
                      </span>
                    ))}
                    {scored && (
                      <data value={p.score}>
                        {p.score === undefined ? '–' : p.score.toFixed(2)}
                      </data>
                    )}
                  </span>
                </li>
              ))}
            </ol>
          </>
        )}
      </Part>
    </div>
  )
}

import type { EvalRow } from '../../liveClient'
import { placesOf, samePlace, type Finding, type Place } from '../../core/findings'
import { workflowLabel } from '../../core/labels'
import { Verdict } from './Card'
import { VerdictIcon } from './YourVerdict'
import { answer, answerWords, modelName, secs, usd, verdictLabel, verdicts } from './shared'

export interface Side {
  model: string
  /** The whole answer, when the report recorded it. */
  output?: unknown
  /** The compared fields alone. */
  values?: unknown[]
  /** Set for a candidate: how its answer did against the reference. */
  row?: EvalRow
}

/** Answers side by side: what each one says, then what it bases it on, the
 *  places more than one model points at first. */
export function Compare({ sides, agree }: { sides: Side[]; agree: string[] }) {
  const lists = sides.map(listsOf)
  const located = lists.map((own) => own.flatMap(({ places }) => places).filter(({ line }) => line))
  return (
    <div className="eval-compare">
      <p className="eval-compare-story">
        <strong>{story(sides, agree)}</strong>
        {sides.length === 2 && located.every((places) => places.length > 0) && (
          <> {common(located[0], located[1])}</>
        )}
      </p>
      <div className="eval-sides">
        {sides.map((side, index) => {
          const { row } = side
          const failed = row && row.status !== 'passed'
          return (
            <section key={side.model} aria-label={modelName(side.model)}>
              <header>
                <h4 title={side.model}>{modelName(side.model)}</h4>
                {!row ? (
                  <small>Reference</small>
                ) : (
                  <Verdict tone={failed ? 'stop' : row.agree ? 'go' : 'wait'}>
                    {row.status === 'error'
                      ? 'Call failed'
                      : failed
                        ? 'Invalid output'
                        : `${row.agree ? 'Same' : 'Different'} ${agree.join(' and ')}`}
                  </Verdict>
                )}
              </header>
              {failed ? (
                <p className="eval-error-text">{row.error ?? 'No answer.'}</p>
              ) : (
                <p className="eval-says" data-verdict={verdictLabel(side.values?.[0])}>
                  <VerdictIcon label={verdictLabel(side.values?.[0])} />
                  {side.values ? answerWords(side.values) : 'Answer not recorded'}
                </p>
              )}
              <p className="eval-help">
                {[
                  ...factsOf(side.output, agree),
                  row && `${secs(row.latencyMs)}`,
                  row && usd(row.costUsd),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {lists[index].map(({ name, count, places }) => (
                <div key={name}>
                  <h5>
                    {workflowLabel(name)}: {count}
                  </h5>
                  <ol className="eval-places">
                    {places
                      .map((place) => ({
                        place,
                        also: sides.filter(
                          (_, other) =>
                            other !== index &&
                            located[other].some((candidate) => samePlace(place, candidate)),
                        ),
                      }))
                      .sort((a, b) => b.also.length - a.also.length)
                      .map(({ place, also }, key) => (
                        <PlaceItem
                          key={key}
                          place={place}
                          shared={
                            also.length === 0
                              ? undefined
                              : also.length < sides.length - 1
                                ? `Also flagged by ${also.map(({ model }) => modelName(model)).join(' and ')}`
                                : sides.length === 2
                                  ? 'Flagged by both'
                                  : 'Flagged by every model'
                          }
                        />
                      ))}
                  </ol>
                </div>
              ))}
            </section>
          )
        })}
      </div>
    </div>
  )
}

function PlaceItem({ place, shared }: { place: Place; shared?: string }) {
  const { line, file, findings } = place
  const severities = new Set(findings.map((finding) => (finding as Finding | null)?.severity))
  // Said once for the line when every finding on it is as serious.
  const alike = line !== undefined && severities.size === 1
  return (
    <li>
      {line !== undefined && (
        <p className="eval-place">
          <span>
            {file && <>{file} </>}
            Line {line}
          </span>
          {alike && <Severity value={[...severities][0]} />}
          {findings.length > 1 && <small>{findings.length} on this line</small>}
          {shared && <small data-shared>{shared}</small>}
        </p>
      )}
      {findings.map((finding, index) => (
        <FindingText key={index} finding={finding} severe={!alike} />
      ))}
    </li>
  )
}

const isProse = (key: string, value: unknown) =>
  key === 'message' || String(value).includes('\n') || String(value).length > 80

function FindingText({ finding, severe }: { finding: unknown; severe: boolean }) {
  if (finding === null || typeof finding !== 'object') return <p>{String(finding)}</p>
  const { severity, line, file, snippet, ...rest } = finding as Finding
  const fields = Object.entries(rest)
  const short = fields.filter(([key, value]) => !isProse(key, value))
  return (
    <div className="eval-finding">
      {fields
        .filter(([key, value]) => isProse(key, value))
        .map(([key, value], index) =>
          String(value).includes('\n') ? (
            <pre key={key} className="eval-snippet">
              <code>{String(value)}</code>
            </pre>
          ) : (
            <p key={key}>
              {severe && index === 0 && <Severity value={severity} />}
              {String(value)}
            </p>
          ),
        )}
      {severe && !fields.some(([key, value]) => isProse(key, value)) && (
        <Severity value={severity} />
      )}
      {(short.length > 0 || (typeof line !== 'number' && line != null)) && (
        <p className="eval-help">
          {[
            ...(typeof line !== 'number' && line != null ? [`line ${String(line)}`, file] : []),
            ...short.map(([key, value]) => `${workflowLabel(key)}: ${String(value)}`),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {snippet != null && (
        <pre className="eval-snippet">
          <code>{String(snippet)}</code>
        </pre>
      )}
    </div>
  )
}

function Severity({ value }: { value: unknown }) {
  if (value == null) return null
  return (
    <span className="eval-severity" data-severity={String(value)}>
      {workflowLabel(String(value))}
    </span>
  )
}

/** The lists of an answer, with their entries by place. */
function listsOf({ output }: Side) {
  if (output === null || typeof output !== 'object' || Array.isArray(output)) return []
  return Object.entries(output)
    .filter(([, value]) => value !== null && typeof value === 'object')
    .map(([name, value]: [string, unknown]) => {
      const items = Array.isArray(value) ? value : [value]
      return { name, count: items.length, places: placesOf(items) }
    })
}

/** Single values that were not compared, such as a score. */
function factsOf(output: unknown, agree: string[]) {
  if (output === null || typeof output !== 'object' || Array.isArray(output)) return []
  return Object.entries(output)
    .filter(([key, value]) => (value === null || typeof value !== 'object') && !agree.includes(key))
    .map(([key, value]) => `${workflowLabel(key)} ${String(value)}`)
}

/** What each model decided, in one sentence. */
function story([reference, ...others]: Side[], agree: string[]) {
  const says = ({ model, values }: Side) => {
    const label = verdictLabel(values?.[0])
    return `${modelName(model)} ${label ? `would ${verdicts[label].does}` : `answered ${answer(values)}`}`
  }
  const field = agree.join(' and ')
  const differ = others.filter(({ row }) => row?.status !== 'passed' || !row.agree)
  if (others.length > 1)
    return differ.length === 0
      ? `Every model gave the same ${field}.`
      : `${differ.length} of ${others.length} models did not give the same ${field} as ${modelName(reference.model)}.`
  const [other] = others
  if (other.row?.status !== 'passed') return `${modelName(other.model)} gave no valid answer.`
  if (!reference.values || !other.values)
    return `They gave ${other.row.agree ? 'the same' : 'a different'} ${field}.`
  if (other.row.agree) {
    const label = verdictLabel(other.values[0])
    return label
      ? `Both would ${verdicts[label].does}.`
      : `Both answered ${answer(other.values)}.`
  }
  return `${says(reference)}. ${says(other)}.`
}

function common(a: Place[], b: Place[]) {
  const count = a.filter((place) => b.some((other) => samePlace(place, other))).length
  if (count === 0) return 'They flag nothing in common.'
  return `They flag ${count} ${count === 1 ? 'place' : 'places'} in common.`
}

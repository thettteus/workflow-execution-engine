import { useMemo } from 'react'

import { propose } from '../assistantStore'
import { codeAt, diffBefore, lineOf } from '../core/findings'
import { workflowLabel } from '../core/labels'
import { filesInDiff } from '../core/lineDiff'
import { dismiss, useDismissed } from '../dismissed'
import { useLive } from '../liveStore'
import { showReview, useApproval, useReviewForm } from '../review'
import { useWorkspace } from '../store'
import { useWatchedRun } from '../watchedRun'
import { CopyButton } from './CopyButton'
import { Icon } from './Icon'

export interface FindingItem {
  /** How serious it is, or what it is about. */
  kind: string
  message: string
  line?: number
  file?: string
}

/** What a step that reviews found, each with the code it points at and what a
 *  person can do about it. */
export function Findings({
  items,
  output,
  step,
  onLeave,
}: {
  items: FindingItem[]
  /** The hash of the output they are in. */
  output: string
  /** The step that found them, when its run is the one on screen. */
  step?: string
  /** Closes what they are read in, to go to where an action leads. */
  onLeave?: () => void
}) {
  const dismissed = useDismissed(output)
  const audit = useLive((s) => s.audit)
  const files = useMemo(
    () => (step && audit ? filesInDiff(diffBefore(audit, step) ?? '') : []),
    [audit, step],
  )
  const { pending, info } = useApproval()
  const { changes, setChanges, setForm } = useReviewForm(pending?.id)
  const fixer =
    step && info?.revise && info.roundsLeft > 0 ? info.revise : undefined

  const server = useLive((s) => s.serverUrl)
  const watched = useWatchedRun()
  const libraryId = useWorkspace(
    (s) => s.documents.find((d) => d.id === s.activeDocumentId)?.libraryId,
  )
  const canImprove = useWorkspace(
    (s) =>
      watched &&
      libraryId !== undefined &&
      s.nodes.some(({ id, data }) => id === step && data.node.worker),
  )

  const asked = fixer ? items.filter((f) => changes.includes(asText(f))).length : 0

  return (
    <div className="findings">
      <ol>
        {items.map((finding, i) => {
          const { kind, message, line } = finding
          const code = line ? codeAt(files, finding) : undefined
          const file = finding.file ?? code?.name
          const text = asText(finding)
          if (dismissed.includes(i))
            return (
              <li key={i} data-dismissed>
                <p title={message}>
                  <span>Dismissed</span> {message}
                </p>
                <div className="finding-actions">
                  {canImprove && (
                    <button
                      type="button"
                      className="btn"
                      title="Ask AI to change its instructions"
                      onClick={() => {
                        onLeave?.()
                        propose(server, libraryId, {
                          step,
                          text: `This step reported something that is not a problem:\n${text}\nChange its instructions so it leaves out cases like this one, and still reports real problems.`,
                        })
                      }}
                    >
                      <Icon name="ai" />
                      Improve {workflowLabel(step!)}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    onClick={() => dismiss(output, i, false)}
                  >
                    <Icon name="undo" />
                    Restore
                  </button>
                </div>
              </li>
            )
          return (
            <li key={i}>
              <p>
                <span className="finding-kind" data-kind={kind}>
                  {kind}
                </span>
                {(file || line) && (
                  <span className="finding-place">
                    {file ? [file, line].filter(Boolean).join(':') : `line ${line}`}
                  </span>
                )}
              </p>
              <p>{message}</p>
              {code && (
                <pre className="finding-code">
                  {code.changes.map((c, at) => (
                    <span
                      key={at}
                      data-change={c.type}
                      data-line={lineOf(c) ?? ''}
                      data-named={lineOf(c) === line}
                    >
                      {c.content || ' '}
                    </span>
                  ))}
                </pre>
              )}
              <div className="finding-actions">
                {fixer &&
                  (changes.includes(text) ? (
                    <button
                      type="button"
                      className="btn"
                      onClick={() =>
                        setChanges((now) => now.replace(text, '').replace(/\n\n+/g, '\n').trim())
                      }
                    >
                      <Icon name="check" />
                      In your request
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn"
                      title={`Adds it to a change request for ${workflowLabel(fixer)}`}
                      onClick={() => {
                        setChanges((now) => [now.trimEnd(), text].filter(Boolean).join('\n'))
                        setForm('changes')
                      }}
                    >
                      <Icon name="edit" />
                      Ask for a fix
                    </button>
                  ))}
                {step && (
                  <button
                    type="button"
                    className="btn"
                    title="It is not a problem"
                    onClick={() => dismiss(output, i, true)}
                  >
                    <Icon name="close" />
                    Dismiss
                  </button>
                )}
                <CopyButton
                  text={[
                    text.slice(2),
                    ...(code
                      ? ['', file, ...code.changes.map((c) => marks[c.type] + c.content)]
                      : []),
                  ].join('\n')}
                />
              </div>
            </li>
          )
        })}
      </ol>
      {asked > 0 && (
        <p className="findings-asked" role="status">
          {asked} {asked === 1 ? 'finding is' : 'findings are'} in your request to{' '}
          {workflowLabel(fixer!)}. It is not sent yet.
          <button
            type="button"
            className="btn"
            onClick={() => {
              onLeave?.()
              showReview()
            }}
          >
            <Icon name="open" />
            Open the request
          </button>
        </p>
      )}
    </div>
  )
}

const marks = { insert: '+', delete: '-', normal: ' ' }

/** One line that says everything, for the step that fixes it or another tool. */
function asText({ kind, file, line, message }: FindingItem) {
  const place = [file, line ? `line ${line}` : ''].filter(Boolean).join(' ')
  return `- ${[kind, place].filter(Boolean).join(', ')}: ${message}`
}

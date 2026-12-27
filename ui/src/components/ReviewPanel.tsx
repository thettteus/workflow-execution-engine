import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'

import {
  budgetLeft,
  decisionHistory,
  editableChange,
  sentTexts,
  type DecisionEntry,
  type PendingApproval,
} from '../core/approvals'
import { raisedLimits } from '../core/budget'
import { useEscape } from '../core/keyboard'
import { workflowLabel } from '../core/labels'
import { textHunks } from '../core/lineDiff'
import { useKept } from '../kept'
import type { ApprovalInfo } from '../liveClient'
import { useLive } from '../liveStore'
import { useAnswer, useApproval, useReviewForm } from '../review'
import { libraryChanged } from '../workspacePersistence'
import { DiffFiles, DiffView } from './DiffView'
import { RunMark } from './RunMark'
import { Icon } from './Icon'

const MAX_FEEDBACK = 4000
const MAX_REASON = 1000

// ReviewPanel is where a paused run asks a person to approve, request changes,
// or reject a proposed change (REQ-UI-30, ADR 0019). It stands beside the canvas,
// where the details of a step do, or beside the page of the run. The checkpoint
// comes from the event log; which Worker a change request re-runs, how many
// rounds remain and whether the text can be edited come from the server.
export function ReviewPanel({
  of,
  actions,
}: {
  /** The checkpoint on screen. It may just have been answered. */
  of?: PendingApproval
  actions?: ReactNode
}) {
  const { pending, info, unavailable, retry } = useApproval(of)
  if (!pending) return null
  return (
    <ReviewCard
      key={pending.id}
      pending={pending}
      info={info}
      detailsUnavailable={unavailable}
      onRetryDetails={retry}
      actions={actions}
    />
  )
}

function ReviewCard({
  pending,
  info,
  detailsUnavailable,
  onRetryDetails,
  actions,
}: {
  pending: PendingApproval
  info: ApprovalInfo | null
  detailsUnavailable: boolean
  onRetryDetails: () => void
  /** What the panel it is in can do, such as closing. */
  actions?: ReactNode
}) {
  const connected = useLive((s) => s.connected)
  const answer = useAnswer(pending.id)
  const budget = useLive((s) => s.audit?.workflow?.budget)
  const raised = useLive(useShallow((s) => raisedLimits(s.live)))
  const spentCost = useLive((s) => s.live.totalCostUsd)
  const spentTokens = useLive((s) => s.live.totalTokens)
  const approve = useLive((s) => s.approve)
  const reject = useLive((s) => s.reject)
  const requestChanges = useLive((s) => s.requestChanges)
  const { form, setForm, changes, setChanges } = useReviewForm(pending.id)
  const [reason, setReason] = useKept(`review reason ${pending.id}`, '')
  const [note, setNote] =
    form === 'changes' ? [changes, setChanges] : [reason, setReason]
  const [edited, setEdited] = useKept<string | null>(
    `review edit ${pending.id}`,
    null,
  )
  const [remember, setRemember] = useKept(`review remember ${pending.id}`, false)
  const [busy, setBusy] = useState(false)
  const [decisionError, setDecisionError] = useState<string | null>(null)

  // What was typed stays for the next time the form opens.
  useEscape(form !== 'decide', () => setForm('decide'))

  const change = useMemo(() => editableChange(pending), [pending])
  const files = useMemo(() => {
    if (!change) return []
    const { name, before } = change
    const after = edited ?? change.after
    const hunks = textHunks(before, after)
    const type = before ? ('modify' as const) : ('add' as const)
    return hunks.length > 0 ? [{ name, type, hunks, before, after }] : []
  }, [change, edited])

  const texts = useMemo(() => sentTexts(pending.input), [pending])

  const fixer = info?.revise && workflowLabel(info.revise)
  const left = budgetLeft({ ...budget, ...raised }, spentCost, spentTokens)
  const canRevise = Boolean(fixer) && (info?.roundsLeft ?? 0) > 0
  const cannotRevise = !info
    ? ''
    : !fixer
      ? 'No AI step wrote this, so there is none to ask for changes.'
      : info.roundsLeft > 0
        ? ''
        : `${fixer} has used all 3 revisions. Approve or reject this step.`
  const disabled = busy || connected || answer !== undefined

  async function decide(action: () => Promise<void>) {
    setBusy(true)
    setDecisionError(null)
    try {
      await action()
      const { error } = useLive.getState()
      setDecisionError(error)
      // The review is gone. How the run goes from here is what comes next.
      if (!error)
        document
          .querySelector<HTMLElement>('.activity-dock-toggle, .activity-tab')
          ?.focus({ preventScroll: true })
    } catch (error) {
      setDecisionError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    const text = note.trim()
    if (form === 'changes' && text)
      void decide(() => requestChanges(pending.id, text))
    if (form === 'reject') void decide(() => reject(pending.id, text))
  }

  return (
    <section className="review-panel" aria-label="Review" tabIndex={-1}>
      <header className="review-panel-header">
        <div>
          <RunMark state={answer ? decisionMarks[answer.kind] : 'paused'} />
          <p
            className="review-panel-state"
            data-answer={answer?.kind}
            role={answer && 'status'}
          >
            {answer ? decisionLabel(answer) : 'Waiting for your review'}
          </p>
          {!answer && actions}
        </div>
        <h3 className="review-panel-title">{pending.summary}</h3>
        <p className="review-panel-meta" aria-label="Step and operation">
          <span title={pending.nodeId}>{workflowLabel(pending.nodeId)}</span>
          {pending.operation && <span>{pending.operation}</span>}
          {left && <span>{left}</span>}
        </p>
      </header>

      <div className="review-payload">
        {/* The box of the change has its name already. */}
        {pending.paths.length > (change ? 1 : 0) && (
          <dl className="review-paths">
            <dt>Affected paths</dt>
            <dd>{pending.paths.join(', ')}</dd>
          </dl>
        )}
        {pending.request && (
          <code className="review-panel-request">{pending.request}</code>
        )}
        {change ? (
          <DiffFiles
            files={files}
            onEdit={
              info?.edit
                ? (_, text) => {
                    setEdited(text === change.after ? null : text)
                    return undefined
                  }
                : undefined
            }
          />
        ) : (
          pending.diff && <DiffView text={pending.diff} />
        )}
        {edited !== null && (
          <p className="review-edited" role="status">
            <Icon name="edit" />
            You changed what {info?.edit ? workflowLabel(info.edit) : 'AI'} wrote. The steps after it get your version.
            <button type="button" className="btn" onClick={() => setEdited(null)}>
              <Icon name="undo" />
              Undo my edits
            </button>
          </p>
        )}
        {texts.map(([name, text]) => (
          <section key={name} className="review-sent" aria-label={`Sends ${name}`}>
            <h4>What it sends as {name}</h4>
            <p>{text}</p>
          </section>
        ))}
        {!pending.diff &&
          pending.input !== undefined &&
          (pending.request ? (
            <details className="review-request-details" open={texts.length === 0}>
              <summary>Tool input</summary>
              <pre className="review-panel-input">
                {JSON.stringify(pending.input, null, 2)}
              </pre>
            </details>
          ) : (
            <pre className="review-panel-input">
              {JSON.stringify(pending.input, null, 2)}
            </pre>
          ))}
      </div>

      {decisionError && (
        <p className="prepare-field-error" role="alert">
          {decisionError}
        </p>
      )}
      {detailsUnavailable && (
        <div className="review-details-status" role="status">
          <span>Revision options could not load.</span>
          <button type="button" className="btn" onClick={onRetryDetails}>
            <Icon name="refresh" />
            Try again
          </button>
        </div>
      )}

      {form === 'decide' ? (
        <div className="review-panel-footer">
          <div className="review-panel-hint">
            {info?.standingKey && (
              <label className="field-check">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                />
                <span>Don't ask again to {pending.scope}</span>
              </label>
            )}
            {remember && (
              <p>
                Later runs skip this review{pending.text !== undefined && ', whatever the text is'}. Undo it in the settings of {workflowLabel(pending.nodeId)}.
              </p>
            )}
            {cannotRevise && <p>{cannotRevise}</p>}
          </div>
          <div
            className="review-panel-actions"
            role="group"
            aria-label="Review decision"
          >
            <button
              type="button"
              className="btn btn-danger"
              disabled={disabled}
              onClick={() => setForm('reject')}
            >
              <Icon name="close" />
              Reject
            </button>
            <button
              type="button"
              className="btn"
              disabled={disabled || !canRevise}
              onClick={() => setForm('changes')}
            >
              <Icon name="edit" />
              Request changes
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={disabled}
              onClick={() =>
                void decide(async () => {
                  await approve(
                    pending.id,
                    edited === null ? undefined : change?.whole(edited),
                    remember,
                  )
                  if (remember) libraryChanged()
                })
              }
            >
              <Icon name="check" />
              {busy
                ? 'Saving decision…'
                : edited === null
                  ? 'Approve this step'
                  : 'Approve with my edits'}
            </button>
          </div>
        </div>
      ) : (
        <form className="review-panel-form" onSubmit={submit}>
          <label>
            {form === 'changes'
              ? `What should ${fixer ?? 'the step'} change?`
              : 'Reason (optional)'}
            <textarea
              className="workspace-input"
              rows={3}
              value={note}
              maxLength={form === 'changes' ? MAX_FEEDBACK : MAX_REASON}
              required={form === 'changes'}
              autoFocus
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          {form === 'changes' && (
            <p className="review-panel-hint">
              {info?.roundsLeft} of 3 revisions left.
              {edited !== null &&
                ' Only this text is sent. Your edits above are not part of it.'}
            </p>
          )}
          <div
            className="review-panel-actions"
            role="group"
            aria-label="Submit review decision"
          >
            <button
              type="button"
              className="btn"
              onClick={() => setForm('decide')}
            >
              Back
            </button>
            <button
              type="submit"
              className={
                form === 'changes'
                  ? 'btn btn-primary'
                  : 'btn btn-danger'
              }
              disabled={disabled || (form === 'changes' && !note.trim())}
            >
              {form === 'changes'
                ? `Send to ${fixer ?? 'the step'}`
                : 'Reject and stop run'}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}

// DecisionHistory lists every review request and decision of the execution
// on screen, live or recorded (REQ-UI-31).
export function DecisionHistory() {
  const events = useLive((s) => s.live.events)
  const entries = useMemo(() => decisionHistory(events), [events])
  if (entries.length === 0) return null
  return (
    <section className="decision-history" aria-label="Review decisions">
      <h3 className="decision-history-title">Review decisions</h3>
      <ol className="rows">
        {entries.map((entry, i) => (
          <li
            key={`${entry.checkpointId}:${entry.kind}:${i}`}
          >
            <RunMark state={decisionMarks[entry.kind]} />
            <div className="row-text">
              <strong>{decisionLabel(entry)}</strong>
              <small>
                {workflowLabel(entry.nodeId)}
                {entry.operation && ` · ${entry.operation}`}
              </small>
              {entry.note && (
                <p className="decision-history-note">{entry.note}</p>
              )}
            </div>
            <time dateTime={entry.at}>
              {new Date(entry.at).toLocaleTimeString()}
            </time>
          </li>
        ))}
      </ol>
    </section>
  )
}

const decisionMarks: Record<DecisionEntry['kind'], string> = {
  requested: 'paused',
  granted: 'succeeded',
  rejected: 'failed',
  'changes-requested': 'changes',
}

function decisionLabel(entry: DecisionEntry): string {
  switch (entry.kind) {
    case 'requested':
      return 'Review requested'
    case 'granted':
      if (entry.standing) return 'Approved in an earlier run'
      return entry.edited ? 'Approved with edits' : 'Approved'
    case 'rejected':
      return 'Rejected'
    case 'changes-requested':
      return `Changes requested${entry.round ? `, round ${entry.round}` : ''}${entry.revise ? ` → ${workflowLabel(entry.revise)}` : ''}`
  }
}

import { useEffect, useMemo, useState, type FormEvent } from 'react'

import { useEscape } from '../core/keyboard'
import {
  budgetLeft,
  decisionHistory,
  pendingApproval,
  type DecisionEntry,
  type PendingApproval,
} from '../core/approvals'
import { fetchApprovals, type ApprovalInfo } from '../liveClient'
import { useLive } from '../liveStore'
import { DiffContent } from './ArtifactViewer'
import { RunMark } from './RunMark'

const MAX_FEEDBACK = 4000
const MAX_REASON = 1000

// ReviewPanel is where a paused run asks a person to approve, request changes,
// or reject a proposed change (REQ-UI-30, ADR 0019). The checkpoint comes from
// the event log; which Worker a change request re-runs, and how many rounds
// remain, come from the server.
export function ReviewPanel() {
  const events = useLive((s) => s.live.events)
  const execId = useLive(
    (s) => s.live.executionId || s.audit?.executionId || null,
  )
  const serverUrl = useLive((s) => s.serverUrl)
  const pending = useMemo(() => pendingApproval(events), [events])
  const pendingId = pending?.id
  const runState = useLive((s) => s.live.state)
  const [info, setInfo] = useState<ApprovalInfo | null>(null)
  const [unavailableFor, setUnavailableFor] = useState<string | null>(null)
  const [request, setRequest] = useState(0)

  useEffect(() => {
    if (!execId || !pendingId) return
    let cancelled = false
    fetchApprovals(serverUrl, execId)
      .then((list) => {
        if (cancelled) return
        setInfo(list.find((a) => a.checkpointId === pendingId) ?? null)
        setUnavailableFor(null)
      })
      .catch(() => {
        if (cancelled) return
        setInfo(null)
        setUnavailableFor(pendingId)
      })
    return () => {
      cancelled = true
    }
  }, [serverUrl, execId, pendingId, request])

  if (!pending || runState === 'cancelled' || runState === 'succeeded')
    return null
  return (
    <ReviewCard
      key={pending.id}
      pending={pending}
      info={info?.checkpointId === pending.id ? info : null}
      detailsUnavailable={unavailableFor === pending.id}
      onRetryDetails={() => {
        setUnavailableFor(null)
        setRequest((value) => value + 1)
      }}
    />
  )
}

function ReviewCard({
  pending,
  info,
  detailsUnavailable,
  onRetryDetails,
}: {
  pending: PendingApproval
  info: ApprovalInfo | null
  detailsUnavailable: boolean
  onRetryDetails: () => void
}) {
  const connected = useLive((s) => s.connected)
  const budget = useLive((s) => s.audit?.workflow?.budget)
  const spentCost = useLive((s) => s.live.totalCostUsd)
  const spentTokens = useLive((s) => s.live.totalTokens)
  const approve = useLive((s) => s.approve)
  const reject = useLive((s) => s.reject)
  const requestChanges = useLive((s) => s.requestChanges)
  const [mode, setMode] = useState<'decide' | 'changes' | 'reject'>('decide')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [decisionError, setDecisionError] = useState<string | null>(null)

  // What was typed stays for the next time the form opens.
  useEscape(mode !== 'decide', () => setMode('decide'))

  const left = budgetLeft(budget, spentCost, spentTokens)
  const canRevise = Boolean(info?.revise) && (info?.roundsLeft ?? 0) > 0
  const reviseHint = !info
    ? ''
    : !info.revise
      ? 'This action has no AI step to revise.'
      : info.roundsLeft > 0
        ? `Request changes sends feedback to ${info.revise}. ${info.roundsLeft} of 3 revisions left.`
        : `${info.revise} has used all 3 revisions. Approve or reject this step.`
  const disabled = busy || connected

  async function decide(action: () => Promise<void>) {
    setBusy(true)
    setDecisionError(null)
    try {
      await action()
      setDecisionError(useLive.getState().error)
    } catch (error) {
      setDecisionError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    const text = note.trim()
    if (mode === 'changes' && text)
      void decide(() => requestChanges(pending.id, text))
    if (mode === 'reject') void decide(() => reject(pending.id, text))
  }

  return (
    <section className="review-panel" aria-label="Review required">
      <header className="review-panel-header">
        <RunMark state="paused" />
        <div className="min-w-0">
          <p className="review-panel-state">Waiting for your review</p>
          <h3 className="review-panel-title">{pending.summary}</h3>
          <p className="review-panel-meta" aria-label="Step and operation">
            <span className="font-mono">{pending.nodeId}</span>
            {pending.operation && <span>{pending.operation}</span>}
            {left && <span>{left}</span>}
          </p>
        </div>
      </header>

      <div className="review-payload">
        {pending.paths.length > 0 && (
          <dl className="review-paths">
            <dt>Affected paths</dt>
            <dd>{pending.paths.join(', ')}</dd>
          </dl>
        )}
        {pending.request && (
          <code className="review-panel-request">{pending.request}</code>
        )}
        {pending.diff && <DiffContent text={pending.diff} />}
        {!pending.diff &&
          pending.input !== undefined &&
          (pending.request ? (
            <details className="review-request-details" open>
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
            Try again
          </button>
        </div>
      )}

      {mode === 'decide' ? (
        <div className="review-panel-footer">
          <p className="review-panel-hint">
            <span>Approval applies to this step only.</span> {reviseHint}
          </p>
          <div
            className="review-panel-actions"
            role="group"
            aria-label="Review decision"
          >
            <button
              type="button"
              className="btn btn-danger"
              disabled={disabled}
              onClick={() => setMode('reject')}
            >
              Reject
            </button>
            <button
              type="button"
              className="btn"
              disabled={disabled || !canRevise}
              onClick={() => setMode('changes')}
              title={reviseHint || undefined}
            >
              Request changes
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={disabled}
              onClick={() => void decide(() => approve(pending.id))}
            >
              {busy ? 'Saving decision…' : 'Approve this step'}
            </button>
          </div>
        </div>
      ) : (
        <form className="review-panel-form" onSubmit={submit}>
          <label>
            {mode === 'changes'
              ? `What should ${info?.revise ?? 'the step'} change?`
              : 'Reason (optional)'}
            <textarea
              className="workspace-input"
              rows={3}
              value={note}
              maxLength={mode === 'changes' ? MAX_FEEDBACK : MAX_REASON}
              required={mode === 'changes'}
              autoFocus
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <div
            className="review-panel-actions"
            role="group"
            aria-label="Submit review decision"
          >
            <button
              type="button"
              className="btn"
              onClick={() => {
                setMode('decide')
                setNote('')
              }}
            >
              Back
            </button>
            <button
              type="submit"
              className={
                mode === 'changes'
                  ? 'btn btn-primary'
                  : 'btn btn-danger'
              }
              disabled={disabled || (mode === 'changes' && !note.trim())}
            >
              {mode === 'changes'
                ? `Send to ${info?.revise ?? 'the step'}`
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
                {entry.nodeId}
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
      return 'Approved'
    case 'rejected':
      return 'Rejected'
    case 'changes-requested':
      return `Changes requested${entry.round ? `, round ${entry.round}` : ''}${entry.revise ? ` → ${entry.revise}` : ''}`
  }
}

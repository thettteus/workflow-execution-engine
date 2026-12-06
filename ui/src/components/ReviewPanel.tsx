import { useEffect, useMemo, useState, type FormEvent } from 'react'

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
  const [info, setInfo] = useState<ApprovalInfo | null>(null)

  useEffect(() => {
    if (!execId || !pendingId) return
    let cancelled = false
    fetchApprovals(serverUrl, execId)
      .then((list) => {
        if (!cancelled)
          setInfo(list.find((a) => a.checkpointId === pendingId) ?? null)
      })
      .catch(() => {
        if (!cancelled) setInfo(null)
      })
    return () => {
      cancelled = true
    }
  }, [serverUrl, execId, pendingId])

  if (!pending) return null
  return (
    <ReviewCard
      key={pending.id}
      pending={pending}
      info={info?.checkpointId === pending.id ? info : null}
    />
  )
}

function ReviewCard({
  pending,
  info,
}: {
  pending: PendingApproval
  info: ApprovalInfo | null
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

  const left = budgetLeft(budget, spentCost, spentTokens)
  const canRevise = Boolean(info?.revise) && (info?.roundsLeft ?? 0) > 0
  const reviseHint = !info
    ? ''
    : !info.revise
      ? 'This step has no single Worker to revise; approve or reject it.'
      : info.roundsLeft > 0
        ? `Request changes re-runs ${info.revise} · ${info.roundsLeft} of 3 rounds left`
        : `${info.revise} was revised 3 times; approve or reject this version.`
  const disabled = busy || connected

  async function decide(action: () => Promise<void>) {
    setBusy(true)
    try {
      await action()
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
        <div className="min-w-0">
          <h3 className="review-panel-title">{pending.summary}</h3>
          <span className="review-panel-state">Waiting for your review</span>
          <p className="review-panel-meta" aria-label="Step and operation">
            <span className="font-mono">{pending.nodeId}</span>
            {pending.operation && <span>{pending.operation}</span>}
            {left && <span>{left}</span>}
          </p>
        </div>
      </header>

      {pending.request && (
        <code className="review-panel-request">{pending.request}</code>
      )}
      {pending.diff ? (
        <DiffContent text={pending.diff} />
      ) : (
        <pre className="review-panel-input">
          {JSON.stringify(pending.input, null, 2)}
        </pre>
      )}

      {mode === 'decide' ? (
        <div className="review-panel-footer">
          <div
            className="review-panel-actions"
            role="group"
            aria-label="Review decision"
          >
            <button
              type="button"
              className="btn btn-primary"
              disabled={disabled}
              onClick={() => void decide(() => approve(pending.id))}
            >
              Approve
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
              className="btn review-panel-reject"
              disabled={disabled}
              onClick={() => setMode('reject')}
            >
              Reject
            </button>
          </div>
          {reviseHint && <p className="review-panel-hint">{reviseHint}</p>}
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
              type="submit"
              className={
                mode === 'changes'
                  ? 'btn btn-primary'
                  : 'btn review-panel-reject'
              }
              disabled={disabled || (mode === 'changes' && !note.trim())}
            >
              {mode === 'changes'
                ? `Send to ${info?.revise ?? 'the step'}`
                : 'Reject change'}
            </button>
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
      <ol>
        {entries.map((entry, i) => (
          <li
            key={`${entry.checkpointId}:${entry.kind}:${i}`}
            data-kind={entry.kind}
          >
            <div className="decision-history-row">
              <span className="decision-history-kind">
                {decisionLabel(entry)}
              </span>
              <span className="min-w-0 truncate">
                <span className="font-mono">{entry.nodeId}</span>
                {entry.operation && ` · ${entry.operation}`}
              </span>
              <time dateTime={entry.at}>
                {new Date(entry.at).toLocaleTimeString()}
              </time>
            </div>
            {entry.note && (
              <p className="decision-history-note">{entry.note}</p>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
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

// Approval checkpoints as the event log records them (ADR 0016, ADR 0019):
// the one pending decision a paused run waits on, and every decision so far.
// Pure, so a live run and a recorded one read the same way.

import type { WFEvent } from './live'

export interface PendingApproval {
  id: string
  nodeId: string
  operation: string
  summary: string
  paths: string[]
  /** The command or API request, for tools that are not file writes. */
  request: string
  /** A unified diff of the change, for file writes. */
  diff: string
  /** The complete redacted tool input, for anything a diff cannot show. */
  input: unknown
}

export type DecisionKind = 'requested' | 'granted' | 'changes-requested' | 'rejected'

export interface DecisionEntry {
  checkpointId: string
  nodeId: string
  kind: DecisionKind
  at: string
  operation: string
  /** The change request's round for its revision target. */
  round?: number
  revise?: string
  /** The reviewer's feedback, or the reason given for a rejection. */
  note?: string
}

const resolving = new Set(['ApprovalGranted', 'ApprovalRejected', 'ApprovalChangesRequested'])

/** pendingApproval returns the checkpoint the run waits on, if any. */
export function pendingApproval(events: WFEvent[]): PendingApproval | null {
  const pending = new Map<string, PendingApproval>()
  for (const ev of events) {
    const id = str(ev.payload?.checkpointId)
    if (!id) continue
    if (ev.type === 'ApprovalRequested') {
      pending.delete(id) // re-requested: keep insertion order newest-last
      pending.set(id, describe(id, ev))
    } else if (resolving.has(ev.type)) {
      pending.delete(id)
    }
  }
  return [...pending.values()].pop() ?? null
}

/** decisionHistory lists every request and decision in log order. */
export function decisionHistory(events: WFEvent[]): DecisionEntry[] {
  const operations = new Map<string, string>()
  const out: DecisionEntry[] = []
  for (const ev of events) {
    const checkpointId = str(ev.payload?.checkpointId)
    if (!checkpointId) continue
    const base = { checkpointId, nodeId: ev.nodeId ?? '', at: ev.timestamp }
    switch (ev.type) {
      case 'ApprovalRequested': {
        const operation = describe(checkpointId, ev).summary
        operations.set(checkpointId, operation)
        out.push({ ...base, kind: 'requested', operation })
        break
      }
      case 'ApprovalGranted':
        out.push({ ...base, kind: 'granted', operation: operations.get(checkpointId) ?? '' })
        break
      case 'ApprovalRejected':
        out.push({
          ...base,
          kind: 'rejected',
          operation: operations.get(checkpointId) ?? '',
          note: str(ev.payload?.reason) || undefined,
        })
        break
      case 'ApprovalChangesRequested':
        out.push({
          ...base,
          kind: 'changes-requested',
          operation: operations.get(checkpointId) ?? '',
          round: typeof ev.payload?.round === 'number' ? ev.payload.round : undefined,
          revise: str(ev.payload?.revise) || undefined,
          note: str(ev.payload?.feedback) || undefined,
        })
        break
    }
  }
  return out
}

/** budgetLeft describes what the run's budget still allows. */
export function budgetLeft(
  budget: { maxCostUsd?: number; maxTokens?: number } | undefined,
  spentCostUsd: number,
  spentTokens: number,
): string {
  const parts: string[] = []
  if (budget?.maxCostUsd && budget.maxCostUsd > 0) {
    parts.push(`$${Math.max(0, budget.maxCostUsd - spentCostUsd).toFixed(4)} left`)
  }
  if (budget?.maxTokens && budget.maxTokens > 0) {
    parts.push(`${Math.max(0, budget.maxTokens - spentTokens)} tok left`)
  }
  return parts.join(' / ')
}

function describe(id: string, ev: WFEvent): PendingApproval {
  const mutation = record(ev.payload?.mutation)
  const input = ev.payload?.input
  const paths = strings(mutation?.paths)
  const method = str(mutation?.method)
  const url = str(mutation?.url)
  return {
    id,
    nodeId: ev.nodeId ?? '',
    operation: str(mutation?.operation),
    summary: str(mutation?.summary) || `Run ${ev.nodeId ?? 'tool'}`,
    paths,
    request: strings(mutation?.command).join(' ') || (method && url ? `${method} ${url}` : ''),
    diff: str(mutation?.diff) || newFileDiff(paths, record(input)),
    input,
  }
}

// newFileDiff shows a write's whole content as added lines when the event
// carries no diff (a file too large or binary to compare, or an older run).
function newFileDiff(paths: string[], input: Record<string, unknown> | null): string {
  if (str(input?.op) !== 'write') return ''
  const content = str(input?.content)
  if (!content) return ''
  const path = str(input?.path) || paths[0] || 'file'
  const lines = content.replace(/\n$/, '').split(/\r?\n/)
  return [`--- /dev/null`, `+++ b/${path}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`)].join('\n') + '\n'
}

function record(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((item): item is string => typeof item === 'string') : []
}

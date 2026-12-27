// Approval checkpoints as the event log records them (ADR 0016, ADR 0019):
// the one pending decision a paused run waits on, and every decision so far.
// Pure, so a live run and a recorded one read the same way.

import { beforeChange, fileDiff, filesInDiff } from './lineDiff'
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
  /** The whole text a write leaves in the file, when it is one. */
  text?: string
  /** What an approval that also answers in later runs would cover. */
  scope: string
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
  /** What was approved is the reviewer's own version. */
  edited?: boolean
  /** Nobody was asked: an approval of an earlier run answered. */
  standing?: boolean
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
        out.push({
          ...base,
          kind: 'granted',
          operation: operations.get(checkpointId) ?? describe(checkpointId, ev).summary,
          edited: ev.payload?.edited !== undefined,
          standing: ev.payload?.standing !== undefined,
        })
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

export interface TextChange {
  /** The file's path. */
  name: string
  before: string
  after: string
  /** The same change as a diff. */
  diff: string
}

/** What a file had before the text a step wrote to it, or before the text an AI
 *  step wrote for it: the review recorded it. The texts are those the step made.
 *  Unset for a new file, and when nobody was asked. */
export function changeOf(events: WFEvent[], step: string, texts: string[]): TextChange | undefined {
  // Another step can write the same text to another file.
  const own = events.some((ev) => ev.nodeId === step && ev.type.startsWith('Approval'))
  for (let i = events.length - 1; i >= 0; i--) {
    const { type, nodeId, payload } = events[i]
    if (type !== 'ApprovalRequested' && type !== 'ApprovalGranted') continue
    if (own && nodeId !== step) continue
    const mutation = record(payload?.mutation)
    const field = str(mutation?.text)
    const proposed = record(payload?.input)?.[field]
    const diff = str(mutation?.diff)
    if (typeof proposed !== 'string' || !diff) continue
    // A person may have changed the text before the step wrote it.
    const call = events.slice(i).findLast((ev) => ev.type === 'ToolCalled' && ev.nodeId === nodeId)
    const written = record(call?.payload?.input)?.[field] ?? proposed
    const after = texts.find((text) => text === written)
    if (after === undefined) continue
    const [file] = filesInDiff(diff)
    if (!file || file.type === 'add') return undefined
    const name = file.newPath
    const before = beforeChange(proposed, file.hunks)
    return { name, before, after, diff: after === proposed ? diff : fileDiff(name, before, after) }
  }
  return undefined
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

// The command or API request of a mutation, for tools that are not file writes.
function requestOf(mutation: Record<string, unknown> | null): string {
  const method = str(mutation?.method)
  const url = str(mutation?.url)
  return strings(mutation?.command).join(' ') || (method && url ? `${method} ${url}` : '')
}

/** What an approval that also answers in later runs lets a step do, as in "may
 *  …" (ADR 0027). The text of a write may differ; the rest is always the same. */
export function standingScope(value: unknown): string {
  const mutation = record(value)
  const paths = strings(mutation?.paths).join(', ')
  if (mutation?.text) return `write to ${paths}`
  const request = requestOf(mutation)
  if (!request) return `${str(mutation?.summary)} ${paths}`.trim()
  if (!mutation?.command) return `send the same data to ${str(mutation?.url)}`
  // A script can be a whole file long. It is on screen beside this.
  const words = request.replace(/\s+/g, ' ')
  return `run ${words.length > 60 ? `${words.slice(0, 60)}…` : words}`
}

function describe(id: string, ev: WFEvent): PendingApproval {
  const mutation = record(ev.payload?.mutation)
  const input = ev.payload?.input
  const paths = strings(mutation?.paths)
  return {
    id,
    nodeId: ev.nodeId ?? '',
    operation: str(mutation?.operation),
    summary: str(mutation?.summary) || `Run ${ev.nodeId ?? 'tool'}`,
    paths,
    request: requestOf(mutation),
    diff: str(mutation?.diff) || newFileDiff(paths, record(input)),
    input,
    text: strOrNone(record(input)?.[str(mutation?.text)]),
    scope: standingScope(mutation),
  }
}

/** The texts a web request carries in its body, such as a review it publishes.
 *  Short values, such as a status, stay in the tool input. */
export function sentTexts(input: unknown): [string, string][] {
  return Object.entries(record(record(input)?.bodyJson) ?? {}).filter(
    (field): field is [string, string] =>
      typeof field[1] === 'string' &&
      (field[1].includes('\n') || field[1].length > 60),
  )
}

export interface EditableChange {
  name: string
  before: string
  after: string
  /** The whole text to send for one a person changed, with the line ends the
   *  proposal has. */
  whole: (text: string) => string
}

/** The text a write proposes and the one it replaces, for a person to change. */
export function editableChange({
  diff,
  paths,
  text,
}: PendingApproval): EditableChange | undefined {
  if (text === undefined) return undefined
  const windows = text.includes('\r\n')
  const plain = text.replace(/\r\n/g, '\n')
  const asProposed = (t: string) => (windows ? t.replace(/\n/g, '\r\n') : t)
  // Two kinds of line ends in one file: sending it back would change them all.
  if (asProposed(plain) !== text) return undefined
  const end = plain.endsWith('\n') ? '\n' : ''
  const after = end ? plain.slice(0, -1) : plain
  const [file] = filesInDiff(diff)
  return {
    name: paths[0] ?? 'file',
    before: file ? beforeChange(after, file.hunks) : '',
    after,
    whole: (edited) => asProposed(edited + end),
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

const strOrNone = (v: unknown) => (typeof v === 'string' ? v : undefined)

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((item): item is string => typeof item === 'string') : []
}

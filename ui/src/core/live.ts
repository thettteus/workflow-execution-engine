// The live-execution reducer: fold the `wee serve` event stream (ADR 0009) into
// the state the workspace renders — per-node status, a Gantt-ready timeline,
// running cost, and the artifacts as they land. It is pure and framework-free
// (no React, no EventSource), so the exact same fold drives a live run and a
// replayed one, and the whole thing is unit-tested without a server.
//
// Events are the one source of truth (PRIN-02): this derives state from them,
// never the other way round. The mapping mirrors what core/engine emits per
// node — WorkerStarted → CacheHit|CacheMiss → [ToolCalled/ToolResult,
// Retry/ContractViolation] → ArtifactCreated → WorkerFinished, or a terminal
// Failure with no WorkerFinished (core/engine/node.go).

export type WFEventType =
  | 'ExecutionStarted'
  | 'ExecutionFinished'
  | 'WorkerStarted'
  | 'WorkerFinished'
  | 'ToolCalled'
  | 'ToolResult'
  | 'ArtifactCreated'
  | 'ContractValidated'
  | 'ContractViolation'
  | 'Retry'
  | 'Failure'
  | 'CacheHit'
  | 'CacheMiss'
  | 'BudgetWarning'
  | 'BudgetExceeded'
  | 'BudgetRaised'
  | 'ApprovalRequested'
  | 'ApprovalGranted'
  | 'ApprovalRejected'
  | 'ApprovalChangesRequested'
  | 'Cancelled'
  | 'ModelEscalated'

/** WFEvent mirrors core/domain.Event by JSON tag — the exact object each
 *  WebSocket text frame carries (byte-identical to `wee run --json`). */
export interface WFEvent {
  type: WFEventType
  timestamp: string
  executionId: string
  nodeId?: string
  prevHash: string
  payload?: Record<string, unknown>
}

// A node's live status. The engine emits no distinct "queued" or "skipped"
// event in Phase 1: a node is `pending` until its WorkerStarted arrives, and a
// node skipped by a false conditional edge simply never leaves `pending`.
export type NodeStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'cached' | 'paused' | 'cancelled'

export type RunState = 'idle' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'paused'

export interface NodeLive {
  id: string
  status: NodeStatus
  /** Each time it ran, as epoch ms. A change request or a resume runs it again.
   *  The wait for an approval is part of the turn it interrupts. */
  turns: { from: number; to?: number }[]
  costUsd: number
  tokens: number
  cached: boolean
  retries: number
  // The model that answered (or last failed), and how many times a cascade
  // moved this node to a costlier tier (REQ-ROUTE-03).
  model?: string
  escalations?: number
  error?: string
  /** It failed because a person rejected its change. */
  rejected?: boolean
}

export interface LiveArtifact {
  nodeId: string
  hash: string
  type: string
  at: number
}

export interface LiveState {
  executionId: string | null
  workflow?: string
  version?: string
  state: RunState
  startedAt?: number
  endedAt?: number
  nodes: Record<string, NodeLive>
  artifacts: LiveArtifact[]
  totalCostUsd: number
  totalTokens: number
  savedCostUsd: number // avoided spend attributed to cache hits (REQ-METRIC-02 proxy)
  savedTokens: number
  events: WFEvent[]
}

function ms(ts: string): number {
  const t = Date.parse(ts)
  return Number.isNaN(t) ? 0 : t
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function freshNode(id: string): NodeLive {
  return { id, status: 'pending', turns: [], costUsd: 0, tokens: 0, cached: false, retries: 0 }
}

/** errorParts reads what went wrong and what to do from a step's error, without
 *  the parts that repeat where it happened: the card is the step. */
export function errorParts(error: string): { what: string; fix?: string } {
  const [what, fix] = error
    .replace(/^node "[^"]*": (tool (call|execution) failed: )*/, '')
    .replace(/: http: request returned status (\d+) for \S+:/, ' (HTTP $1):')
    .replace(
      /^output failed the node's Contract: (output failed schema validation:)?/,
      'The answer does not have the format this step asks for:',
    )
    .replace(/- \/: /g, '- ')
    .split('; likely fix: ')
  return { what, fix }
}

/** How long a step took, over all its turns. Unset until the last one ends. */
export function tookMs({ turns }: NodeLive): number | undefined {
  if (turns.at(-1)?.to === undefined) return undefined
  return turns.reduce((sum, { from, to = from }) => sum + to - from, 0)
}

/** emptyLive is the pre-run state. Seed it with the workflow's node ids so the
 *  canvas shows every node as `pending` before the first event arrives. */
export function emptyLive(nodeIds: string[] = []): LiveState {
  const nodes: Record<string, NodeLive> = {}
  for (const id of nodeIds) nodes[id] = freshNode(id)
  return {
    executionId: null,
    state: 'idle',
    nodes,
    artifacts: [],
    totalCostUsd: 0,
    totalTokens: 0,
    savedCostUsd: 0,
    savedTokens: 0,
    events: [],
  }
}

/** reduce folds one event into the state, immutably (a new state, new nodes
 *  map, new node object) so it drops straight into a store's setState. */
export function reduce(prev: LiveState, ev: WFEvent): LiveState {
  const next: LiveState = {
    ...prev,
    nodes: prev.nodes,
    artifacts: prev.artifacts,
    events: [...prev.events, ev],
  }
  const at = ms(ev.timestamp)
  const p = ev.payload ?? {}

  const patchNode = (id: string, patch: Partial<NodeLive>) => {
    const cur = next.nodes[id] ?? freshNode(id)
    next.nodes = { ...next.nodes, [id]: { ...cur, ...patch } }
  }
  const ended = (id: string) =>
    (next.nodes[id]?.turns ?? []).map((turn) =>
      turn.to === undefined ? { ...turn, to: at } : turn,
    )

  switch (ev.type) {
    case 'ExecutionStarted':
      next.executionId = ev.executionId
      next.state = 'running'
      next.startedAt = at
      next.workflow = str(p.workflow)
      next.version = str(p.version)
      return next

    case 'WorkerStarted':
      if (next.endedAt !== undefined) {
        // Work after an ExecutionFinished is a resumed segment, which emits no
        // new ExecutionStarted: the run is running again until it finishes.
        next.state = 'running'
        next.endedAt = undefined
      }
      if (ev.nodeId) {
        const { turns } = next.nodes[ev.nodeId] ?? freshNode(ev.nodeId)
        const last = turns.at(-1)
        patchNode(ev.nodeId, {
          status: 'running',
          cached: false,
          error: undefined,
          rejected: false,
          // An approved step goes on with the turn that waited.
          turns: last && last.to === undefined ? turns : [...turns, { from: at }],
        })
      }
      return next

    case 'CacheHit':
      if (ev.nodeId) patchNode(ev.nodeId, { cached: true })
      next.savedCostUsd += num(p.savedCostUsd)
      next.savedTokens += num(p.savedTokens)
      return next

    case 'Retry':
      if (ev.nodeId) {
        const cur = next.nodes[ev.nodeId] ?? freshNode(ev.nodeId)
        patchNode(ev.nodeId, { retries: cur.retries + 1 })
      }
      return next

    case 'ModelEscalated':
      if (ev.nodeId) {
        const cur = next.nodes[ev.nodeId] ?? freshNode(ev.nodeId)
        const to = p.to as Record<string, unknown> | undefined
        patchNode(ev.nodeId, { escalations: (cur.escalations ?? 0) + 1, model: str(to?.model) || cur.model })
      }
      return next

    case 'ArtifactCreated':
      if (ev.nodeId) {
        next.artifacts = [...next.artifacts, { nodeId: ev.nodeId, hash: str(p.hash), type: str(p.type), at }]
      }
      return next

    case 'WorkerFinished':
      if (ev.nodeId) {
        const cur = next.nodes[ev.nodeId] ?? freshNode(ev.nodeId)
        const cost = num(p.costUsd)
        const tokens = num(p.tokens)
        patchNode(ev.nodeId, {
          status: cur.cached ? 'cached' : 'succeeded',
          turns: ended(ev.nodeId),
          costUsd: cur.costUsd + cost,
          tokens: cur.tokens + tokens,
          model: str(p.model) || cur.model,
        })
        next.totalCostUsd += cost
        next.totalTokens += tokens
      }
      return next

    case 'Failure':
      if (ev.nodeId) {
        // Attempts the contract rejected were still billed; the engine reports
        // that spend on Failure (REQ-BUDGET-03). Absent on older logs → 0.
        const cur = next.nodes[ev.nodeId] ?? freshNode(ev.nodeId)
        const cost = num(p.costUsd)
        const tokens = num(p.tokens)
        const review = prev.events.findLast(
          (e) => e.nodeId === ev.nodeId && e.type.startsWith('Approval'),
        )
        const rejected = review?.type === 'ApprovalRejected'
        // It was stopped with the run, or because another step failed.
        const stopped = !rejected && str(p.error).includes('context canceled')
        patchNode(ev.nodeId, {
          model: str(p.model) || cur.model,
          status: stopped ? 'cancelled' : 'failed',
          rejected,
          turns: ended(ev.nodeId),
          error: rejected
            ? ['You rejected this change', str(review.payload?.reason)]
                .filter(Boolean)
                .join(': ')
            : stopped
              ? undefined
              : str(p.error),
          costUsd: cur.costUsd + cost,
          tokens: cur.tokens + tokens,
        })
        next.totalCostUsd += cost
        next.totalTokens += tokens
      }
      return next

    case 'ApprovalRequested':
      if (ev.nodeId) patchNode(ev.nodeId, { status: 'paused' })
      return next

    case 'ApprovalGranted':
    case 'ApprovalRejected':
    case 'ApprovalChangesRequested':
      // A decision resumes the paused run; a resumed segment emits no new
      // ExecutionStarted. After a change request the gated step waits for the
      // revised proposal, not for a person.
      if (next.state === 'paused') {
        next.state = 'running'
        next.endedAt = undefined
      }
      if (ev.type === 'ApprovalChangesRequested' && ev.nodeId)
        patchNode(ev.nodeId, { status: 'pending', turns: ended(ev.nodeId) })
      return next

    case 'Cancelled':
      next.state = 'cancelled'
      return next

    case 'ExecutionFinished': {
      const s = str(p.state)
      next.state =
        s === 'succeeded'
          ? 'succeeded'
          : s === 'cancelled'
            ? 'cancelled'
            : s === 'failed'
              ? 'failed'
              : s === 'paused'
                ? 'paused'
                : next.state
      next.endedAt = at
      if (next.state !== 'paused')
        for (const [id, { status }] of Object.entries(next.nodes))
          patchNode(id, {
            turns: ended(id),
            // The server stopped while it worked, so nothing recorded its end.
            status: status === 'running' ? 'cancelled' : status,
          })
      return next
    }

    default:
      // CacheMiss, ToolCalled, ToolResult, ContractValidated, ContractViolation,
      // BudgetWarning, BudgetExceeded, BudgetRaised — recorded in events[], no
      // state change.
      return next
  }
}

/** reduceAll folds a whole event sequence from empty — used to load a finished
 *  run (GET /api/executions/{id}) through the identical path as the live one. */
export function reduceAll(events: WFEvent[], nodeIds: string[] = []): LiveState {
  return events.reduce(reduce, emptyLive(nodeIds))
}

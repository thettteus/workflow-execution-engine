import type { LiveState, NodeStatus } from './live'
import { nodeKind, type Node } from './model'

export interface StepSpan {
  id: string
  kind: 'ai' | 'tool'
  status: NodeStatus
  /** From start to finish, waiting included. Unset when the step never ran. */
  ms?: number
  /** Fractions of the whole run. */
  left: number
  width: number
  /** The parts spent waiting for approval, as fractions of the whole run. */
  waits: { left: number; width: number }[]
}

const answered = [
  'ApprovalGranted',
  'ApprovalRejected',
  'ApprovalChangesRequested',
]

/** Places every step of a run on the run's own time, in the order they
 *  started. Steps that never ran come last. */
export function runSteps(live: LiveState, nodes: Node[], now: number) {
  const start = live.startedAt ?? now
  const end = Math.max(live.endedAt ?? now, start + 1)
  const span = end - start
  const steps = nodes.map((node): StepSpan & { from: number } => {
    const own = live.nodes[node.id]
    const waits: { from: number; to: number }[] = []
    for (const event of live.events) {
      if (event.nodeId !== node.id) continue
      const at = Date.parse(event.timestamp)
      if (event.type === 'ApprovalRequested') waits.push({ from: at, to: end })
      else if (answered.includes(event.type) && waits.length > 0)
        waits[waits.length - 1].to = at
    }
    const from = Math.min(own?.startedAt ?? Infinity, waits[0]?.from ?? Infinity)
    const base = {
      id: node.id,
      kind: nodeKind(node) === 'tool' ? ('tool' as const) : ('ai' as const),
      status: own?.status ?? 'pending',
      from,
    }
    if (!Number.isFinite(from)) return { ...base, left: 0, width: 0, waits: [] }
    const to = Math.max(own?.endedAt ?? end, from)
    return {
      ...base,
      ms: to - from,
      left: (from - start) / span,
      width: (to - from) / span,
      waits: waits.map((wait) => ({
        left: (wait.from - start) / span,
        width: Math.max(Math.min(wait.to, to) - wait.from, 0) / span,
      })),
    }
  })
  return {
    ms: span,
    steps: steps.sort((a, b) =>
      a.from === b.from ? 0 : a.from < b.from ? -1 : 1,
    ),
  }
}

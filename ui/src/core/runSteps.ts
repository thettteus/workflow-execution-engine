import { limitStop } from './budget'
import { duration } from './chartData'
import { workflowLabel } from './labels'
import type { LiveState, NodeStatus } from './live'
import { nodeKind, type Node } from './model'

export interface StepSpan {
  id: string
  kind: 'ai' | 'tool'
  status: NodeStatus
  /** Over all its turns, waiting included. Unset when the step never ran. */
  ms?: number
  /** Each time it ran, as fractions of the whole run. */
  turns: Part[]
  /** What of that was spent waiting for approval. */
  waits: Part[]
}

interface Part {
  left: number
  width: number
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
    const turns = (own?.turns ?? []).map(({ from, to = end }) => ({ from, to }))
    const part = ({ from, to }: { from: number; to: number }) => ({
      left: (from - start) / span,
      width: Math.max(to - from, 0) / span,
    })
    return {
      id: node.id,
      kind: nodeKind(node) === 'tool' ? 'tool' : 'ai',
      status: own?.status ?? 'pending',
      from: turns[0]?.from ?? Infinity,
      ms: turns.length
        ? turns.reduce((sum, { from, to }) => sum + Math.max(to - from, 0), 0)
        : undefined,
      turns: turns.map(part),
      waits: waits.map(part),
    }
  })
  return {
    ms: span,
    steps: steps.sort((a, b) =>
      a.from === b.from ? 0 : a.from < b.from ? -1 : 1,
    ),
  }
}

/** How a run stands, in the same few words wherever it is shown. */
export function headline(live: LiveState, now: number) {
  const ms = (live.endedAt ?? now) - (live.startedAt ?? now)
  const at = (status: NodeStatus) =>
    Object.values(live.nodes).find((n) => n.status === status)
  const failed = at('failed')
  const paused = at('paused')
  switch (live.state) {
    case 'succeeded':
      return `Succeeded in ${duration(ms)}`
    case 'failed':
      if (limitStop(live)) return 'Stopped at its limit'
      return failed
        ? `${failed.rejected ? 'Rejected' : 'Failed'} at ${workflowLabel(failed.id)}`
        : 'Failed'
    case 'paused':
      return paused ? `Paused at ${workflowLabel(paused.id)}` : 'Paused'
    case 'cancelled':
      return `Cancelled after ${duration(ms)}`
    default:
      return ms < 1000 ? 'Running' : `Running for ${duration(ms)}`
  }
}

export const stepsDone = (live: LiveState) =>
  Object.values(live.nodes).filter((n) =>
    ['succeeded', 'cached'].includes(n.status),
  ).length

import { useMemo } from 'react'

import { artifactIn, type Artifact } from './core/artifact'
import type { NodeRecord } from './core/audit'
import { givenValue } from './core/steps'
import { useLive } from './liveStore'

/** What a step of the run on screen made. Without a step, only the record says. */
export function useArtifact(record: NodeRecord | undefined, step?: string): Artifact | undefined {
  const node = useLive((s) => s.audit?.workflow.nodes.find(({ id }) => id === step))
  const inputs = useLive((s) => s.audit?.inputs)
  const call = useLive((s) =>
    step === undefined
      ? undefined
      : s.live.events.findLast((e) => e.type === 'ToolCalled' && e.nodeId === step)?.payload?.input,
  ) as Record<string, unknown> | undefined
  return useMemo(() => {
    if (!record) return undefined
    // The calls of an AI step are what it read, not what it answered.
    if (node?.worker) return artifactIn(record)
    // A reused output has no call: the definition says what it would have been.
    const planned = Object.entries(node?.tool?.input ?? {}).map(([key, value]) => [
      key,
      (typeof value === 'string' && givenValue(value, inputs ?? {})) || value,
    ])
    return artifactIn(record, call ?? Object.fromEntries(planned))
  }, [record, node, inputs, call])
}

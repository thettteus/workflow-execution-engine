import { useMemo } from 'react'

import { changeOf, type TextChange } from './core/approvals'
import { artifactIn, type Artifact } from './core/artifact'
import { isObject } from './core/artifactPresentation'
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

/** What the text a step made replaced, when the run on screen recorded it. An
 *  AI step's answer has the text in one of its fields. */
export function useTextChange(made: unknown, step?: string): TextChange | undefined {
  const events = useLive((s) => s.live.events)
  return useMemo(() => {
    if (!step) return undefined
    const texts = isObject(made) ? Object.values(made) : [made]
    return changeOf(
      events,
      step,
      texts.filter((text): text is string => typeof text === 'string'),
    )
  }, [events, step, made])
}

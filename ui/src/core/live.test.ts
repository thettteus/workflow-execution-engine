import { describe, expect, it } from 'vitest'

import { emptyLive, errorParts, reduceAll, tookMs, type WFEvent } from './live'

const execId = 'wf-20260718T000000-aaaa'

function ev(partial: Partial<WFEvent> & Pick<WFEvent, 'type'>): WFEvent {
  return {
    executionId: execId,
    timestamp: '2026-07-18T00:00:00.000Z',
    prevHash: 'x',
    ...partial,
  }
}

describe('errorParts', () => {
  it('keeps the cause and the fix, without where it happened', () => {
    expect(
      errorParts(
        'node "get": tool call failed: x.test did not accept the key: http: request returned status 401 for https://x.test/a/b: Bad credentials; likely fix: save a valid one',
      ),
    ).toEqual({ what: 'x.test did not accept the key (HTTP 401): Bad credentials', fix: 'save a valid one' })
    expect(
      errorParts(
        `node "classify": output failed the node's Contract: output failed schema validation:\n  - /: missing properties 'label'; likely fix: adjust the goal`,
      ).what,
    ).toBe(`The answer does not have the format this step asks for:\n  - missing properties 'label'`)
    expect(errorParts('You rejected this change: not now').what).toBe('You rejected this change: not now')
  })
})

describe('live reduce', () => {
  it('starts idle and moves to running on ExecutionStarted', () => {
    const live = reduceAll(
      [ev({ type: 'ExecutionStarted', payload: { workflow: 'wf', version: '1.0.0' } })],
      ['a'],
    )
    expect(live.state).toBe('running')
    expect(live.executionId).toBe(execId)
    expect(live.workflow).toBe('wf')
    expect(live.nodes.a.status).toBe('pending')
  })

  it('follows a fresh success sequence: started -> cache miss -> artifact -> finished', () => {
    const live = reduceAll(
      [
        ev({ type: 'ExecutionStarted', payload: { workflow: 'wf', version: '1.0.0' } }),
        ev({ type: 'WorkerStarted', nodeId: 'a' }),
        ev({ type: 'CacheMiss', nodeId: 'a', payload: { key: 'k' } }),
        ev({ type: 'ArtifactCreated', nodeId: 'a', payload: { hash: 'h1', type: 'json' } }),
        ev({ type: 'WorkerFinished', nodeId: 'a', payload: { costUsd: 0.02, tokens: 10 } }),
        ev({ type: 'ExecutionFinished', payload: { state: 'succeeded' } }),
      ],
      ['a'],
    )
    expect(live.nodes.a.status).toBe('succeeded')
    expect(live.nodes.a.cached).toBe(false)
    expect(live.totalCostUsd).toBeCloseTo(0.02)
    expect(live.totalTokens).toBe(10)
    expect(live.artifacts).toEqual([{ nodeId: 'a', hash: 'h1', type: 'json', at: expect.any(Number) }])
    expect(live.state).toBe('succeeded')
  })

  it('marks a node cached and tracks avoided spend on a cache hit', () => {
    const live = reduceAll(
      [
        ev({ type: 'ExecutionStarted', payload: { workflow: 'wf', version: '1.0.0' } }),
        ev({ type: 'WorkerStarted', nodeId: 'a' }),
        ev({ type: 'CacheHit', nodeId: 'a', payload: { key: 'k', savedCostUsd: 0.05, savedTokens: 100 } }),
        ev({ type: 'ArtifactCreated', nodeId: 'a', payload: { hash: 'h1', type: 'json' } }),
        ev({ type: 'WorkerFinished', nodeId: 'a', payload: { costUsd: 0, tokens: 0 } }),
        ev({ type: 'ExecutionFinished', payload: { state: 'succeeded' } }),
      ],
      ['a'],
    )
    expect(live.nodes.a.status).toBe('cached')
    expect(live.nodes.a.cached).toBe(true)
    expect(live.savedCostUsd).toBeCloseTo(0.05)
    expect(live.savedTokens).toBe(100)
    expect(live.totalCostUsd).toBe(0)
  })

  it('marks a node failed on Failure with no WorkerFinished', () => {
    const live = reduceAll(
      [
        ev({ type: 'ExecutionStarted', payload: { workflow: 'wf', version: '1.0.0' } }),
        ev({ type: 'WorkerStarted', nodeId: 'a' }),
        ev({ type: 'Failure', nodeId: 'a', payload: { error: 'boom' } }),
        ev({ type: 'ExecutionFinished', payload: { state: 'failed' } }),
      ],
      ['a'],
    )
    expect(live.nodes.a.status).toBe('failed')
    expect(live.nodes.a.error).toBe('boom')
    expect(live.state).toBe('failed')
  })

  it('counts the billed spend a Failure reports for rejected attempts', () => {
    const live = reduceAll(
      [
        ev({ type: 'ExecutionStarted', payload: { workflow: 'wf', version: '1.0.0' } }),
        ev({ type: 'WorkerStarted', nodeId: 'a' }),
        ev({ type: 'WorkerFinished', nodeId: 'a', payload: { costUsd: 0.01, tokens: 5 } }),
        ev({ type: 'WorkerStarted', nodeId: 'b' }),
        ev({ type: 'Failure', nodeId: 'b', payload: { error: 'contract violation', costUsd: 0.03, tokens: 30 } }),
        ev({ type: 'ExecutionFinished', payload: { state: 'failed' } }),
      ],
      ['a', 'b'],
    )
    expect(live.nodes.b.costUsd).toBeCloseTo(0.03)
    expect(live.nodes.b.tokens).toBe(30)
    expect(live.totalCostUsd).toBeCloseTo(0.04)
    expect(live.totalTokens).toBe(35)
  })

  it('counts retries', () => {
    const live = reduceAll(
      [
        ev({ type: 'ExecutionStarted', payload: { workflow: 'wf', version: '1.0.0' } }),
        ev({ type: 'WorkerStarted', nodeId: 'a' }),
        ev({ type: 'Retry', nodeId: 'a', payload: { attempt: 1 } }),
        ev({ type: 'Retry', nodeId: 'a', payload: { attempt: 2 } }),
        ev({ type: 'WorkerFinished', nodeId: 'a', payload: { costUsd: 0, tokens: 0 } }),
      ],
      ['a'],
    )
    expect(live.nodes.a.retries).toBe(2)
  })

  it('records a cascade escalation and the model that answered (REQ-ROUTE-03)', () => {
    const live = reduceAll(
      [
        ev({ type: 'ExecutionStarted', payload: { workflow: 'wf', version: '1.0.0' } }),
        ev({ type: 'WorkerStarted', nodeId: 'a' }),
        ev({ type: 'Retry', nodeId: 'a', payload: { attempt: 1 } }),
        ev({
          type: 'ModelEscalated',
          nodeId: 'a',
          payload: { attempt: 1, from: { provider: 'openai', model: 'gpt-4o-mini' }, to: { provider: 'openai', model: 'gpt-4.1' } },
        }),
        ev({ type: 'WorkerFinished', nodeId: 'a', payload: { costUsd: 0.01, tokens: 30, provider: 'openai', model: 'gpt-4.1' } }),
      ],
      ['a'],
    )
    expect(live.nodes.a.escalations).toBe(1)
    expect(live.nodes.a.retries).toBe(1)
    expect(live.nodes.a.model).toBe('gpt-4.1')
  })

  it('reflects cancellation', () => {
    const live = reduceAll(
      [
        ev({ type: 'ExecutionStarted', payload: { workflow: 'wf', version: '1.0.0' } }),
        ev({ type: 'WorkerStarted', nodeId: 'a' }),
        ev({ type: 'Cancelled' }),
        ev({ type: 'ExecutionFinished', payload: { state: 'cancelled' } }),
      ],
      ['a'],
    )
    expect(live.state).toBe('cancelled')
  })

  it('leaves no step running in a run the server closed', () => {
    const live = reduceAll(
      [
        ev({ type: 'ExecutionStarted', payload: { workflow: 'wf' } }),
        ev({ type: 'WorkerFinished', nodeId: 'a', payload: {} }),
        ev({ type: 'WorkerStarted', nodeId: 'b' }),
        ev({ type: 'Cancelled' }),
        ev({ type: 'ExecutionFinished', payload: { state: 'cancelled' } }),
      ],
      ['a', 'b', 'c'],
    )
    expect(Object.values(live.nodes).map(({ status }) => status)).toEqual(['succeeded', 'cancelled', 'pending'])
  })

  it('tells a step that a cancel stopped from one that failed', () => {
    const s = reduceAll(
      [
        ev({ type: 'ExecutionStarted', payload: { workflow: 'wf' } }),
        ev({ type: 'WorkerStarted', nodeId: 'a' }),
        ev({ type: 'Failure', nodeId: 'a', payload: { error: 'node "a": context canceled' } }),
        ev({ type: 'ExecutionFinished', payload: { state: 'cancelled' } }),
      ],
      ['a'],
    )
    expect(s.nodes.a).toMatchObject({ status: 'cancelled', error: undefined })
  })

  it('reflects a pending approval pause', () => {
    const live = reduceAll(
      [
        ev({ type: 'ExecutionStarted', payload: { workflow: 'wf', version: '1.0.0' } }),
        ev({ type: 'WorkerStarted', nodeId: 'a' }),
        ev({ type: 'ApprovalRequested', nodeId: 'a', payload: { checkpointId: 'cp1' } }),
        ev({ type: 'ExecutionFinished', payload: { state: 'paused' } }),
      ],
      ['a'],
    )
    expect(live.state).toBe('paused')
    expect(live.nodes.a.status).toBe('paused')
  })

  it('shows a resumed run as running until its next ExecutionFinished', () => {
    const failed = [
      ev({ type: 'ExecutionStarted', payload: { workflow: 'wf', version: '1.0.0' } }),
      ev({ type: 'WorkerStarted', nodeId: 'a' }),
      ev({ type: 'Failure', nodeId: 'a', payload: { error: 'boom' } }),
      ev({ type: 'ExecutionFinished', payload: { state: 'failed' } }),
    ]
    const resumed = reduceAll([...failed, ev({ type: 'WorkerStarted', nodeId: 'a' })], ['a'])
    expect(resumed.state).toBe('running')
    expect(resumed.endedAt).toBeUndefined()
    const done = reduceAll(
      [
        ...failed,
        ev({ type: 'WorkerStarted', nodeId: 'a' }),
        ev({ type: 'WorkerFinished', nodeId: 'a', payload: {} }),
        ev({ type: 'ExecutionFinished', payload: { state: 'succeeded' } }),
      ],
      ['a'],
    )
    expect(done.state).toBe('succeeded')
    // A node starting after Cancelled, within the same segment, does not revive it.
    const cancelling = reduceAll(
      [
        ev({ type: 'ExecutionStarted', payload: { workflow: 'wf', version: '1.0.0' } }),
        ev({ type: 'Cancelled' }),
        ev({ type: 'WorkerStarted', nodeId: 'a' }),
      ],
      ['a'],
    )
    expect(cancelling.state).toBe('cancelled')
  })

  it('resumes on a change request and pauses again at the revised proposal', () => {
    const paused = [
      ev({ type: 'ExecutionStarted', payload: { workflow: 'wf', version: '1.0.0' } }),
      ev({ type: 'ApprovalRequested', nodeId: 'write', payload: { checkpointId: 'cp1' } }),
      ev({ type: 'ExecutionFinished', payload: { state: 'paused' } }),
      ev({ type: 'ApprovalChangesRequested', nodeId: 'write', payload: { checkpointId: 'cp1', revise: 'fixer' } }),
    ]
    const revising = reduceAll(paused, ['fixer', 'write'])
    expect(revising.state).toBe('running')
    expect(revising.nodes.write.status).toBe('pending')
    const again = reduceAll(
      [
        ...paused,
        ev({ type: 'ApprovalRequested', nodeId: 'write', payload: { checkpointId: 'cp2' } }),
        ev({ type: 'ExecutionFinished', payload: { state: 'paused' } }),
      ],
      ['fixer', 'write'],
    )
    expect(again.state).toBe('paused')
    expect(again.nodes.write.status).toBe('paused')
  })

  it('adds up a step that runs again and drops how its last turn ended', () => {
    const at = (second: number) => new Date(second * 1000).toISOString()
    const live = reduceAll(
      [
        ev({ type: 'ExecutionStarted', timestamp: at(0) }),
        ev({ type: 'WorkerStarted', nodeId: 'a', timestamp: at(0) }),
        ev({ type: 'CacheHit', nodeId: 'a', timestamp: at(0) }),
        ev({ type: 'WorkerFinished', nodeId: 'a', timestamp: at(1), payload: { costUsd: 0.01, tokens: 5 } }),
        ev({ type: 'WorkerStarted', nodeId: 'gate', timestamp: at(1) }),
        ev({ type: 'ApprovalRequested', nodeId: 'gate', timestamp: at(2) }),
        ev({ type: 'ExecutionFinished', timestamp: at(2), payload: { state: 'paused' } }),
        ev({ type: 'ApprovalChangesRequested', nodeId: 'gate', timestamp: at(6) }),
        ev({ type: 'WorkerStarted', nodeId: 'a', timestamp: at(6) }),
        ev({ type: 'CacheMiss', nodeId: 'a', timestamp: at(6) }),
        ev({ type: 'Failure', nodeId: 'a', timestamp: at(7), payload: { error: 'boom', costUsd: 0.02, tokens: 10 } }),
        ev({ type: 'ExecutionFinished', timestamp: at(7), payload: { state: 'failed' } }),
        ev({ type: 'WorkerStarted', nodeId: 'a', timestamp: at(10) }),
        ev({ type: 'WorkerFinished', nodeId: 'a', timestamp: at(12), payload: { costUsd: 0.04, tokens: 20 } }),
      ],
      ['a', 'gate'],
    )
    expect(live.nodes.a).toMatchObject({ status: 'succeeded', cached: false, error: undefined, tokens: 35 })
    expect(live.nodes.a.costUsd).toBeCloseTo(live.totalCostUsd)
    expect(live.nodes.a.turns).toEqual([
      { from: 0, to: 1000 },
      { from: 6000, to: 7000 },
      { from: 10_000, to: 12_000 },
    ])
    expect(tookMs(live.nodes.a)).toBe(4000)
    // The wait for a person is part of the gated step, until it is sent back.
    expect(live.nodes.gate.turns).toEqual([{ from: 1000, to: 6000 }])
  })

  it('tells a change a person rejected from an error', () => {
    const live = reduceAll(
      [
        ev({ type: 'ApprovalRequested', nodeId: 'push', payload: { checkpointId: 'c1' } }),
        ev({ type: 'ApprovalRejected', nodeId: 'push', payload: { checkpointId: 'c1', reason: 'too risky' } }),
        ev({ type: 'WorkerStarted', nodeId: 'push' }),
        ev({ type: 'Failure', nodeId: 'push', payload: { error: 'engine: approval rejected: node "push" checkpoint c1 was rejected' } }),
        ev({ type: 'ExecutionFinished', payload: { state: 'failed' } }),
      ],
      ['push'],
    )
    expect(live.nodes.push).toMatchObject({
      status: 'failed',
      rejected: true,
      error: 'You rejected this change: too risky',
    })
  })

  it('leaves nodes untouched by ToolCalled/ToolResult/ContractValidated (recorded, no state change)', () => {
    const live = reduceAll(
      [
        ev({ type: 'ExecutionStarted', payload: { workflow: 'wf', version: '1.0.0' } }),
        ev({ type: 'WorkerStarted', nodeId: 'a' }),
        ev({ type: 'ToolCalled', nodeId: 'a', payload: { tool: 'terminal' } }),
        ev({ type: 'ToolResult', nodeId: 'a', payload: { tool: 'terminal' } }),
        ev({ type: 'ContractValidated', nodeId: 'a' }),
      ],
      ['a'],
    )
    expect(live.nodes.a.status).toBe('running')
    expect(live.events).toHaveLength(5)
  })

  it('is order-independent per node id: a node not yet started stays pending', () => {
    const live = reduceAll(
      [ev({ type: 'ExecutionStarted', payload: { workflow: 'wf', version: '1.0.0' } }), ev({ type: 'WorkerStarted', nodeId: 'a' })],
      ['a', 'b'],
    )
    expect(live.nodes.a.status).toBe('running')
    expect(live.nodes.b.status).toBe('pending')
  })
})

describe('emptyLive', () => {
  it('seeds every node id as pending and starts idle', () => {
    const live = emptyLive(['a', 'b'])
    expect(live.state).toBe('idle')
    expect(live.nodes.a.status).toBe('pending')
    expect(live.nodes.b.status).toBe('pending')
  })
})

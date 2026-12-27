import { expect, it } from 'vitest'
import { emptyLive, reduceAll, type LiveState, type WFEvent } from './live'
import type { Node } from './model'
import { headline, runSteps } from './runSteps'

it('orders steps by when they started and splits out the wait for approval', () => {
  const at = (s: number) => new Date(s * 1000).toISOString()
  const base = emptyLive(['late', 'first', 'never'])
  const live: LiveState = {
    ...base,
    state: 'succeeded',
    startedAt: 0,
    endedAt: 10_000,
    nodes: {
      ...base.nodes,
      first: { ...base.nodes.first, status: 'succeeded', turns: [{ from: 0, to: 2_000 }] },
      late: { ...base.nodes.late, status: 'succeeded', turns: [{ from: 2_000, to: 10_000 }] },
    },
    events: [
      { type: 'ApprovalRequested', nodeId: 'late', timestamp: at(3) },
      { type: 'ApprovalGranted', nodeId: 'late', timestamp: at(8) },
    ] as WFEvent[],
  }
  const { ms, steps } = runSteps(
    live,
    [{ id: 'never', worker: 'w@1' }, { id: 'late', tool: { toolName: 't' } }, { id: 'first', worker: 'w@1' }] as Node[],
    99_000,
  )
  expect(ms).toBe(10_000)
  expect(steps.map(({ id, kind }) => [id, kind])).toEqual([
    ['first', 'ai'],
    ['late', 'tool'],
    ['never', 'ai'],
  ])
  expect(steps[1]).toMatchObject({
    ms: 8_000,
    turns: [{ left: 0.2, width: 0.8 }],
    waits: [{ left: 0.3, width: 0.5 }],
  })
  expect(steps[2].ms).toBeUndefined()
})

it('grows an unfinished step until now, or until the run stopped', () => {
  const event = (type: string, second: number, extra: object = {}) =>
    ({ type, timestamp: new Date(1e12 + second * 1000).toISOString(), executionId: 'e', prevHash: '', ...extra }) as WFEvent
  const started = [
    event('ExecutionStarted', 0, { payload: { workflow: 'wf', version: '1' } }),
    event('WorkerStarted', 1, { nodeId: 'a' }),
  ]
  const nodes = [{ id: 'a', worker: 'w@1' }] as Node[]
  const later = 1e12 + 4_000
  expect(runSteps(reduceAll(started, ['a']), nodes, later).steps[0]).toMatchObject({ turns: [{ left: 0.25, width: 0.75 }] })
  const paused = reduceAll([...started, event('ExecutionFinished', 2, { payload: { state: 'paused' } })], ['a'])
  expect(runSteps(paused, nodes, later).steps[0]).toMatchObject({ turns: [{ left: 0.5, width: 0.5 }] })
})

it('gives a step a bar for each time it ran', () => {
  const event = (type: string, second: number, nodeId?: string, payload?: object) =>
    ({ type, timestamp: new Date(1e12 + second * 1000).toISOString(), executionId: 'e', prevHash: '', nodeId, payload }) as WFEvent
  const live = reduceAll(
    [
      event('ExecutionStarted', 0),
      event('WorkerStarted', 0, 'fixer'),
      event('WorkerFinished', 1, 'fixer'),
      event('WorkerStarted', 1, 'write'),
      event('ApprovalRequested', 1, 'write'),
      event('ExecutionFinished', 1, undefined, { state: 'paused' }),
      event('ApprovalChangesRequested', 6, 'write'),
      event('WorkerStarted', 6, 'fixer'),
    ],
    ['fixer', 'write'],
  )
  const nodes = [{ id: 'fixer', worker: 'w@1' }, { id: 'write', tool: { toolName: 't' } }] as Node[]
  const [fixer, write] = runSteps(live, nodes, 1e12 + 10_000).steps
  // The new turn grows. The time a person took to answer is not the fixer's.
  expect(fixer).toMatchObject({ status: 'running', ms: 5_000, turns: [{ left: 0, width: 0.1 }, { left: 0.6, width: 0.4 }] })
  expect(write).toMatchObject({ status: 'pending', ms: 5_000, turns: [{ left: 0.1, width: 0.5 }], waits: [{ left: 0.1, width: 0.5 }] })
})

it('names the limit before the step that had no other attempt because of it', () => {
  const base = emptyLive(['a'])
  const failed: LiveState = { ...base, state: 'failed', nodes: { a: { ...base.nodes.a, status: 'failed' } } }
  expect(headline(failed, 0)).toBe('Failed at A')
  const events = [{ type: 'Failure', nodeId: 'a' }, { type: 'BudgetExceeded', payload: { dimension: 'cost' } }] as WFEvent[]
  expect(headline({ ...failed, events }, 0)).toBe('Stopped at its limit')
})

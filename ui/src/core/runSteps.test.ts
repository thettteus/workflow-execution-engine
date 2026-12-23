import { expect, it } from 'vitest'
import { emptyLive, reduceAll, type LiveState, type WFEvent } from './live'
import type { Node } from './model'
import { runSteps } from './runSteps'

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
      first: { ...base.nodes.first, status: 'succeeded', startedAt: 0, endedAt: 2_000 },
      late: { ...base.nodes.late, status: 'succeeded', startedAt: 2_000, endedAt: 10_000 },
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
  expect(steps[1]).toMatchObject({ ms: 8_000, left: 0.2, width: 0.8, waits: [{ left: 0.3, width: 0.5 }] })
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
  expect(runSteps(reduceAll(started, ['a']), nodes, later).steps[0]).toMatchObject({ left: 0.25, width: 0.75 })
  const paused = reduceAll([...started, event('ExecutionFinished', 2, { payload: { state: 'paused' } })], ['a'])
  expect(runSteps(paused, nodes, later).steps[0]).toMatchObject({ left: 0.5, width: 0.5 })
})

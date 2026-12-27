import { describe, expect, it } from 'vitest'

import { budgetLeft } from './approvals'
import { limitMessage, limitStop, raise, raisedLimits } from './budget'
import { emptyLive, type LiveState, type WFEvent } from './live'

const stopped = (payload: Record<string, unknown>, after: string[] = [], totals: Partial<LiveState> = {}) =>
  ({
    ...emptyLive([]),
    state: 'failed',
    events: [{ type: 'BudgetExceeded', payload }, ...after.map((type) => ({ type }))] as WFEvent[],
    ...totals,
  }) as LiveState

describe('the limit a run stopped at (REQ-BUDGET-06)', () => {
  const tokens = { dimension: 'tokens', spentTokens: 30854, maxTokens: 30000 }

  it('names it, by how much, and offers one that is enough to go on', () => {
    const limit = limitStop(stopped(tokens))!
    expect(limitMessage(limit)).toBe(
      'This run used 30,854 tokens, and its limit is 30,000 tokens. The steps that finished are kept.',
    )
    expect(raise(limit, limit.next)).toEqual({ maxTokens: 60000 })
    // A person can type half a token, and the server takes none.
    expect(raise(limit, 40000.5)).toEqual({ maxTokens: 40001 })
    expect(limitStop(stopped({ dimension: 'duration', elapsedMs: 95000, maxDurationMs: 90000 }))).toMatchObject({
      spent: 95000,
      next: 180000,
    })
    const cost = limitStop(stopped({ dimension: 'cost', spentCostUsd: 0.0123, maxCostUsd: 0.01 }))!
    expect(cost.next).toBe(0.02)
    expect(raise(cost, 0.025)).toEqual({ maxCostUsd: 0.025 })
  })

  it('counts what the steps already running spent after the limit', () => {
    expect(limitStop(stopped(tokens, ['WorkerFinished'], { totalTokens: 90000 }))).toMatchObject({
      spent: 90000,
      next: 140000,
    })
  })

  it('leaves room up to the raised limit for the next steps', () => {
    const live = { ...stopped(tokens), events: [{ type: 'BudgetRaised', payload: { maxTokens: 60000 } }] as unknown as WFEvent[] }
    expect(budgetLeft({ maxCostUsd: 1, maxTokens: 30000, ...raisedLimits(live) }, 0.25, 30854)).toBe(
      '$0.7500 left / 29146 tok left',
    )
  })

  it('is over when the run went on, and a run that finished has none', () => {
    expect(limitStop(stopped(tokens, ['BudgetRaised']))).toBeUndefined()
    const wentOn = ['ExecutionFinished', 'WorkerStarted', 'Failure', 'ExecutionFinished']
    expect(limitStop(stopped(tokens, wentOn))).toBeUndefined()
    // Steps side by side: one can start in the log after another passed the limit.
    expect(limitStop(stopped(tokens, ['WorkerStarted', 'WorkerFinished', 'ExecutionFinished']))).toBeDefined()
    expect(limitStop(stopped(tokens, [], { state: 'succeeded' }))).toBeUndefined()
  })
})

import { expect, it } from 'vitest'

import { conditionLabel } from './labels'

it.each([
  [{ path: 'approved', op: 'truthy' }, 'if approved'],
  [{ path: 'approved', op: 'eq', value: true }, 'if approved'],
  [{ path: 'approved', op: 'eq', value: false }, 'if not approved'],
  [{ path: 'type', op: 'ne', value: 'bug' }, 'if type is not bug'],
  [{ path: 'score', op: 'gte', value: 5 }, 'if score ≥ 5'],
  [{ path: 'error', op: 'exists' }, 'if error exists'],
  [{ path: '', op: 'eq', value: null }, 'if the output is null'],
] as const)('says when a connection is followed: %j', (condition, label) => {
  expect(conditionLabel(condition)).toBe(label)
})

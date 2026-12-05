import { describe, expect, it } from 'vitest'

import { decisionHistory, pendingApproval } from './approvals'
import type { WFEvent, WFEventType } from './live'

function ev(type: WFEventType, payload: Record<string, unknown>, at = '2026-12-05T10:00:00Z'): WFEvent {
  return { type, timestamp: at, executionId: 'e1', nodeId: 'apply-fix', prevHash: '', payload }
}

const write = (id: string, content: string, diff = '') =>
  ev('ApprovalRequested', {
    checkpointId: id,
    mutation: { operation: 'filesystem.write', summary: 'write to main.go', paths: ['main.go'], ...(diff ? { diff } : {}) },
    input: { op: 'write', path: 'main.go', content },
  })

describe('approvals', () => {
  it('waits on the newest unresolved checkpoint and prefers the recorded diff', () => {
    const diff = '--- a/main.go\n+++ b/main.go\n@@ -1,1 +1,1 @@\n-a\n+b\n'
    expect(pendingApproval([write('cp1', 'v1', diff)])).toMatchObject({ id: 'cp1', diff, operation: 'filesystem.write' })
    const events = [write('cp1', 'v1'), ev('ApprovalChangesRequested', { checkpointId: 'cp1', revise: 'fixer', round: 1, feedback: 'smaller' })]
    expect(pendingApproval(events)).toBeNull()
    const next = pendingApproval([...events, write('cp2', 'line 1\nline 2\n')])
    expect(next?.id).toBe('cp2')
    expect(next?.diff).toBe('--- /dev/null\n+++ b/main.go\n@@ -0,0 +1,2 @@\n+line 1\n+line 2\n')
  })

  it('asks again when an unchanged proposal is requested again', () => {
    const events = [write('cp1', 'v1'), ev('ApprovalChangesRequested', { checkpointId: 'cp1', revise: 'fixer', round: 1, feedback: 'x' }), write('cp1', 'v1')]
    expect(pendingApproval(events)?.id).toBe('cp1')
  })

  it('lists every request and decision in order with round and notes', () => {
    const history = decisionHistory([
      write('cp1', 'v1'),
      ev('ApprovalChangesRequested', { checkpointId: 'cp1', revise: 'fixer', round: 1, feedback: 'Keep the API.' }),
      write('cp2', 'v2'),
      ev('ApprovalGranted', { checkpointId: 'cp2' }),
      write('cp3', 'v3'),
      ev('ApprovalRejected', { checkpointId: 'cp3', reason: 'Wrong file.' }),
    ])
    expect(history.map((h) => h.kind)).toEqual(['requested', 'changes-requested', 'requested', 'granted', 'requested', 'rejected'])
    expect(history[1]).toMatchObject({ round: 1, revise: 'fixer', note: 'Keep the API.', operation: 'write to main.go' })
    expect(history[5].note).toBe('Wrong file.')
  })
})

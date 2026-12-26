import { describe, expect, it } from 'vitest'

import { decisionHistory, editableChange, pendingApproval, standingScope } from './approvals'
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

  it('says when an approval of an earlier run answered, and what was done', () => {
    const granted = ev('ApprovalGranted', { ...write('cp1', 'v1').payload, standing: { executionId: 'e0' } })
    expect(pendingApproval([granted])).toBeNull()
    expect(decisionHistory([granted])).toMatchObject([{ kind: 'granted', standing: true, operation: 'write to main.go' }])
  })

  it('names what an approval would cover in later runs', () => {
    expect(standingScope({ summary: 'write 5 bytes to a.txt', paths: ['a.txt'], text: 'content' })).toBe('write to a.txt')
    expect(standingScope({ summary: 'run "npm" in the workspace', command: ['npm', 'test'] })).toBe('run npm test')
    // The review shows the whole command beside it, and its buttons must stay in reach.
    const script = `BEGIN {\n  rows = 1\n}${'x'.repeat(5000)}`
    expect(standingScope({ command: ['awk', script] })).toMatch(/^run awk BEGIN { rows = 1 }x{30,50}…$/)
    expect(standingScope({ summary: 'POST https://x.test/hook', method: 'POST', url: 'https://x.test/hook' })).toBe('send the same data to https://x.test/hook')
    expect(standingScope({ summary: 'stage paths', paths: ['src/a.ts', 'src/b.ts'] })).toBe('stage paths src/a.ts, src/b.ts')
  })

  it('gives a person both texts to edit, and sends back the line ends it had', () => {
    const change = (content: string, diff: string) => {
      const event = write('cp1', content, diff)
      Object.assign(event.payload!.mutation as object, { text: 'content' })
      return editableChange(pendingApproval([event])!)
    }
    const diff = '--- a/main.go\n+++ b/main.go\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n'
    const plain = change('a\nB\nc\n', diff)!
    expect(plain).toMatchObject({ name: 'main.go', before: 'a\nb\nc', after: 'a\nB\nc' })
    expect(plain.whole('a\nX\nc')).toBe('a\nX\nc\n')
    expect(change('a\r\nB\r\nc', diff.replaceAll('\n', '\r\n'))!.whole('a\nX')).toBe('a\r\nX')
    expect(change('new\n', '--- /dev/null\n+++ b/main.go\n@@ -0,0 +1,1 @@\n+new\n')).toMatchObject({ before: '', after: 'new' })
    // Sending these back would change every line end in the file.
    expect(change('a\r\nB\nc', diff)).toBeUndefined()
    // The write takes its text from somewhere else.
    expect(editableChange(pendingApproval([write('cp1', 'v1')])!)).toBeUndefined()
  })
})

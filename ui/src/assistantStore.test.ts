import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  ask,
  assistantActivity,
  assistantOnStep,
  conversationOf,
  discard,
  edit,
  editDraft,
  enqueue,
  pendingTurn,
  save,
  saidBefore,
  sendNow,
  show,
  startNew,
  stop,
  undo,
  useAssistant,
  workingTurn,
  type Ask,
  type Turn,
} from './assistantStore'
import { connectNotice } from './assistantNotice'
import * as liveClient from './liveClient'

const server = 'http://s'
const model = { provider: 'openai', model: 'gpt-4.1' }
const provenance = { provider: 'openai', model: 'gpt-4.1', attempts: 1, inputTokens: 1, outputTokens: 1, costUsd: 0, descriptionHash: 'd' }
const draftOf = (reply: string, more: Partial<liveClient.AuthorDraft> = {}): liveClient.AuthorDraft => ({
  reply,
  draft: { workflow: { id: 'w', version: '1', nodes: [{ id: 'fix', worker: 'fixer@1.0.0' }], edges: [], budget: {} } as never, workers: [] },
  changes: [{ op: 'changed', target: 'worker fixer@1.0.0', detail: 'instructions' }],
  provenance: { ...provenance },
  baseHash: 'h1',
  ...more,
})
const request = (text: string, more: Partial<Ask> = {}): Ask => ({ text, target: 'W', model, ...more })
const on = (libraryId?: string) => conversationOf(useAssistant.getState(), server, libraryId)

/** A model that answers when told to, as the server reports it. */
function model_() {
  const calls: { body: liveClient.AuthorRequest; say: (p: liveClient.AuthorProgress) => void; end: (d: liveClient.AuthorDraft) => void; fail: (e: Error) => void }[] = []
  vi.spyOn(liveClient, 'draftWorkflow').mockImplementation(
    (_server, body, signal, onProgress) =>
      new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('aborted')))
        calls.push({ body, say: (p) => onProgress?.(p), end: resolve, fail: reject })
      }),
  )
  return calls
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  useAssistant.setState({ conversations: [], current: {}, landed: undefined })
  localStorage.clear()
})

describe('assistant conversations', () => {
  it('works for two workflows at once, and neither touches the other', async () => {
    const calls = model_()
    edit(server, 'b', () => ({ text: 'half a mess' }))
    const a = ask(server, 'a', request('Fix A.'))
    const b = ask(server, 'b', request('Fix B.'))
    await vi.waitFor(() => expect(calls).toHaveLength(2))
    expect(assistantActivity(useAssistant.getState(), server, 'a')).toBe('writing')

    calls[0].end(draftOf('A is done.'))
    await a
    expect(on('a')?.turns[0]).toMatchObject({ state: 'done', result: { reply: 'A is done.' } })
    expect(assistantActivity(useAssistant.getState(), server, 'a')).toBe('draft')
    expect(workingTurn(on('b'))).toBeDefined()
    expect(on('b')?.text).toBe('half a mess')
    calls[1].fail(new Error('no key'))
    await b
    expect(on('b')?.turns[0]).toMatchObject({ state: 'failed', error: 'no key' })
    expect(on('b')?.text).toBe('half a mess')
  })

  it('keeps one draft waiting, and tells the model what was said', async () => {
    const calls = model_()
    const first = ask(server, 'a', request('Shorter.', { step: 'fix' }))
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    calls[0].end(draftOf('It is shorter.'))
    await first
    const second = ask(server, 'a', request('And stricter.'))
    await vi.waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1].body).toMatchObject({ draft: draftOf('').draft, baseHash: 'h1' })
    expect(calls[1].body.context?.[0].content).toBe(
      'Person (about the step fix): Shorter.\nAssistant: It is shorter.\nChanged: changed worker fixer@1.0.0: instructions',
    )
    calls[1].end(draftOf('It is stricter.'))
    await second
    expect(on('a')?.turns.map((t) => t.outcome)).toEqual(['replaced', undefined])

    // A question changes nothing, so the draft still waits.
    const third = ask(server, 'a', request('Why?'))
    await vi.waitFor(() => expect(calls).toHaveLength(3))
    calls[2].end(draftOf('Because.', { unchanged: true }))
    await third
    expect(pendingTurn(on('a'))?.text).toBe('And stricter.')
    discard(on('a')!)
    expect(pendingTurn(on('a'))).toBeUndefined()
  })

  it('sends a step the person is editing once, not over what AI made of it', async () => {
    const calls = model_()
    const worker = { id: 'fixer', version: '1.0.0', objective: 'mine' } as never
    const edits = [{ step: 'fix', worker }]
    const first = ask(server, 'a', request('Better.', { edits }))
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].body.edits).toEqual(edits)
    calls[0].end(draftOf('Done.'))
    await first
    void ask(server, 'a', request('More.', { edits }))
    await vi.waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1].body.edits).toBeUndefined()
    expect(on('a')?.turns[1].carries).toEqual([worker])
  })

  it('has the steps run on the model that drafts them when it is on this computer', async () => {
    const calls = model_()
    const local = { provider: 'local-ollama', model: 'qwen3:4b' }
    void ask(server, 'a', request('Classify.', { model: local }))
    void ask(server, 'b', request('Classify.'))
    await vi.waitFor(() => expect(calls).toHaveLength(2))
    expect(calls.map(({ body }) => body.executionModel)).toEqual([local, undefined])
  })

  it('follows what the model does, attempt by attempt', async () => {
    const calls = model_()
    const done = ask(server, 'a', request('Fix.'))
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    const { say, end } = calls[0]
    say({ kind: 'sent', attempt: 1, attempts: 3, messages: [{ role: 'user', content: '12345' }] })
    say({ kind: 'thinking', attempt: 1, attempts: 3, text: 'Hm' })
    say({ kind: 'text', attempt: 1, attempts: 3, text: '{"reply":"Sho' })
    say({ kind: 'text', attempt: 1, attempts: 3, text: 'rter","workers":[{"id":"fixer","objective":"x' })
    vi.advanceTimersByTime(100)
    expect(on('a')?.turns[0].partial).toEqual({ reply: 'Shorter', part: 'workers', id: 'fixer', field: 'objective' })
    expect(assistantOnStep(useAssistant.getState(), server, 'a', { id: 'fix', worker: 'fixer@1.0.0' })).toBe('writing')
    expect(assistantOnStep(useAssistant.getState(), server, 'a', { id: 'apply' })).toBeUndefined()

    say({ kind: 'answered', attempt: 1, attempts: 3, inputTokens: 100, outputTokens: 10, costUsd: 0.01 })
    say({ kind: 'checked', attempt: 1, attempts: 3, problems: ['no step uses it'] })
    say({ kind: 'sent', attempt: 2, attempts: 3, messages: [{ role: 'user', content: '1234567' }] })
    say({ kind: 'answered', attempt: 2, attempts: 3, inputTokens: 250, outputTokens: 30, costUsd: 0.03 })
    say({ kind: 'checked', attempt: 2, attempts: 3 })
    end(draftOf('Shorter.'))
    await done
    const { attempts, partial } = on('a')!.turns[0]
    expect(partial).toBeUndefined()
    expect(attempts[0]).toMatchObject({ sent: 5, thought: 2, thinking: 'Hm', tokens: 110, problems: ['no step uses it'] })
    expect(attempts[1]).toMatchObject({ sent: 7, tokens: 170, problems: [] })
    expect(attempts[1].costUsd).toBeCloseTo(0.02)
  })

  it('starts over at any time, and the old conversation keeps its draft', async () => {
    const calls = model_()
    const done = ask(server, 'a', request('Fix.'))
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    calls[0].end(draftOf('Done.'))
    await done
    const old = on('a')!
    startNew(server, 'a')
    expect(on('a')).toBeUndefined()
    edit(server, 'a', () => ({ text: 'Another thing' }))
    startNew(server, 'a')
    expect(useAssistant.getState().conversations).toEqual([old])
    show(old)
    expect(pendingTurn(on('a'))?.text).toBe('Fix.')
  })

  it('stops, and trying again takes the place of what stopped', async () => {
    const calls = model_()
    const done = ask(server, 'a', request('Fix.'))
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    stop(on('a')!.turns[0])
    await done
    const [turn] = on('a')!.turns
    expect(turn.state).toBe('stopped')
    void ask(server, 'a', request(turn.text, { again: turn }))
    expect(on('a')?.turns.map((t) => t.state)).toEqual(['working'])
  })

  it('does not offer a removed step for a test', async () => {
    const calls = model_()
    const done = ask(server, 'a', request('Drop the last step.'))
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    calls[0].end(draftOf('Done.', { changes: [{ op: 'removed', target: 'node save' }, { op: 'changed', target: 'worker fixer@1.0.0' }] }))
    await done
    vi.spyOn(liveClient, 'acceptDraft').mockResolvedValue({ id: 'a', hash: 'h2' } as never)
    await save(on('a')!)
    expect(on('a')?.turns[0].changed).toEqual(['fix'])
  })

  it('saves a new workflow and moves its conversation there', async () => {
    const calls = model_()
    const done = ask(server, undefined, request('Classify issues.'))
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    calls[0].end(draftOf('Here it is.'))
    await done
    editDraft(on()!, { ...draftOf('').draft!, workers: [{ id: 'mine' } as never] })
    const accept = vi.spyOn(liveClient, 'acceptDraft').mockRejectedValueOnce(new Error('disk full')).mockResolvedValue({ id: 'issues' } as never)
    expect(await save(on()!)).toBeUndefined()
    expect(on()?.turns[0]).toMatchObject({ error: 'disk full', outcome: undefined })
    expect(await save(on()!)).toBe('issues')
    expect(accept.mock.calls[1][1]).toMatchObject({ draft: { workers: [{ id: 'mine' }] }, provenance: { edited: true } })
    expect(on()).toBeUndefined()
    expect(on('issues')?.turns[0].outcome).toBe('saved')
    // The canvas points at what changed, for a moment.
    const step = { id: 'fix', worker: 'fixer@1.0.0' }
    expect(assistantOnStep(useAssistant.getState(), server, 'issues', step)).toBe('landed')
    vi.advanceTimersByTime(3000)
    expect(assistantOnStep(useAssistant.getState(), server, 'issues', step)).toBeUndefined()
  })

  it('keeps the first requests of a long conversation (REQ-AUTHOR-11)', () => {
    const turn = (text: string, more: Partial<Turn> = {}) =>
      ({ id: text, text, target: 'W', with: [], model: 'm', startedAt: 0, state: 'done', attempts: [], result: draftOf(`Reply to ${text}`), ...more }) as Turn
    const many = Array.from({ length: 40 }, (_, i) => turn(`Request ${i}.`))
    const said = saidBefore([turn('Always answer in French.', { outcome: 'saved' }), turn('Use Slack.', { outcome: 'discarded' }), ...many])
    expect(said).toContain('Person: Always answer in French.\nThe person saved this draft.')
    expect(said).toContain('Person: Use Slack.\nThe person discarded this draft.')
    for (const { text } of many) expect(said).toContain(text)
    // Only the last ones come with what the assistant said and changed.
    expect(said).not.toContain('Reply to Request 29.')
    expect(said).toContain('Reply to Request 30.')

    const long = Array.from({ length: 60 }, (_, i) => turn(`${i}: ${'x'.repeat(5000)}`, { result: undefined }))
    expect(saidBefore(long).length).toBeLessThan(65_000)
    expect(saidBefore(long)).toContain('Person: 0: xxx')
  })

  it('keeps the message being written in the browser, and nothing that was said', async () => {
    const calls = model_()
    const done = ask(server, 'a', request('Fix the private thing.'))
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    calls[0].end(draftOf('Done.'))
    await done
    edit(server, 'c', () => ({ text: 'Not sent yet' }))
    window.dispatchEvent(new Event('pagehide'))
    expect(localStorage.getItem('wee.assistant-writing')).not.toContain('private thing')

    vi.resetModules()
    const again = await import('./assistantStore')
    const back = (id: string) => again.conversationOf(again.useAssistant.getState(), server, id)
    expect(back('a')?.turns).toEqual([])
    expect(back('c')?.text).toBe('Not sent yet')
  })

  it('sends what waits only after an answer, or in place of the one at work (REQ-AUTHOR-18)', async () => {
    const calls = model_()
    const first = ask(server, 'a', request('Add tests.'))
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    enqueue(on('a')!, request('Two.', { step: 'fix' }))
    enqueue(on('a')!, request('Three.'))
    // Elsewhere on screen, it goes to its own conversation.
    startNew(server, 'a')
    const c = () => useAssistant.getState().conversations[0]

    sendNow(c())
    await first
    await vi.waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1].body).toMatchObject({ description: 'Two.', step: 'fix' })
    expect(calls[1].body.context?.[0].content).toContain('Do both')
    expect(on('a')).toBeUndefined()

    // It failed, or asked something: the person decides.
    calls[1].fail(new Error('no key'))
    await vi.waitFor(() => expect(c().turns[1].state).toBe('failed'))
    expect(calls).toHaveLength(2)
    sendNow(c())
    await vi.waitFor(() => expect(calls).toHaveLength(3))
    enqueue(c(), request('Four.'))
    calls[2].end(draftOf('', { draft: undefined, ask: { question: 'Which?', options: ['a', 'b'] } }))
    await vi.waitFor(() => expect(c().turns[2].state).toBe('done'))
    expect(calls).toHaveLength(3)
    // Closing the page keeps the words, as a message.
    edit(server, 'b', () => ({}))
    window.dispatchEvent(new Event('pagehide'))
    expect(JSON.parse(localStorage.getItem('wee.assistant-writing')!).conversations[0].text).toBe('Four.')
  })

  it('says why a version was made, and which one to go back to', async () => {
    const calls = model_()
    const accept = vi.spyOn(liveClient, 'acceptDraft').mockResolvedValue({ id: 'a', hash: 'h2', versions: [{ hash: 'h1' }, { hash: 'h2' }] } as never)
    for (const text of ['Shorter.', 'And stricter.']) {
      const one = ask(server, 'a', request(text))
      await vi.waitFor(() => expect(calls.at(-1)?.body.description).toBe(text))
      calls.at(-1)!.end(draftOf('Done.'))
      await one
    }
    await save(on('a')!)
    expect(accept.mock.calls[0][3]).toBe('Shorter.\n\nAnd stricter.')
    expect(on('a')?.turns[1].version).toEqual({ hash: 'h2', before: 'h1' })

    vi.spyOn(liveClient, 'restoreLibraryVersion').mockResolvedValue({} as never)
    await undo(on('a')!, on('a')!.turns[1])
    expect(saidBefore(on('a')!.turns)).toContain('went back to the version before it')
  })

  it('says in the tab that it ended, only while the person looks elsewhere', async () => {
    const stopNotice = connectNotice()
    const calls = model_()
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    const one = ask(server, 'a', request('Fix.'))
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    calls[0].end(draftOf('Done.'))
    await one
    expect(document.title).toBe('AI draft ready · WEE')
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(document.title).toBe('WEE')
    stopNotice()
  })
})

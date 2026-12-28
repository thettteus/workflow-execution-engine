import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Conversation, Turn } from './assistantStore'

const server = 'http://s'
const turn = (id: string, more: Partial<Turn> = {}): Turn => ({
  id,
  text: `Request ${id}`,
  target: 'W',
  with: [],
  model: 'm',
  startedAt: Number(id.replace(/\D/g, '')) || 1,
  state: 'done',
  attempts: [],
  ...more,
})
const talk = (id: string, turns: Turn[], more: Partial<Conversation> = {}): Conversation => ({
  id,
  server,
  libraryId: 'triage',
  text: '',
  without: [],
  turns,
  at: 1,
  ...more,
})

/** The files of a project, as the server keeps them. */
function files() {
  const kept = new Map<string, { rev: string; text: string }>()
  let made = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, { method, body }: RequestInit) => {
      const path = url.slice(server.length)
      const id = path.split('/')[4]
      if (path === '/api/workflows') return Response.json([{ id: 'triage' }])
      if (method === 'DELETE') {
        kept.delete(id)
        return new Response(null, { status: 204 })
      }
      if (method === 'PUT') {
        const { rev, value } = JSON.parse(String(body))
        const old = kept.get(id)
        if (old && old.rev !== rev) return new Response('it changed in another window', { status: 409 })
        kept.set(id, { rev: `r${++made}`, text: JSON.stringify(value) })
        return Response.json({ rev: `r${made}` })
      }
      return Response.json([...kept].map(([id, { rev, text }]) => ({ id, rev, value: JSON.parse(text) })))
    }),
  )
  return {
    ids: () => [...kept.keys()],
    turns: (id: string): Turn[] => JSON.parse(kept.get(id)!.text).turns,
    text: () => JSON.stringify([...kept.values()]),
  }
}

/** One browser window: its own memory over the same project. */
async function openWindow() {
  vi.resetModules()
  const store = await import('./assistantStore')
  const history = await import('./assistantHistory')
  const close = history.connectHistory(server)
  const settle = () => vi.advanceTimersByTimeAsync(1100)
  await settle()
  const get = (id: string) => store.useAssistant.getState().conversations.find((c) => c.id === id)
  const set = (id: string, change: Partial<Conversation>) =>
    store.useAssistant.setState((s) => ({
      conversations: s.conversations.map((c) => (c.id === id ? { ...c, ...change } : c)),
    }))
  const add = (c: Conversation) =>
    store.useAssistant.setState((s) => ({ conversations: [...s.conversations, c] }))
  return { ...history, store, close, settle, get, set, add, state: () => store.useAssistant.getState() }
}

const open: { close: () => void }[] = []
async function win() {
  const w = await openWindow()
  open.push(w)
  return w
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  for (const w of open.splice(0)) w.close()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('history in the project (REQ-AUTHOR-12)', () => {
  it('brings a conversation to another window, without the raw words', async () => {
    const project = files()
    const a = await win()
    a.add(talk('c1', [
      turn('1', { attempts: [{ sentAt: 1, sent: 9, thought: 0, wrote: 0, messages: [{ role: 'user', content: 'a private file' }] }] }),
      turn('2', { state: 'working' }),
    ], { text: 'half a mess' }))
    await a.settle()
    expect(project.text()).not.toContain('a private file')
    expect(project.text()).not.toContain('half a mess')

    const b = await win()
    expect(b.get('c1')?.turns.map((t) => [t.text, t.state])).toEqual([['Request 1', 'done'], ['Request 2', 'interrupted']])
    // Looking at it writes nothing over the window that works on it.
    await b.settle()
    expect(project.turns('c1')[1].state).toBe('working')
  })

  it('joins what two windows said in the same conversation', async () => {
    const project = files()
    const a = await win()
    a.add(talk('c1', [turn('1')]))
    await a.settle()
    const b = await win()

    a.set('c1', { turns: [...a.get('c1')!.turns, turn('2')] })
    await a.settle()
    b.set('c1', { turns: [{ ...b.get('c1')!.turns[0], outcome: 'saved' }, turn('3')] })
    await b.settle()
    await b.settle()
    expect(b.state().unsaved).toBeUndefined()
    expect(project.turns('c1').map((t) => [t.id, t.outcome])).toEqual([['1', 'saved'], ['2', undefined], ['3', undefined]])

    window.dispatchEvent(new Event('focus'))
    await a.settle()
    expect(a.get('c1')?.turns.map((t) => t.id)).toEqual(['1', '2', '3'])
    expect(a.get('c1')?.turns[0].outcome).toBe('saved')
  })

  it('takes a request back everywhere, and deletes everywhere', async () => {
    const project = files()
    const a = await win()
    a.add(talk('c1', [turn('1'), turn('2')]))
    a.add(talk('c2', [turn('1')]))
    await a.settle()
    const b = await win()
    a.set('c1', { turns: [a.get('c1')!.turns[0]] })
    await a.forget(a.get('c2')!)
    await a.settle()
    expect(project.ids()).toEqual(['c1'])
    window.dispatchEvent(new Event('focus'))
    await b.settle()
    expect(b.state().conversations.map((c) => [c.id, c.turns.length])).toEqual([['c1', 1]])
    await b.settle()
    expect(project.ids()).toEqual(['c1'])
  })

  it('moves what the browser had, and leaves what belongs to another project', async () => {
    const project = files()
    localStorage.setItem('wee.assistant-conversations', JSON.stringify({
      current: { [JSON.stringify([server, 'triage'])]: 'c1' },
      conversations: [talk('c1', [turn('1', { state: 'working' })], { text: 'half a message' }), talk('c2', [turn('1')], { libraryId: 'elsewhere' })],
    }))
    const a = await win()
    expect(a.store.conversationOf(a.state(), server, 'triage')).toMatchObject({ id: 'c1', text: 'half a message', turns: [{ state: 'interrupted' }] })
    await a.settle()
    expect(project.ids()).toEqual(['c1'])
    expect(JSON.parse(localStorage.getItem('wee.assistant-conversations')!).conversations.map((c: Conversation) => c.id)).toEqual(['c2'])
  })

  it('says when the project could not keep it, and tries again', async () => {
    const project = files()
    const a = await win()
    const works = globalThis.fetch
    vi.stubGlobal('fetch', async () => new Response('the disk is full', { status: 500 }))
    a.add(talk('c1', [turn('1')]))
    await a.settle()
    expect(a.state().unsaved).toBe('the disk is full')
    vi.stubGlobal('fetch', works)
    window.dispatchEvent(new Event('focus'))
    await a.settle()
    expect(a.state().unsaved).toBeUndefined()
    expect(project.ids()).toEqual(['c1'])
  })

  it('finds a request by any of its words, with or without accents', async () => {
    files()
    const { search } = await win()
    const all = [
      talk('c1', [turn('1', { text: 'Escreva a descrição em português' }), turn('2', { result: { reply: 'A descricao mudou.' } as never })]),
      talk('c2', [turn('1')], { name: 'Release notes' }),
    ]
    expect(search(all, 'DESCRIÇAO').map((f) => f.turn?.id)).toEqual(['2', '1'])
    expect(search(all, 'portugues escreva').map((f) => f.turn?.id)).toEqual(['1'])
    expect(search(all, 'release').map((f) => [f.conversation.id, f.turn])).toEqual([['c2', undefined]])
    expect(search(all, ' ')).toEqual([])
  })
})

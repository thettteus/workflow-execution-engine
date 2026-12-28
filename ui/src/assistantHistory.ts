// What was said to the assistant, kept in the project (REQ-AUTHOR-12, ADR 0033).
// Each conversation is a file, written against the version it was read at. When
// another window wrote it meanwhile, both are joined request by request.

import {
  BEFORE,
  blank,
  isPending,
  message,
  remove,
  useAssistant,
  workingTurn,
  type AssistantState,
  type Conversation,
  type Turn,
} from './assistantStore'
import { deleteKept, fetchKept, fetchLibrary, saveKept } from './liveClient'

/** The part of a conversation that is in the file. */
type Kept = Pick<Conversation, 'id' | 'libraryId' | 'name' | 'turns' | 'at'>

/** Not the raw words, and no draft already decided on. */
const slim = (t: Turn): Turn => ({
  ...t,
  partial: undefined,
  carries: undefined,
  // They change many times a second while it works.
  attempts:
    t.state === 'working'
      ? []
      : t.attempts.map((a) => ({
          ...a,
          messages: undefined,
          thinking: undefined,
          text: undefined,
        })),
  follows: isPending(t) ? t.follows : undefined,
  result:
    t.result && !isPending(t)
      ? { ...t.result, draft: undefined, base: undefined }
      : t.result,
})

const written = new WeakMap<Conversation, string>()

/** The file of a conversation, made once for each change. */
function fileOf(c: Conversation) {
  let text = written.get(c)
  if (!text) {
    const { id, libraryId, name, turns, at } = c
    text = JSON.stringify({ id, libraryId, name, at, turns: turns.map(slim) })
    written.set(c, text)
  }
  return text
}

/** A file as this window can use it: nobody here is working on it.
 *  shortcut: a request that another window is making looks interrupted until it
 *  ends and this window is looked at again. Follow it from the server if people
 *  work in two windows at once. */
const settled = (c: Kept): Kept => ({
  ...c,
  turns: c.turns.map((t) => ({
    ...t,
    state: t.state === 'working' ? 'interrupted' : t.state,
    outcome: t.outcome === 'saving' ? undefined : t.outcome,
  })),
})

const same = (a: Turn, b: Turn) => JSON.stringify(slim(a)) === JSON.stringify(slim(b))

/** Joins what this window has with what the project has. `base` is what both had
 *  before: what only one of them changed since is taken from that one, and what
 *  both changed stays as it is here. */
export function join(base: Kept | undefined, here: Conversation, there: Kept): Conversation {
  const turns: Turn[] = []
  for (const turn of here.turns) {
    const old = base?.turns.find((t) => t.id === turn.id)
    const other = there.turns.find((t) => t.id === turn.id)
    if (!other) {
      // Gone there, unless it is new here.
      if (!old || !same(turn, old)) turns.push(turn)
    } else if (old ? same(turn, old) && !same(other, old) : other.state !== 'interrupted')
      turns.push(other)
    else turns.push(turn)
  }
  for (const other of there.turns)
    if (
      !here.turns.some((t) => t.id === other.id) &&
      !base?.turns.some((t) => t.id === other.id)
    )
      turns.push(other)
  const joined = {
    ...here,
    libraryId: here.libraryId === base?.libraryId ? there.libraryId : here.libraryId,
    name: here.name === base?.name ? there.name : here.name,
    at: Math.max(here.at, there.at),
    turns: turns.sort((a, b) => a.startedAt - b.startedAt),
  }
  return fileOf(joined) === fileOf(here) ? here : joined
}

interface Synced {
  rev: string
  value: Kept
  file: string
}
interface Project {
  server: string
  /** What the project had when this window last read or wrote it. */
  synced?: Map<string, Synced>
}

let project: Project | undefined
let queue: Promise<unknown> = Promise.resolve()

/** One thing at a time, for the project that was open when it was asked. */
function inTurn(act: (p: Project) => Promise<void>) {
  const p = project
  queue = queue.then(async () => {
    if (!p || p !== project) return
    try {
      await act(p)
      if (useAssistant.getState().unsaved) useAssistant.setState({ unsaved: undefined })
    } catch (e) {
      if (p === project) useAssistant.setState({ unsaved: message(e) })
    }
  })
  return queue
}

async function read(p: Project) {
  const files = (await fetchKept<Kept>(p.server, 'conversations')).filter(({ value }) =>
    Array.isArray(value.turns),
  )
  const before = p.synced ? [] : await leftInBrowser(p.server, files.map(({ id }) => id))
  if (p !== project) return
  const synced = new Map(
    files.map(({ id, rev, value }): [string, Synced] => {
      const kept = settled({ ...value, id })
      return [id, { rev, value: kept, file: fileOf({ ...blank, ...kept, server: p.server }) }]
    }),
  )
  useAssistant.setState((s) => {
    const own = s.conversations.filter((c) => c.server === p.server)
    const joined = own.flatMap((c) => {
      const there = synced.get(c.id)
      const base = p.synced?.get(c.id)
      if (there) return join(base?.value, c, there.value)
      // Deleted in another window, unless something was said here since.
      if (base && !workingTurn(c) && fileOf(c) === base.file) return []
      const old = before.find((o) => o.id === c.id)
      return old ? { ...old, ...c, turns: [...old.turns, ...c.turns] } : c
    })
    const added = [
      ...[...synced.values()].map(({ value }) => value),
      ...before,
    ].filter((c) => !own.some((o) => o.id === c.id))
    return {
      conversations: [
        ...s.conversations.filter((c) => c.server !== p.server),
        ...joined,
        ...added.map((c) => ({ ...blank, ...c, server: p.server })),
      ],
    }
  })
  p.synced = synced
}

async function write(p: Project) {
  if (!p.synced) await read(p)
  for (const c of changed(p)) {
    const file = fileOf(c)
    const value = JSON.parse(file) as Kept
    const save = async () =>
      saveKept(p.server, 'conversations', { id: c.id, rev: p.synced?.get(c.id)?.rev ?? '', value })
    let rev: string
    try {
      rev = await save()
    } catch (e) {
      if ((e as { status?: number }).status !== 409) throw e
      // The joined one is a change, so it is written right after.
      await read(p)
      later()
      continue
    }
    p.synced?.set(c.id, { rev, value: settled(value), file })
  }
  moved(p)
}

const changed = (p: Project) =>
  useAssistant
    .getState()
    .conversations.filter(
      (c) =>
        c.server === p.server &&
        // Emptied, it is emptied in the project too.
        (c.turns.length > 0 || p.synced?.has(c.id)) &&
        fileOf(c) !== p.synced?.get(c.id)?.file,
    )

/** The conversations of this project that the browser kept before the project
 *  did. The address may have served other projects: a conversation about a
 *  workflow that is not here stays where it is. */
async function leftInBrowser(server: string, there: string[]): Promise<Conversation[]> {
  const old = oldOnes().conversations.filter(
    (c) => c.server === server && c.turns.length > 0 && !there.includes(c.id),
  )
  if (old.length === 0) return []
  const workflows = (await fetchLibrary(server)).map(({ id }) => id)
  return old
    .filter((c) => !c.libraryId || workflows.includes(c.libraryId))
    .map((c) => ({ ...c, ...settled(c) }))
}

function oldOnes(): Pick<AssistantState, 'conversations'> {
  try {
    return JSON.parse(localStorage.getItem(BEFORE) ?? '')
  } catch {
    return { conversations: [] }
  }
}

/** Takes out of the browser what the project has by now. */
function moved(p: Project) {
  const old = oldOnes()
  const left = old.conversations.filter(
    (c) => c.server !== p.server || (c.turns.length > 0 && !p.synced?.has(c.id)),
  )
  if (left.length === old.conversations.length) return
  if (left.length === 0) localStorage.removeItem(BEFORE)
  else localStorage.setItem(BEFORE, JSON.stringify({ ...old, conversations: left }))
}

let waiting: ReturnType<typeof setTimeout> | undefined
function later() {
  waiting ??= setTimeout(() => {
    waiting = undefined
    void inTurn(write)
  }, 500)
}

/** Reads the conversations of a project and keeps them there from now on. */
export function connectHistory(server: string) {
  if (!server) return () => {}
  project = { server }
  const refresh = () => {
    void inTurn(read)
    later()
  }
  const leave = () => {
    const p = project
    if (!p?.synced) return
    for (const c of changed(p)) {
      const file = fileOf(c)
      // A browser finishes only small ones after the page is gone.
      void saveKept(
        server,
        'conversations',
        { id: c.id, rev: p.synced.get(c.id)?.rev ?? '', value: JSON.parse(file) },
        file.length < 60_000,
      ).catch(() => {})
    }
  }
  const stop = useAssistant.subscribe((s, before) => {
    if (s.conversations !== before.conversations) later()
  })
  window.addEventListener('focus', refresh)
  window.addEventListener('pagehide', leave)
  refresh()
  return () => {
    stop()
    window.removeEventListener('focus', refresh)
    window.removeEventListener('pagehide', leave)
    clearTimeout(waiting)
    waiting = undefined
    project = undefined
  }
}

/** Deletes a conversation, here and in the project. */
export function forget(c: Conversation) {
  remove(c)
  return inTurn(async (p) => {
    await deleteKept(p.server, 'conversations', c.id)
    p.synced?.delete(c.id)
  })
}

export const plain = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

const wordsOf = (query: string) => plain(query).split(/\s+/).filter(Boolean)

/** Cuts a text where the words of a search are, to mark them. */
export function marked(text: string, query: string): { text: string; found: boolean }[] {
  const words = wordsOf(query)
  const flat = plain(text)
  // Without its accents, the text must still have the same places.
  if (words.length === 0 || flat.length !== text.length) return [{ text, found: false }]
  const any = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g')
  const pieces: { text: string; found: boolean }[] = []
  let at = 0
  for (const { 0: word, index } of flat.matchAll(any)) {
    if (index > at) pieces.push({ text: text.slice(at, index), found: false })
    pieces.push({ text: text.slice(index, index + word.length), found: true })
    at = index + word.length
  }
  if (at < text.length) pieces.push({ text: text.slice(at), found: false })
  return pieces
}

export interface Found {
  conversation: Conversation
  /** The request it is in. Unset when only the name has the words. */
  turn?: Turn
  /** The words around the first one that was looked for. */
  excerpt: string
}

/** Finds requests and answers that have all the words, the newest first. */
export function search(conversations: Conversation[], query: string): Found[] {
  const words = wordsOf(query)
  if (words.length === 0) return []
  const has = (text: string) => words.every((w) => plain(text).includes(w))
  return conversations.flatMap((conversation) => {
    const found: Found[] = conversation.turns.toReversed().flatMap((turn) => {
      const texts = [turn.text, turn.result?.reply ?? '', turn.target]
      if (!has(texts.join('\n'))) return []
      const text = texts.find((t) => plain(t).includes(words[0])) ?? turn.text
      const at = plain(text).indexOf(words[0])
      const from = Math.max(0, at - 40)
      return {
        conversation,
        turn,
        excerpt: `${from > 0 ? '…' : ''}${text.slice(from, at + 100).trim()}${text.length > at + 100 ? '…' : ''}`,
      }
    })
    if (found.length === 0 && conversation.name && has(conversation.name))
      return { conversation, excerpt: conversation.turns[0]?.text ?? '' }
    return found
  })
}

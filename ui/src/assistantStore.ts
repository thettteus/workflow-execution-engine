// The assistant's conversations. Each saved workflow has its own, with its own
// message, target and requests, and one more describes a new workflow. They
// live outside the panel: a request goes on while the person works on something
// else, and two workflows can have one each at the same time. What was said is
// kept in the project (assistantHistory.ts); this browser keeps the message
// being written and which conversation is on screen.

import { create } from 'zustand'

import type { Node, Worker } from './core/model'
import { readPartial, type PartialAnswer } from './core/partialAnswer'
import {
  acceptDraft,
  draftWorkflow,
  restoreLibraryVersion,
  type AuthorDraft,
  type AuthorProgress,
  type OpenedThing,
} from './liveClient'

// Enough for a large workflow and its retries. The server stops there.
const MAX_TOKENS = 30000
// Each time the model reads something, the whole request is sent again.
const MAX_TOKENS_LOOKING = 120000
const WRITING = 'wee.assistant-writing'
/** Where the browser kept whole conversations before the project did. */
export const BEFORE = 'wee.assistant-conversations'
// How often the words on screen follow the model, in ms.
const PACE = 80

/** One call to the model. The numbers are kept; the exact words last until the
 *  page closes. */
export interface Attempt {
  sentAt: number
  /** When its first words came, and when it was done. */
  firstAt?: number
  answeredAt?: number
  /** Characters sent, thought and written. */
  sent: number
  thought: number
  wrote: number
  tokens?: number
  costUsd?: number
  /** What it asked to read, when it did that instead of answering. */
  opened?: OpenedThing[]
  /** What it said it will do, with that. */
  plan?: string[]
  /** What earlier requests opened, sent again as it was then. */
  known?: OpenedThing[]
  /** How much there was of each part of what was sent. */
  parts?: { name: string; bytes: number }[]
  /** What WEE found in the answer. None means it passed. */
  problems?: string[]
  messages?: { role: string; content: string }[]
  thinking?: string
  text?: string
}

export interface Turn {
  id: string
  text: string
  /** What it was asked to change, in the words shown when it was sent. */
  target: string
  step?: string
  /** What else was sent with it, by name. */
  with: string[]
  model: string
  startedAt: number
  endedAt?: number
  /** Interrupted means the page closed before the answer. */
  state: 'working' | 'done' | 'stopped' | 'failed' | 'interrupted'
  attempts: Attempt[]
  /** How many attempts it has. */
  allowed?: number
  /** What the answer says so far. */
  partial?: PartialAnswer
  error?: string
  /** The save was refused: the same part has changed since. */
  conflict?: boolean
  result?: AuthorDraft
  /** The draft it went on from, to show what this answer changed in it. */
  follows?: AuthorDraft['draft']
  /** The person's unsaved step edits the draft carries, until the page closes. */
  carries?: Worker[]
  /** Replaced means a later draft continues this one. */
  outcome?: 'saving' | 'saved' | 'discarded' | 'replaced'
  savedAt?: number
  /** The version it was saved as, and the one before it, to go back to. */
  version?: { hash: string; before?: string }
  /** The person went back to the version before it. */
  undone?: boolean
  /** The person stopped it to say the next thing. */
  steered?: boolean
  /** What the person did about the note it suggested. */
  noted?: 'kept' | 'no'
  /** The steps it changed, once saved, and the last test of each. */
  changed?: string[]
  tests?: StepTest[]
}

/** A step the person tested alone (assistantTests.ts). */
export interface StepTest {
  step: string
  run: string
  /** Unset while it runs. A paused test waits for an approval. */
  state?: string
  costUsd?: number
  error?: string
  /** The start of what it returned. */
  output?: string
}

/** What goes with a request besides the workflow, and can be left out. */
export type Extra = 'run' | 'edits' | 'notes' | 'conversation' | 'opened'

export interface Conversation {
  id: string
  server: string
  /** The saved workflow it is about. Unset while it describes a new one. */
  libraryId?: string
  /** Given by the person. Without one it goes by its first request. */
  name?: string
  /** The message being written. */
  text: string
  /** Requests written while another was at work, in the order they go. This
   *  window sends them. */
  queue?: Queued[]
  /** The one step the next request may change. */
  step?: string
  /** Context the person left out of the next request. */
  without: Extra[]
  turns: Turn[]
  at: number
}

/** A request that waits, with what goes with it as it was when it was written. */
export interface Queued extends Ask {
  id: string
}

export interface AssistantState {
  /** Goes up when something outside the panel asks for it. */
  asked: number
  /** The open workflow beside which a new one is being described. */
  besides?: string
  conversations: Conversation[]
  /** The one on screen for each workflow. */
  current: Record<string, string | undefined>
  /** Steps a saved draft just changed, for the canvas to point at. */
  landed?: { libraryId: string; steps: string[] }
  /** The draft the person put aside to see the saved version on the canvas. */
  aside?: string
  /** Why the project does not have the last of what was said. */
  unsaved?: string
}

export const blank: Pick<Conversation, 'text' | 'without' | 'turns'> = {
  text: '',
  without: [],
  turns: [],
}
const running = new Map<string, AbortController>()
// Two windows of the same project never make the same one.
const newId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

const keyOf = (server: string, libraryId?: string) =>
  JSON.stringify([server, libraryId ?? null])

export const useAssistant = create<AssistantState>(() => written())

/** The conversation on screen for a workflow, or for a new one. */
export function conversationOf(
  s: AssistantState,
  server: string,
  libraryId?: string,
) {
  const id = s.current[keyOf(server, libraryId)]
  return s.conversations.find((c) => c.id === id)
}

export const workingTurn = (c?: Pick<Conversation, 'turns'>) =>
  c?.turns.find((t) => t.state === 'working')

export const isPending = (t: Turn) =>
  Boolean(t.result?.draft && !t.result.unchanged) &&
  (!t.outcome || t.outcome === 'saving')

/** The draft that waits for the person to save or discard it. */
export const pendingTurn = (c?: Pick<Conversation, 'turns'>) =>
  c?.turns.findLast(isPending)

/** What the assistant is doing to a saved workflow, for its tab. */
export function assistantActivity(
  s: AssistantState,
  server: string,
  libraryId?: string,
) {
  if (!libraryId) return undefined
  const own = s.conversations.filter(
    (c) => c.server === server && c.libraryId === libraryId,
  )
  if (own.some(workingTurn)) return 'writing' as const
  return own.some(pendingTurn) ? ('draft' as const) : undefined
}

/** What the assistant does to a step right now: it is the one being written, or
 *  a draft just saved changed it. */
export function assistantOnStep(
  s: AssistantState,
  server: string,
  libraryId: string | undefined,
  node: Pick<Node, 'id' | 'worker'>,
) {
  if (!libraryId) return undefined
  const writes = s.conversations.some((c) => {
    if (c.server !== server || c.libraryId !== libraryId) return false
    const turn = workingTurn(c)
    if (!turn) return false
    if (turn.step) return turn.step === node.id
    const { part, id } = turn.partial ?? {}
    return part === 'nodes'
      ? id === node.id
      : part === 'workers' && id !== undefined && node.worker?.split('@')[0] === id
  })
  if (writes) return 'writing' as const
  return s.landed?.libraryId === libraryId && s.landed.steps.includes(node.id)
    ? ('landed' as const)
    : undefined
}

/** Changes the conversation on screen for a workflow, starting one if needed. */
export function edit(
  server: string,
  libraryId: string | undefined,
  change: (c: Conversation) => Partial<Conversation>,
) {
  useAssistant.setState((s) => {
    const found = conversationOf(s, server, libraryId)
    const c = found ?? { ...blank, id: newId(), server, libraryId, at: Date.now() }
    const next = { ...c, ...change(c) }
    return {
      conversations: found
        ? s.conversations.map((other) => (other === found ? next : other))
        : [...s.conversations, next],
      current: { ...s.current, [keyOf(server, libraryId)]: next.id },
    }
  })
}

export function editTurn(
  conversation: string,
  turn: string,
  change: (t: Turn) => Partial<Turn>,
) {
  useAssistant.setState((s) => ({
    conversations: s.conversations.map((c) =>
      c.id === conversation
        ? {
            ...c,
            turns: c.turns.map((t) => (t.id === turn ? { ...t, ...change(t) } : t)),
          }
        : c,
    ),
  }))
}

/** Puts the conversation away, with its draft and a request still running, and
 *  shows an empty one. */
export function startNew(server: string, libraryId?: string) {
  useAssistant.setState((s) => ({
    current: { ...s.current, [keyOf(server, libraryId)]: undefined },
    // Nothing was said in it: there is nothing to come back to.
    conversations: s.conversations.filter(
      (c) => c !== conversationOf(s, server, libraryId) || c.turns.length > 0,
    ),
  }))
}

/** Writes a request for the person to read and send, and opens the panel. */
export function propose(
  server: string,
  libraryId: string | undefined,
  { text, step }: { text?: string; step?: string },
) {
  edit(server, libraryId, (c) => ({
    // Asked for twice, it is there once.
    text:
      text && c.text.includes(text)
        ? c.text
        : [c.text.trim(), text].filter(Boolean).join('\n\n'),
    step,
  }))
  useAssistant.setState((s) => ({ asked: s.asked + 1, besides: undefined }))
}

export function show(c: Conversation) {
  useAssistant.setState((s) => ({
    current: { ...s.current, [keyOf(c.server, c.libraryId)]: c.id },
  }))
}

/** Takes a conversation off the page and stops what it is doing. */
export function remove(c: Conversation) {
  for (const turn of c.turns) running.get(turn.id)?.abort()
  useAssistant.setState((s) => ({
    conversations: s.conversations.filter((other) => other.id !== c.id),
  }))
}

export const stop = (turn: Turn) => running.get(turn.id)?.abort()

// Requests told in full, and the characters shared by all the ones before them.
const RECENT = 10
const OLDER_CHARS = 12000

/** What was said before, for a model that reads one request at a time. The last
 *  requests are whole. Of each one before them it keeps what the person asked and
 *  decided, shorter as there are more of them, so none is ever left out. */
export function saidBefore(turns: Turn[]) {
  const ends: Partial<Record<string, string>> = {
    saved: 'The person saved this draft.',
    discarded: 'The person discarded this draft.',
    stopped: 'The person stopped this request.',
    failed: 'This request failed.',
  }
  const older = Math.max(0, turns.length - RECENT)
  const most = Math.max(80, Math.min(600, Math.floor(OLDER_CHARS / (older || 1))))
  return turns
    .map((t, i) => {
      const old = i < older
      const text = old && t.text.length > most ? `${t.text.slice(0, most)}…` : t.text
      const changes = (t.result?.changes ?? [])
        .map((c) => `${c.op} ${c.target}${c.detail ? `: ${c.detail}` : ''}`)
        .join('; ')
      return [
        `Person${t.step ? ` (about the step ${t.step})` : ''}: ${text}`,
        !old && t.result?.reply && `Assistant: ${t.result.reply}`,
        !old &&
          t.result?.ask &&
          `Assistant asked: ${t.result.ask.question} (${t.result.ask.options.join(' / ')})`,
        !old && changes && !t.result?.unchanged && `Changed: ${changes}`,
        t.undone
          ? 'The person saved this draft and then went back to the version before it.'
          : t.steered
            ? 'The person stopped this request to add the next one. Do both, unless the next one replaces it.'
            : ends[t.outcome ?? t.state],
      ]
        .filter(Boolean)
        .join('\n')
    })
    .join('\n\n')
}

const REMEMBERED = 8

/** What the requests before opened, each once, the last ones. The server opens
 *  them again: a file may have changed since. */
export function openedBefore(turns: Turn[]) {
  const all = new Map<string, OpenedThing>()
  for (const thing of turns.flatMap((t) => t.attempts).flatMap((a) => a.opened ?? [])) {
    if (thing.refused || !thing.of) continue
    all.delete(thing.name)
    all.set(thing.name, thing)
  }
  return [...all.values()].slice(-REMEMBERED)
}

export interface Ask {
  text: string
  step?: string
  target: string
  model: { provider: string; model: string }
  context?: { name: string; content: string }[]
  /** AI steps changed on screen and not saved yet. */
  edits?: { step: string; worker: Worker }[]
  /** The person lets this model read the project first. */
  look?: boolean
  /** What the person left out of what was said and opened before. */
  without?: Extra[]
  /** The request this one repeats, which leaves the conversation. */
  again?: Turn
  /** Saves what is on screen first, so AI starts from it. */
  before?: () => Promise<unknown>
}

/** Sends a request, and follows it until it ends. */
export async function ask(
  server: string,
  libraryId: string | undefined,
  a: Ask,
  /** The conversation, when it may not be the one on screen. */
  into?: string,
) {
  const { conversations } = useAssistant.getState()
  const own = into
    ? conversations.find((c) => c.id === into)
    : conversationOf(useAssistant.getState(), server, libraryId)
  const before = (own?.turns ?? []).filter((t) => t.id !== a.again?.id)
  const draft = pendingTurn({ turns: before })
  const from = draft?.result
  // Sent once: a second time would undo what AI made of them in the draft.
  const edits = (a.edits ?? []).filter((e) => !draft?.carries?.includes(e.worker))
  const turn: Turn = {
    id: newId(),
    text: a.text,
    target: a.target,
    step: a.step,
    with: [
      ...(a.context ?? []).map((note) => note.name),
      ...(edits.length ? ['Unsaved edits'] : []),
    ],
    model: a.model.model,
    startedAt: Date.now(),
    state: 'working',
    attempts: [],
    follows: from?.draft,
    carries: [...(draft?.carries ?? []), ...edits.map((e) => e.worker)],
  }
  const added = { turns: [...before, turn], at: turn.startedAt }
  if (into)
    useAssistant.setState((s) => ({
      conversations: s.conversations.map((c) => (c.id === into ? { ...c, ...added } : c)),
    }))
  else edit(server, libraryId, () => added)
  const id = into ?? conversationOf(useAssistant.getState(), server, libraryId)!.id
  const abort = new AbortController()
  running.set(turn.id, abort)
  const follow = follower(id, turn.id)
  let end: Partial<Turn>
  try {
    if (!from) await a.before?.()
    const left = a.without ?? []
    const said = left.includes('conversation') ? '' : saidBefore(before)
    const known = left.includes('opened')
      ? []
      : openedBefore(before).flatMap(({ of }) => of ?? [])
    const result = await draftWorkflow(
      server,
      {
        description: a.text,
        ...a.model,
        // A local model needs no key, and what its steps read stays here. Left to
        // choose, it names a hosted one.
        executionModel: a.model.provider.startsWith('local-') ? a.model : undefined,
        maxTokens: a.look ? MAX_TOKENS_LOOKING : MAX_TOKENS,
        look: a.look || undefined,
        known: a.look && known.length ? known : undefined,
        talks: true,
        libraryId,
        step: a.step,
        draft: from?.draft,
        baseHash: from?.baseHash,
        edits: edits.length ? edits : undefined,
        context: [
          ...(said ? [{ name: 'The conversation so far', content: said }] : []),
          ...(a.context ?? []),
        ],
      },
      abort.signal,
      follow.hear,
    )
    // A person's own changes to the draft before are still in this one.
    if (from?.provenance.edited) result.provenance.edited = true
    end = { state: 'done', result }
  } catch (e) {
    end = abort.signal.aborted
      ? { state: 'stopped' }
      : { state: 'failed', error: message(e) }
  }
  follow.flush()
  running.delete(turn.id)
  if (end.result?.draft && !end.result.unchanged)
    // One draft waits at a time: this one carries the ones before it.
    useAssistant.setState((s) => ({
      conversations: s.conversations.map((c) =>
        c.id === id
          ? {
              ...c,
              turns: c.turns.map((t) =>
                isPending(t) ? { ...t, outcome: 'replaced' as const } : t,
              ),
            }
          : c,
      ),
    }))
  editTurn(id, turn.id, () => ({ ...end, endedAt: Date.now(), partial: undefined }))
  // What was written meanwhile goes on by itself, unless this one failed, was
  // stopped or asked something: then the person decides.
  if (hurried.delete(id) || (end.state === 'done' && !end.result?.ask)) sendQueued(id)
}

// Conversations whose request was stopped for the one that waits.
const hurried = new Set<string>()

const changeQueue = (id: string, change: (queue: Queued[]) => Queued[]) =>
  useAssistant.setState((s) => ({
    conversations: s.conversations.map((c) =>
      c.id === id ? { ...c, queue: change(c.queue ?? []) } : c,
    ),
  }))

/** Keeps a request until the one at work ends. */
export const enqueue = (c: Conversation, a: Ask) =>
  changeQueue(c.id, (queue) => [...queue, { ...a, id: newId() }])

export const unqueue = (c: Conversation, id: string) =>
  changeQueue(c.id, (queue) => queue.filter((a) => a.id !== id))

/** Sends the first request that waits. */
function sendQueued(id: string) {
  const c = useAssistant.getState().conversations.find((o) => o.id === id)
  const next = c?.queue?.[0]
  if (!c || !next || workingTurn(c)) return
  unqueue(c, next.id)
  void ask(c.server, c.libraryId, next, id)
}

/** Sends the first request that waits now, in place of the one at work. */
export function sendNow(c: Conversation) {
  const turn = workingTurn(c)
  if (!turn) return sendQueued(c.id)
  hurried.add(c.id)
  editTurn(c.id, turn.id, () => ({ steered: true }))
  stop(turn)
}

/** Turns what the server reports into the attempts of a turn. Words come many
 *  times a second and reach the screen together. */
function follower(conversation: string, turn: string) {
  let thinking = ''
  let text = ''
  let timer: ReturnType<typeof setTimeout> | undefined

  const last = (change: (a: Attempt, t: Turn) => Partial<Attempt>) =>
    editTurn(conversation, turn, (t) => {
      const attempts = t.attempts.slice()
      const a = attempts.pop()
      if (!a) return {}
      const next = { ...a, ...change(a, t) }
      return {
        attempts: [...attempts, next],
        partial: next.text === a.text ? t.partial : readPartial(next.text ?? ''),
      }
    })

  function flush() {
    clearTimeout(timer)
    timer = undefined
    if (!thinking && !text) return
    const words = { thinking, text }
    thinking = text = ''
    last((a) => ({
      firstAt: a.firstAt ?? Date.now(),
      thinking: (a.thinking ?? '') + words.thinking,
      thought: a.thought + words.thinking.length,
      text: (a.text ?? '') + words.text,
      wrote: a.wrote + words.text.length,
    }))
  }

  function hear(p: AuthorProgress) {
    if (p.kind === 'thinking' || p.kind === 'text') {
      if (p.kind === 'thinking') thinking += p.text ?? ''
      else text += p.text ?? ''
      timer ??= setTimeout(flush, PACE)
      return
    }
    flush()
    if (p.kind === 'sent') {
      const messages = p.messages ?? []
      editTurn(conversation, turn, (t) => ({
        allowed: p.attempts,
        partial: undefined,
        attempts: [
          ...t.attempts,
          {
            sentAt: Date.now(),
            sent: messages.reduce((sum, m) => sum + m.content.length, 0),
            thought: 0,
            wrote: 0,
            messages,
            known: p.opened,
            parts: p.parts,
          },
        ],
      }))
    } else if (p.kind === 'answered') {
      // The server adds attempts up; each line here says what its own took.
      last((_, t) => {
        const before = t.attempts.slice(0, -1)
        const spent = (of: (a: Attempt) => number | undefined) =>
          before.reduce((sum, a) => sum + (of(a) ?? 0), 0)
        return {
          answeredAt: Date.now(),
          tokens: (p.inputTokens ?? 0) + (p.outputTokens ?? 0) - spent((a) => a.tokens),
          costUsd: (p.costUsd ?? 0) - spent((a) => a.costUsd),
        }
      })
    } else if (p.kind === 'opened') {
      last(() => ({ opened: p.opened ?? [], plan: p.plan }))
    } else {
      last(() => ({ problems: p.problems ?? [] }))
    }
  }

  return { hear, flush }
}

/** The steps a draft changes, for the canvas. */
export function changedSteps({ changes, draft }: AuthorDraft) {
  const steps = new Set<string>()
  for (const { target } of changes ?? []) {
    const [kind, name] = target.split(' ')
    if (kind === 'node') steps.add(name)
    if (kind === 'worker')
      for (const node of draft?.workflow.nodes ?? [])
        if (node.worker === name) steps.add(node.id)
  }
  return [...steps]
}

/** What the person asked for in a draft: its request, and the ones of the drafts
 *  it went on from. */
export function askedFor(turns: Turn[], draft: Turn) {
  const from =
    turns.findLastIndex((t) => t.outcome === 'saved' || t.outcome === 'discarded') + 1
  return turns
    .slice(from)
    .filter((t) => t.id === draft.id || t.outcome === 'replaced')
    .map((t) => t.text)
    .join('\n\n')
}

/** Goes back to the version before a draft that was saved. It is refused when the
 *  workflow was saved again since: the history of versions is for that. */
export async function undo(c: Conversation, turn: Turn) {
  if (!c.libraryId || !turn.version?.before) return
  await restoreLibraryVersion(c.server, c.libraryId, turn.version.before, turn.version.hash)
  editTurn(c.id, turn.id, () => ({ undone: true }))
}

/** Saves the draft that waits in a conversation. Returns the saved workflow's
 *  id, or nothing when the server refused it. */
export async function save(c: Conversation) {
  const turn = pendingTurn(c)
  if (!turn?.result || turn.outcome === 'saving') return undefined
  editTurn(c.id, turn.id, () => ({
    outcome: 'saving',
    error: undefined,
    conflict: undefined,
  }))
  try {
    const entry = await acceptDraft(
      c.server,
      turn.result,
      c.libraryId,
      askedFor(c.turns, turn),
    )
    // A step that was removed cannot be shown or tested any more.
    const changed = changedSteps(turn.result).filter((step) =>
      turn.result?.draft?.workflow.nodes.some((node) => node.id === step),
    )
    // Saved with nothing different, there is no version to go back from.
    const before =
      entry.hash === turn.result.baseHash ? undefined : entry.versions?.at(-2)?.hash
    editTurn(c.id, turn.id, () => ({
      outcome: 'saved',
      savedAt: Date.now(),
      changed,
      version: { hash: entry.hash, before },
    }))
    const landed = { libraryId: entry.id, steps: changed }
    useAssistant.setState((s) => ({
      landed,
      // A new workflow keeps its conversation once it has a place to live.
      ...(c.libraryId
        ? {}
        : {
            conversations: s.conversations.map((other) =>
              other.id === c.id ? { ...other, libraryId: entry.id } : other,
            ),
            current: {
              ...s.current,
              [keyOf(c.server)]: undefined,
              [keyOf(c.server, entry.id)]: c.id,
            },
          }),
    }))
    setTimeout(
      () => useAssistant.setState((s) => (s.landed === landed ? { landed: undefined } : s)),
      3000,
    )
    return entry.id
  } catch (e) {
    editTurn(c.id, turn.id, () => ({
      outcome: undefined,
      error: message(e),
      conflict: (e as { status?: number }).status === 409,
    }))
    return undefined
  }
}

export function discard(c: Conversation) {
  const turn = pendingTurn(c)
  if (turn)
    editTurn(c.id, turn.id, () => ({ outcome: 'discarded', error: undefined }))
}

/** Replaces the draft a person changed by hand. */
export function editDraft(c: Conversation, draft: NonNullable<AuthorDraft['draft']>) {
  const turn = pendingTurn(c)
  if (turn)
    editTurn(c.id, turn.id, ({ result }) => ({
      error: undefined,
      result: result && {
        ...result,
        draft,
        problems: undefined,
        provenance: { ...result.provenance, edited: true },
      },
    }))
}

export function message(e: unknown) {
  return e instanceof Error ? e.message : String(e)
}

type Writing = Omit<Conversation, 'turns' | 'name' | 'queue'>

/** What this browser had: the messages being written, without what was said. */
function written(): AssistantState {
  try {
    const { current, conversations } = JSON.parse(
      localStorage.getItem(WRITING) ?? localStorage.getItem(BEFORE) ?? '',
    ) as { current: AssistantState['current']; conversations: Writing[] }
    return {
      asked: 0,
      current,
      conversations: conversations.map((c) => ({ ...c, turns: [] })),
    }
  } catch {
    return { asked: 0, conversations: [], current: {} }
  }
}

let writing: ReturnType<typeof setTimeout> | undefined

function write() {
  clearTimeout(writing)
  writing = undefined
  const { conversations, current } = useAssistant.getState()
  const shown = new Set(Object.values(current))
  try {
    localStorage.setItem(
      WRITING,
      JSON.stringify({
        current,
        conversations: conversations
          .filter((c) => c.text || c.queue?.length || shown.has(c.id))
          .map(({ id, server, libraryId, text, queue = [], step, without, at }): Writing => ({
            id,
            server,
            libraryId,
            // What waits does not outlive the page: it comes back as a message.
            text: [...queue.map((a) => a.text), text].filter(Boolean).join('\n\n'),
            step,
            without,
            at,
          })),
      }),
    )
  } catch {
    // Full or not allowed: the message lasts until the page closes.
  }
}

useAssistant.subscribe(() => {
  writing ??= setTimeout(write, 500)
})
window.addEventListener('pagehide', () => {
  if (writing) write()
})

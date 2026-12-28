import { useEffect, useRef, useState } from 'react'

import { forget, marked, search } from '../assistantHistory'
import {
  message,
  pendingTurn,
  useAssistant,
  workingTurn,
  type Conversation,
} from '../assistantStore'
import { useEscape } from '../core/keyboard'
import { fetchLibrary } from '../liveClient'
import { useLive } from '../liveStore'
import { AssistantOver } from './AssistantOver'
import { ConfirmDialog } from './ConfirmDialog'
import { when } from './eval/shared'
import { Icon } from './Icon'
import { Menu } from './Menu'

const titleOf = (c: Conversation) => c.name ?? c.turns[0]?.text ?? ''
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

const DAY = 24 * 60 * 60 * 1000
const hour = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })
const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

/** The part of the list a time belongs to, and how it is written there. */
function moment(at: number, now = new Date()) {
  const today = new Date(now).setHours(0, 0, 0, 0)
  if (at >= today) return { period: 'Today', time: hour.format(at) }
  if (at >= today - DAY) return { period: 'Yesterday', time: hour.format(at) }
  return { period: at >= today - 7 * DAY ? 'Last 7 days' : 'Earlier', time: day.format(at) }
}

function Marked({ text, query }: { text: string; query: string }) {
  return marked(text, query).map((piece, i) =>
    piece.found ? <mark key={i}>{piece.text}</mark> : piece.text,
  )
}

/** The conversations of the project (REQ-AUTHOR-12): found by any word that was
 *  said in them, named, and deleted. */
export function AssistantHistory({
  libraryId,
  current,
  onOpen,
  onClose,
}: {
  /** The workflow on screen, unset for a new one. */
  libraryId?: string
  current?: string
  /** May refuse, such as for a workflow that is gone. */
  onOpen: (c: Conversation, turn?: string) => Promise<unknown>
  onClose: () => void
}) {
  const server = useLive((s) => s.serverUrl)
  const conversations = useAssistant((s) => s.conversations)
  const [query, setQuery] = useState('')
  const [everywhere, setEverywhere] = useState(false)
  const [names, setNames] = useState<Record<string, string>>()
  const [renaming, setRenaming] = useState<string>()
  const [deleting, setDeleting] = useState<Conversation>()
  const [error, setError] = useState<string>()
  const list = useRef<HTMLDivElement>(null)
  useEscape(true, () => (renaming ? setRenaming(undefined) : onClose()))
  useEffect(() => {
    let live = true
    fetchLibrary(server).then(
      (all) => live && setNames(Object.fromEntries(all.map((w) => [w.id, w.name]))),
      () => {},
    )
    return () => {
      live = false
    }
  }, [server])

  const all = conversations
    .filter((c) => c.server === server && c.turns.length > 0)
    .sort((a, b) => b.at - a.at)
  const own = (c: Conversation) => c.libraryId === libraryId
  const here = all.filter(own)
  const both = here.length > 0 && here.length < all.length
  const searching = query.trim() !== ''
  const shown = both && !everywhere ? here : all
  // A search looks in all of them.
  const rows = searching
    ? search(all, query)
    : shown.map((conversation) => ({
        conversation,
        turn: undefined,
        excerpt: '',
      }))
  const periodOf = (row: (typeof rows)[number]) =>
    searching ? `${rows.length} found` : moment(row.conversation.at).period
  const groups = [...new Set(rows.map(periodOf))].map((title) => ({
    title,
    rows: rows.filter((row) => periodOf(row) === title),
  }))

  function about(c: Conversation) {
    if (!c.libraryId) return 'New workflow'
    return names && (names[c.libraryId] ?? 'A deleted workflow')
  }

  return (
    <AssistantOver
      label="Conversations"
      title="Conversations"
      count={searching ? undefined : shown.length}
      onClose={onClose}
    >
      {deleting && (
        <ConfirmDialog
          title="Delete this conversation?"
          action="Delete"
          onConfirm={() => {
            void forget(deleting)
            // Its row had the focus.
            list.current?.focus()
          }}
          onClose={() => setDeleting(undefined)}
        >
          {pendingTurn(deleting)
            ? 'Its messages and the draft that is not saved go away. Saved versions stay.'
            : 'Its messages go away. Saved versions stay.'}
        </ConfirmDialog>
      )}
      <input
        className="workspace-input"
        type="search"
        aria-label="Search the conversations"
        placeholder="Search what was said"
        value={query}
        autoFocus
        onChange={(e) => setQuery(e.target.value)}
      />
      {both && !searching && (
        <div className="segmented" role="group" aria-label="Which conversations" data-arrows="x">
          <button type="button" aria-pressed={!everywhere} onClick={() => setEverywhere(false)}>
            {libraryId ? 'This workflow' : 'New workflows'}
          </button>
          <button type="button" aria-pressed={everywhere} onClick={() => setEverywhere(true)}>
            All
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="dialog-message dialog-error">
          {error}
        </p>
      )}
      <div ref={list} tabIndex={-1} className="assistant-over-list assistant-history" data-arrows="y">
        <p className="sr-only" role="status">
          {searching && `${rows.length} found`}
        </p>
        {rows.length === 0 && (
          <div className="assistant-over-empty">
            <Icon name="history" />
            <strong>{searching ? 'Nothing found' : 'No conversations yet'}</strong>
            <p>
              {searching
                ? 'No request, answer or name has all of these words.'
                : 'What you ask the assistant stays here.'}
            </p>
          </div>
        )}
        {groups.map(({ title, rows }) => (
          <section key={title}>
            <h4>{title}</h4>
            <ul>
              {rows.map(({ conversation: c, turn, excerpt }) => {
                const at = turn?.startedAt ?? c.at
                const saved = c.turns.filter((t) => t.outcome === 'saved' && !t.undone).length
                const last = c.turns.at(-1)!
                const state = workingTurn(c)
                  ? 'AI is writing'
                  : pendingTurn(c)
                    ? 'Draft not saved'
                    : undefined
                return (
                  <li key={turn?.id ?? c.id} data-current={c.id === current}>
                    {renaming === c.id ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault()
                          const name = String(new FormData(e.currentTarget).get('name')).trim()
                          useAssistant.setState((s) => ({
                            conversations: s.conversations.map((o) =>
                              o.id === c.id ? { ...o, name: name || undefined } : o,
                            ),
                          }))
                          setRenaming(undefined)
                        }}
                      >
                        <input
                          name="name"
                          className="workspace-input"
                          aria-label="Name of the conversation"
                          defaultValue={titleOf(c).slice(0, 120)}
                          maxLength={120}
                          autoFocus
                          onFocus={(e) => e.target.select()}
                        />
                        <button type="submit" className="btn">
                          Save
                        </button>
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          aria-current={c.id === current || undefined}
                          onClick={() =>
                            void onOpen(c, turn?.id).catch((e) => setError(message(e)))
                          }
                        >
                          <span>
                            <strong>
                              {turn ? <Marked text={excerpt} query={query} /> : titleOf(c)}
                            </strong>
                            <time
                              dateTime={new Date(at).toISOString()}
                              title={when(new Date(at).toISOString())}
                            >
                              {searching && moment(at).period !== 'Today'
                                ? day.format(at)
                                : moment(at).time}
                            </time>
                          </span>
                          {!turn && last.text !== titleOf(c) && <span>Last: {last.text}</span>}
                          <small>
                            {[
                              turn && excerpt !== titleOf(c) && `In: ${titleOf(c)}`,
                              !own(c) && about(c),
                              !turn && many(c.turns.length, 'request'),
                              !turn && saved > 0 && `${many(saved, 'change')} saved`,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                            {state && <b>{state}</b>}
                          </small>
                        </button>
                        <Menu
                          label={`More about ${titleOf(c).slice(0, 60)}`}
                          items={[
                            { label: 'Rename', icon: 'edit', onSelect: () => setRenaming(c.id) },
                            {
                              label: 'Delete',
                              icon: 'trash',
                              danger: true,
                              onSelect: () => setDeleting(c),
                            },
                          ]}
                        />
                      </>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
      </div>
    </AssistantOver>
  )
}

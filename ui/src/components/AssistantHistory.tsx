import { useEffect, useRef, useState } from 'react'

import { forget, search } from '../assistantHistory'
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
import { ConfirmDialog } from './ConfirmDialog'
import { when } from './eval/shared'
import { Menu } from './Menu'

const titleOf = (c: Conversation) => c.name ?? c.turns[0]?.text ?? ''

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
  const rows = query.trim()
    ? search(all, query)
    : all.map((conversation) => ({ conversation, turn: undefined, excerpt: '' }))
  const own = (c: Conversation) => c.libraryId === libraryId
  const groups = [
    { title: libraryId ? 'This workflow' : 'New workflows', rows: rows.filter((r) => own(r.conversation)) },
    { title: 'Other workflows', rows: rows.filter((r) => !own(r.conversation)) },
  ].filter((g) => g.rows.length > 0)

  function about(c: Conversation) {
    if (!c.libraryId) return 'New workflow'
    return names && (names[c.libraryId] ?? 'A deleted workflow')
  }

  return (
    <section className="assistant-history" aria-label="Conversations">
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
      {error && (
        <p role="alert" className="dialog-message dialog-error">
          {error}
        </p>
      )}
      <div ref={list} tabIndex={-1} className="assistant-history-list" data-arrows="y">
        <p className="sr-only" role="status">
          {query.trim() && `${rows.length} found`}
        </p>
        {rows.length === 0 && (
          <p className="token-muted">
            {query.trim() ? 'Nothing was said with these words.' : 'No conversations yet.'}
          </p>
        )}
        {groups.map(({ title, rows }) => (
          <section key={title}>
            <h3>{title}</h3>
            <ul>
              {rows.map(({ conversation: c, turn, excerpt }) => {
                const state = workingTurn(c)
                  ? 'AI is writing'
                  : pendingTurn(c)
                    ? 'draft not saved'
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
                          <span>{turn ? excerpt : titleOf(c)}</span>
                          <small>
                            {[
                              turn && c.name,
                              !own(c) && about(c),
                              when(new Date(turn?.startedAt ?? c.at).toISOString()),
                              state,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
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
    </section>
  )
}

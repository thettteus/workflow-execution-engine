import { useState } from 'react'

import {
  dropNote,
  keepNote,
  MOST_NOTES,
  NOTE_CHARS,
  useNotes,
  type Note,
} from '../assistantNotes'
import { message } from '../assistantStore'
import { useEscape } from '../core/keyboard'
import { useLive } from '../liveStore'
import { Icon } from './Icon'

/** The notes of the project (REQ-AUTHOR-15): read, written, changed and deleted
 *  by the person. */
export function AssistantNotes({
  suggested,
  onKept,
  onClose,
}: {
  /** A note of the assistant that the person wants to change first. */
  suggested?: string
  onKept: () => void
  onClose: () => void
}) {
  const server = useLive((s) => s.serverUrl)
  const notes = useNotes((s) => s.notes)
  const [editing, setEditing] = useState<string>()
  const [error, setError] = useState<string>()
  useEscape(true, () => (editing ? setEditing(undefined) : onClose()))

  async function act(what: () => Promise<unknown>) {
    setError(undefined)
    try {
      await what()
      return true
    } catch (e) {
      setError(message(e))
      return false
    }
  }

  const field = (note?: Note) => (
    <form
      key={note?.id ?? `new ${notes.length}`}
      onSubmit={(e) => {
        e.preventDefault()
        const text = String(new FormData(e.currentTarget).get('text'))
        if (!text.trim()) return
        void act(() => keepNote(server, text, note)).then((kept) => {
          if (!kept) return
          setEditing(undefined)
          if (!note && suggested) onKept()
        })
      }}
    >
      <textarea
        name="text"
        className="workspace-input"
        rows={3}
        maxLength={NOTE_CHARS}
        aria-label={note ? 'The note' : 'New note'}
        placeholder="Write labels in Portuguese."
        defaultValue={note?.value.text ?? suggested}
        autoFocus
      />
      <button type="submit" className="btn">
        {note ? 'Save' : 'Keep note'}
      </button>
    </form>
  )

  return (
    <section className="assistant-history assistant-notes" aria-label="Notes of the project">
      <p>
        What should hold in every conversation about this project. Notes go with each request, to
        the model you choose.
      </p>
      {error && (
        <p role="alert" className="dialog-message dialog-error">
          {error}
        </p>
      )}
      <div className="assistant-history-list">
        <ul>
          {notes.map((note) => (
            <li key={note.id}>
              {editing === note.id ? (
                field(note)
              ) : (
                <>
                  <p>{note.value.text}</p>
                  <button
                    type="button"
                    className="toolbar-icon-button"
                    aria-label={`Edit: ${note.value.text}`}
                    title="Edit"
                    onClick={() => setEditing(note.id)}
                  >
                    <Icon name="edit" />
                  </button>
                  <button
                    type="button"
                    className="toolbar-icon-button"
                    aria-label={`Delete: ${note.value.text}`}
                    title="Delete"
                    onClick={() => void act(() => dropNote(server, note))}
                  >
                    <Icon name="trash" />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
        {!editing &&
          (notes.length < MOST_NOTES ? (
            field()
          ) : (
            <p className="token-muted">There is room for {MOST_NOTES} notes. Delete one to add another.</p>
          ))}
      </div>
    </section>
  )
}

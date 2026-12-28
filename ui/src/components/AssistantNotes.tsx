import { useState } from 'react'

import {
  dropNote,
  keepNote,
  MOST_NOTES,
  NOTE_CHARS,
  notesContext,
  useNotes,
  type Note,
} from '../assistantNotes'
import { message } from '../assistantStore'
import { useEscape } from '../core/keyboard'
import { aboutTokens } from '../core/tokens'
import { useLive } from '../liveStore'
import { AssistantOver } from './AssistantOver'
import { when } from './eval/shared'
import { Icon } from './Icon'

const examples = [
  'Write everything in Portuguese.',
  'Never spend more than $0.10 in one run.',
  'Use short names for the steps.',
]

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
  // The note being changed, or a new one with the words it starts from.
  const [writing, setWriting] = useState<{ note?: Note; text: string } | undefined>(
    suggested ? { text: suggested } : undefined,
  )
  const [deleted, setDeleted] = useState<string>()
  const [error, setError] = useState<string>()
  const full = notes.length >= MOST_NOTES
  useEscape(true, () => (writing ? setWriting(undefined) : onClose()))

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

  async function keep(text: string, note?: Note) {
    if (!(await act(() => keepNote(server, text, note)))) return
    setWriting(undefined)
    setDeleted(undefined)
    if (!note && suggested) onKept()
  }

  const form = writing && (
    <NoteForm
      // Each example starts it again.
      key={writing.note?.id ?? writing.text}
      note={writing.note}
      text={writing.text}
      onKeep={(text) => void keep(text, writing.note)}
      onCancel={() => setWriting(undefined)}
    />
  )

  return (
    <AssistantOver
      label="Notes of the project"
      title="Notes"
      count={notes.length > 0 ? `${notes.length} of ${MOST_NOTES}` : undefined}
      onClose={onClose}
      action={
        notes.length > 0 &&
        !writing && (
          <button
            type="button"
            className="btn"
            disabled={full}
            title={full ? `There is room for ${MOST_NOTES}. Delete one to add another.` : undefined}
            onClick={() => setWriting({ text: '' })}
          >
            <Icon name="plus" />
            Add note
          </button>
        )
      }
    >
      <p className="assistant-over-about">
        Rules that hold in every conversation about this project.
        {notes.length > 0 &&
          ` They go with each request: ${aboutTokens(notesContext(notes)!.content.length)}.`}
      </p>
      {error && (
        <p role="alert" className="dialog-message dialog-error">
          {error}
        </p>
      )}
      <div className="assistant-over-list">
        {writing && !writing.note && form}
        {notes.length === 0 && !writing && (
          <div className="assistant-over-empty">
            <Icon name="note" />
            <strong>No notes yet</strong>
            <p>Say a rule once, and every request follows it. Start from one of these:</p>
            <ul className="assistant-ideas">
              {examples.map((text) => (
                <li key={text}>
                  <button type="button" onClick={() => setWriting({ text })}>
                    {text}
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" className="btn" onClick={() => setWriting({ text: '' })}>
              <Icon name="plus" />
              Write a note
            </button>
          </div>
        )}
        <ul className="assistant-notes">
          {notes.map((note) => (
            <li key={note.id}>
              {writing?.note?.id === note.id ? (
                form
              ) : (
                <>
                  <p>{note.value.text}</p>
                  <footer>
                    <small>{when(new Date(note.value.at).toISOString())}</small>
                    <button
                      type="button"
                      className="toolbar-icon-button"
                      aria-label={`Edit: ${note.value.text}`}
                      title="Edit"
                      onClick={() => setWriting({ note, text: note.value.text })}
                    >
                      <Icon name="edit" />
                    </button>
                    <button
                      type="button"
                      className="toolbar-icon-button"
                      aria-label={`Delete: ${note.value.text}`}
                      title="Delete"
                      onClick={() =>
                        void act(() => dropNote(server, note)).then(
                          (gone) => gone && setDeleted(note.value.text),
                        )
                      }
                    >
                      <Icon name="trash" />
                    </button>
                  </footer>
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
      <div role="status">
        {deleted && (
          <p className="assistant-over-undo">
            <span>Note deleted</span>
            <button type="button" className="text-button" onClick={() => void keep(deleted)}>
              Undo
            </button>
          </p>
        )}
      </div>
    </AssistantOver>
  )
}

function NoteForm({
  note,
  text,
  onKeep,
  onCancel,
}: {
  note?: Note
  text: string
  onKeep: (text: string) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState(text)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (value.trim()) onKeep(value)
      }}
    >
      <textarea
        className="workspace-input"
        rows={3}
        maxLength={NOTE_CHARS}
        aria-label={note ? 'The note' : 'New note'}
        placeholder="Write labels in Portuguese."
        value={value}
        autoFocus
        onChange={(e) => setValue(e.target.value)}
        // As in the message box. A note is one line, so Shift+Enter adds nothing.
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
          e.preventDefault()
          e.currentTarget.form!.requestSubmit()
        }}
      />
      <footer>
        <small>
          {value.length} of {NOTE_CHARS}
        </small>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={!value.trim()}>
          {note ? 'Save' : 'Keep note'}
        </button>
      </footer>
    </form>
  )
}

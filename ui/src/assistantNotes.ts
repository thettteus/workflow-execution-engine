// The notes of a project: what holds in every conversation with the assistant
// (REQ-AUTHOR-15, ADR 0033). The assistant can suggest one. Only a person keeps,
// changes or deletes one.

import { create } from 'zustand'

import { plain } from './assistantHistory'
import { deleteKept, fetchKept, saveKept, type KeptFile } from './liveClient'

export const MOST_NOTES = 20
export const NOTE_CHARS = 300

export type Note = KeptFile<{ text: string; at: number }>

export const useNotes = create<{ server?: string; notes: Note[] }>(() => ({ notes: [] }))

export async function loadNotes(server: string) {
  const notes = await fetchKept<Note['value']>(server, 'notes')
  useNotes.setState({
    server,
    notes: notes
      .filter(({ value }) => typeof value.text === 'string')
      .sort((a, b) => a.value.at - b.value.at),
  })
}

const wordsOf = (text: string) => new Set(plain(text).match(/[\p{L}\p{N}]+/gu))
const turnsAround = new Set(['not', 'no', 'never', 'without', 'except', 'unless', 'nao', 'nunca', 'sem', 'nem', 'exceto'])

/** Whether a rule says nothing that another does not already say. The model writes
 *  the same rule again with its words in another order. One that has a word of its
 *  own is another rule, and so is one without the "not" of the other. */
export function saysNoMore(rule: string, other: string) {
  const [mine, theirs] = [wordsOf(rule), wordsOf(other)]
  return (
    [...mine].every((w) => theirs.has(w)) &&
    ![...theirs].some((w) => turnsAround.has(w) && !mine.has(w))
  )
}

/** Writes a new note, or another text for one that is there. */
export async function keepNote(server: string, text: string, old?: Note) {
  const at = old?.value.at ?? Date.now()
  const id = old?.id ?? `n-${at.toString(36)}`
  try {
    await saveKept(server, 'notes', { id, rev: old?.rev ?? '', value: { text: text.trim(), at } })
  } finally {
    // Also when it was refused: another window may have changed it.
    await loadNotes(server)
  }
}

export async function dropNote(server: string, note: Note) {
  await deleteKept(server, 'notes', note.id)
  await loadNotes(server)
}

/** Reads the notes now, and again each time the person comes back. */
export function connectNotes(server: string) {
  if (!server) return () => {}
  useNotes.setState({ server, notes: [] })
  const read = () => void loadNotes(server).catch(() => {})
  read()
  window.addEventListener('focus', read)
  return () => window.removeEventListener('focus', read)
}

/** What a request says about them. The name is the one the model is told. */
export const notesContext = (notes: Note[]) =>
  notes.length === 0
    ? undefined
    : {
        name: 'Notes of the project',
        content: notes.map(({ value }) => `- ${value.text.replaceAll('\n', ' ')}`).join('\n'),
      }

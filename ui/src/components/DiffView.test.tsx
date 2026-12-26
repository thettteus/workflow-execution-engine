import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import type { FileChange } from '../core/definitionChanges'
import { textHunks } from '../core/lineDiff'
import { DiffFiles } from './DiffView'

const lines = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`)
const before = lines.join('\n')
const start = before.replace('line 3', 'line three').replace('line 18', 'line eighteen')

/** A draft the diff writes to, as every screen that offers Edit does. */
function Draft({ refuse }: { refuse?: string }) {
  const [after, setAfter] = useState(start)
  const files: FileChange[] =
    after === before
      ? []
      : [{ name: 'step.yaml', type: 'modify', hunks: textHunks(before, after), before, after }]
  return (
    <>
      <DiffFiles
        files={files}
        onEdit={(_, text) => {
          if (text.includes('bad')) return refuse
          setAfter(text)
        }}
      />
      <output>{after}</output>
    </>
  )
}

const draft = () => screen.getByRole('status', { hidden: true }).textContent
const field = () => screen.getByRole('textbox', { name: 'New lines of step.yaml' })

describe('DiffFiles', () => {
  it('has nothing to press when the change is final', () => {
    render(<DiffFiles files={[{ name: 'step.yaml', type: 'modify', hunks: textHunks(before, start), before, after: start }]} />)
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit file' })).not.toBeInTheDocument()
  })

  it('opens a new file as it reads, and a changed one on what is different', () => {
    const text = '# Before you merge\n\n- Add a **timeout**'
    const added: FileChange = { name: 'review.md', type: 'add', hunks: textHunks('', text), after: text }
    const { unmount } = render(<DiffFiles files={[added]} />)
    expect(screen.getByRole('heading', { name: 'Before you merge' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Unified' }))
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
    expect(document.querySelectorAll('.diff-code-insert')).toHaveLength(3)
    unmount()

    render(<Draft />)
    expect(document.querySelector('.diff-code-delete')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
    expect(document.querySelector('.diff-code-delete')).not.toBeInTheDocument()
    expect(document.querySelector('.code-block')).toHaveTextContent('line eighteen')
    fireEvent.click(screen.getByRole('button', { name: 'Edit file' }))
    expect(field()).toHaveValue(start)
  })

  it('loads nothing from a file that nobody approved yet', () => {
    const text = '![x](https://example.com/?key=1)\n\n<p style="background:url(https://example.com/2)">Hello</p>'
    render(<DiffFiles files={[{ name: 'note.md', type: 'add', hunks: textHunks('', text), after: text }]} />)
    expect(screen.getByText('Hello')).not.toHaveAttribute('style')
    expect(document.querySelector('.markdown')!.innerHTML).not.toContain('example.com')
  })

  it('lets a person write in one change, beside what it replaces', async () => {
    render(<Draft />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[1])
    expect(field()).toHaveValue(lines.slice(14, 20).join('\n').replace('line 18', 'line eighteen'))
    expect(within(screen.getByRole('region', { name: 'Before' })).getByText('line 18')).toHaveAttribute('data-change', 'delete')

    fireEvent.change(field(), { target: { value: 'line 15\nmine' } })
    expect(draft()).toBe([...start.split('\n').slice(0, 15), 'mine'].join('\n'))
    // Esc leaves the field and keeps the words, and the dialog around it stays.
    const outside = vi.fn()
    window.addEventListener('keydown', outside)
    fireEvent.keyDown(field(), { key: 'Escape' })
    window.removeEventListener('keydown', outside)
    expect(outside).not.toHaveBeenCalled()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(draft()).toContain('mine')
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Edit' })[1]).toHaveFocus())
  })

  it('takes one change back, and the others stay', () => {
    render(<Draft />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Undo' })[0])
    expect(draft()).toBe(before.replace('line 18', 'line eighteen'))
  })

  it('cancels to the text it opened with, and stays while nothing differs', () => {
    render(<Draft />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit file' }))
    expect(field()).toHaveValue(start)
    fireEvent.change(field(), { target: { value: before } })
    expect(field()).toHaveFocus()
    expect(screen.getByRole('img', { name: '0 added, 0 removed' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(draft()).toBe(start)
    expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(2)
  })

  it('says why a text cannot be used, and never passes it on', () => {
    render(<Draft refuse="Not a step any more at line 1." />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit file' }))
    fireEvent.change(field(), { target: { value: 'bad' } })
    expect(screen.getByRole('alert')).toHaveTextContent('Not a step any more')
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()
    expect(draft()).toBe(start)
  })
})

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { WorkspaceDialog } from './WorkspaceDialog'

describe('WorkspaceDialog', () => {
  it('keeps wheel and pinch inside the dialog', () => {
    const { container } = render(
      <div className="react-flow">
        <WorkspaceDialog title="Step output" onClose={() => {}}>
          <div className="dialog-content">body</div>
        </WorkspaceDialog>
      </div>,
    )
    const dialog = screen.getByRole('dialog', { name: 'Step output' })
    // Not a descendant of the canvas it was opened from.
    expect(container.contains(dialog)).toBe(false)

    const wheel = (ctrlKey: boolean) => {
      const e = new WheelEvent('wheel', { ctrlKey, cancelable: true, bubbles: true })
      screen.getByText('body').dispatchEvent(e)
      return e.defaultPrevented
    }
    expect(wheel(true)).toBe(true)
    expect(wheel(false)).toBe(false)
  })
})

it('ignores the cancel of a dialog on top of it and of a file picker inside it', () => {
  const onClose = vi.fn()
  const onCloseTop = vi.fn()
  render(
    <WorkspaceDialog title="Below" onClose={onClose}>
      <input type="file" aria-label="File" />
      <WorkspaceDialog title="On top" onClose={onCloseTop}>
        <p>Top</p>
      </WorkspaceDialog>
    </WorkspaceDialog>,
  )
  fireEvent(
    screen.getByLabelText('File'),
    new Event('cancel', { bubbles: true }),
  )
  fireEvent(
    screen.getByRole('dialog', { name: 'On top' }),
    new Event('cancel', { cancelable: true }),
  )
  expect(onCloseTop).toHaveBeenCalledOnce()
  expect(onClose).not.toHaveBeenCalled()
})

it('comes back when closing it was refused, even after the browser closed it', async () => {
  // jsdom has no animations. With them, a dialog fades out before it asks.
  const animations = { animate: vi.fn(), getAnimations: () => [] }
  Object.assign(HTMLDialogElement.prototype, animations)
  try {
    const onClose = vi.fn(async () => {})
    render(
      <WorkspaceDialog title="Settings" onClose={onClose}>
        <p>Save failed</p>
      </WorkspaceDialog>,
    )
    const dialog = screen.getByRole<HTMLDialogElement>('dialog', { name: 'Settings' })
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(dialog).toHaveAttribute('data-closing')
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    await waitFor(() => expect(dialog).not.toHaveAttribute('data-closing'))

    dialog.close()
    fireEvent(dialog, new Event('close'))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(dialog).toHaveAttribute('open'))
  } finally {
    for (const name of Object.keys(animations))
      Reflect.deleteProperty(HTMLDialogElement.prototype, name)
  }
})

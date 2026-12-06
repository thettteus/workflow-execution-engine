import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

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

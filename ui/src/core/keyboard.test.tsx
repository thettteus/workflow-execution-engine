import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { moveFocus, useEscape } from './keyboard'

function Layer({ active = true, onClose }: { active?: boolean; onClose: () => void }) {
  useEscape(active, onClose)
  return null
}

afterEach(() => window.removeEventListener('keydown', moveFocus))

it('closes the layer that opened last, then the one before it', () => {
  const outer = vi.fn()
  const inner = vi.fn()
  const { rerender } = render(
    <>
      <Layer onClose={outer} />
      <Layer key="inner" active={false} onClose={inner} />
    </>,
  )
  rerender(
    <>
      <Layer onClose={outer} />
      <Layer key="inner" onClose={inner} />
    </>,
  )
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect([inner.mock.calls.length, outer.mock.calls.length]).toEqual([1, 0])
  rerender(<Layer onClose={outer} />)
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect([inner.mock.calls.length, outer.mock.calls.length]).toEqual([1, 1])
})

it('leaves a field first, and leaves an open dialog to close itself', () => {
  const close = vi.fn()
  const { rerender } = render(
    <>
      <Layer onClose={close} />
      <input aria-label="Name" />
    </>,
  )
  const field = screen.getByLabelText('Name')
  field.focus()
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(field).not.toHaveFocus()
  expect(close).not.toHaveBeenCalled()
  rerender(
    <>
      <Layer onClose={close} />
      <dialog open />
    </>,
  )
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(close).not.toHaveBeenCalled()
})

it('goes from case to case, past what a closed case holds', () => {
  window.addEventListener('keydown', moveFocus)
  render(
    <div data-arrows="y">
      <details>
        <summary>First</summary>
        <button>Inside</button>
      </details>
      <details>
        <summary>Second</summary>
      </details>
    </div>,
  )
  screen.getByText('First').focus()
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
  expect(screen.getByText('Second')).toHaveFocus()
})

it('moves focus with the arrows of its direction, Home and End', () => {
  window.addEventListener('keydown', moveFocus)
  render(
    <div data-arrows="x">
      <button>One</button>
      <button disabled>Off</button>
      <button>Two</button>
      <button>Three</button>
    </div>,
  )
  const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key })
  screen.getByText('One').focus()
  press('ArrowRight')
  expect(screen.getByText('Two')).toHaveFocus()
  press('ArrowDown')
  expect(screen.getByText('Two')).toHaveFocus()
  press('End')
  expect(screen.getByText('Three')).toHaveFocus()
  press('ArrowRight')
  expect(screen.getByText('Three')).toHaveFocus()
  press('Home')
  expect(screen.getByText('One')).toHaveFocus()
})

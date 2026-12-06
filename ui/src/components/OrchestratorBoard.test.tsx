import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { OrchestratorBoard } from './OrchestratorBoard'

it('remembers card order for this workspace and can restore the defaults', () => {
  localStorage.clear()
  const cards = [
    { id: 'workflow', title: 'Saved workflows', content: null },
    { id: 'metrics', title: 'Run metrics', content: null },
    { id: 'recent', title: 'Recent runs', content: null },
  ]
  const board = (server: string) => (
    <OrchestratorBoard server={server} cards={cards} actions={null} />
  )
  const titles = () =>
    screen
      .getAllByRole('heading', { level: 2 })
      .map((heading) => heading.textContent)
  const original = render(board('workspace-1'))
  fireEvent.click(screen.getByRole('button', { name: 'Arrange cards' }))
  const group = within(
    screen.getByRole('group', { name: 'Reorder Run metrics' }),
  )
  fireEvent.click(
    group.getByRole('button', { name: 'Move Run metrics earlier' }),
  )
  expect(titles()).toEqual(['Run metrics', 'Saved workflows', 'Recent runs'])
  expect(screen.getByRole('status')).toHaveTextContent(
    'Run metrics moved to position 1 of 3.',
  )
  original.unmount()

  const other = render(board('workspace-2'))
  expect(titles()).toEqual(['Saved workflows', 'Run metrics', 'Recent runs'])
  other.unmount()

  render(board('workspace-1'))
  expect(titles()).toEqual(['Run metrics', 'Saved workflows', 'Recent runs'])
  fireEvent.click(screen.getByRole('button', { name: 'Arrange cards' }))
  fireEvent.click(screen.getByRole('button', { name: 'Reset order' }))
  expect(titles()).toEqual(['Saved workflows', 'Run metrics', 'Recent runs'])
})

it('moves a card when the pointer is released over a different card', () => {
  render(
    <OrchestratorBoard
      server="pointer-test"
      cards={[
        { id: 'workflows', title: 'Saved workflows', content: null },
        { id: 'metrics', title: 'Run metrics', content: null },
      ]}
      actions={null}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Arrange cards' }))
  const target = screen.getByRole('region', { name: 'Saved workflows' })
  const hitTest = Object.getOwnPropertyDescriptor(document, 'elementFromPoint')
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: () => target,
  })
  try {
    const handle = screen.getByTitle('Drag Run metrics')
    fireEvent.pointerDown(handle, {
      pointerId: 1,
      isPrimary: true,
      clientX: 180,
      clientY: 10,
    })
    fireEvent.pointerMove(target, { pointerId: 1, clientX: 30, clientY: 10 })
    expect(target).toHaveAttribute('data-drop-target', 'true')
    fireEvent.pointerUp(target, { pointerId: 1, clientX: 30, clientY: 10 })
    expect(target).toHaveAttribute('data-drop-target', 'false')
    expect(screen.getAllByRole('heading', { level: 2 })[0]).toHaveTextContent(
      'Run metrics',
    )
  } finally {
    if (hitTest) Object.defineProperty(document, 'elementFromPoint', hitTest)
    else Reflect.deleteProperty(document, 'elementFromPoint')
  }
})

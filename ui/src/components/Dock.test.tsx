import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { Dock } from './Dock'

it('moves between views and reaches the workspace controls', () => {
  const calls = {
    onViewChange: vi.fn(),
    onOpenPalette: vi.fn(),
    onOpenSettings: vi.fn(),
    onOpenHelp: vi.fn(),
    onToggleTheme: vi.fn(),
  }
  render(<Dock view="workflow" theme="dark" {...calls} />)

  const nav = within(
    screen.getByRole('navigation', { name: 'Workspace views' }),
  )
  expect(nav.getAllByRole('button').map((item) => item.getAttribute('aria-label'))).toEqual([
    'Editor',
    'Orchestrator',
    'Evaluations',
    'Datasets',
    'Docs',
  ])
  expect(
    nav.getByRole('button', { name: 'Editor', pressed: true }),
  ).toBeInTheDocument()
  fireEvent.click(nav.getByRole('button', { name: 'Orchestrator' }))
  expect(calls.onViewChange).toHaveBeenCalledWith('orchestrator')

  for (const [name, call] of [
    ['Commands', calls.onOpenPalette],
    ['Settings', calls.onOpenSettings],
    ['Help', calls.onOpenHelp],
    ['Switch to light theme', calls.onToggleTheme],
  ] as const) {
    fireEvent.click(screen.getByRole('button', { name }))
    expect(call).toHaveBeenCalledOnce()
  }
})

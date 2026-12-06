import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { DocsView } from './DocsView'

describe('DocsView', () => {
  it('shows the CLI reference with its sections and moves to the SDK', () => {
    render(<DocsView />)
    expect(
      screen.getByRole('heading', { level: 1, name: 'CLI Reference' }),
    ).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Docs pages' })
    expect(
      within(nav).getByRole('button', { name: 'wee run <workflow.yaml>' }),
    ).toBeInTheDocument()

    fireEvent.click(within(nav).getByRole('button', { name: 'Go SDK' }))
    expect(
      screen.getByRole('heading', { level: 1, name: 'SDK Reference' }),
    ).toBeInTheDocument()

    // A link to the other reference page stays in the view.
    fireEvent.click(screen.getByRole('link', { name: 'cli-reference.md' }))
    expect(
      screen.getByRole('heading', { level: 1, name: 'CLI Reference' }),
    ).toBeInTheDocument()
  })
})

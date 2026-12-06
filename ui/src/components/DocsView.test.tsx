import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { DocsView } from './DocsView'

describe('DocsView', () => {
  it('shows every page in one scroll, starting with what wee is', () => {
    render(<DocsView />)
    expect(
      screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent),
    ).toEqual(['What is wee', 'CLI Reference', 'SDK Reference'])
    const pages = screen.getByRole('navigation', { name: 'Docs pages' })
    expect(
      within(pages)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['What is wee', 'CLI', 'Go SDK'])
    expect(
      within(pages).getByRole('button', { name: 'What is wee' }),
    ).toHaveAttribute('aria-current', 'page')
  })

  it('jumps to a page from the page list or a link and lists its sections', () => {
    render(<DocsView />)
    fireEvent.click(screen.getByRole('link', { name: 'CLI reference' }))
    const pages = screen.getByRole('navigation', { name: 'Docs pages' })
    expect(within(pages).getByRole('button', { name: 'CLI' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    const sections = screen.getByRole('navigation', { name: 'On this page' })
    expect(
      within(sections).getByRole('button', { name: 'wee run <workflow.yaml>' }),
    ).toBeInTheDocument()

    fireEvent.click(within(pages).getByRole('button', { name: 'Go SDK' }))
    expect(
      within(
        screen.getByRole('navigation', { name: 'On this page' }),
      ).getByRole('button', { name: 'Run on a local model' }),
    ).toBeInTheDocument()
  })
})

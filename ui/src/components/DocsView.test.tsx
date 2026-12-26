import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { detailOf } from '../browserHistory'
import { useKeptValues } from '../kept'
import { DocsView } from './DocsView'

const pages = () => screen.getByRole('navigation', { name: 'Docs pages' })
const title = () => screen.getByRole('heading', { level: 1 }).textContent

describe('DocsView', () => {
  it('opens on what wee is, with every page and the sections of this one listed', () => {
    render(<DocsView />)
    expect(title()).toBe('What is wee')
    for (const name of ['What is wee', 'CLI', 'Go SDK'])
      expect(within(pages()).getByRole('button', { name })).toBeInTheDocument()
    expect(
      within(pages()).getByRole('button', { name: 'What is wee' }),
    ).toHaveAttribute('aria-current', 'page')
    expect(
      within(
        within(pages()).getByRole('list', { name: 'Sections of What is wee' }),
      ).getByRole('button', { name: 'Three ways to work' }),
    ).toBeInTheDocument()
  })

  it('moves between pages from the list, a link in the text and the end of a page', () => {
    render(<DocsView />)
    fireEvent.click(
      screen.getByRole('link', { name: 'Review examples and freeze a dataset' }),
    )
    expect(title()).toBe('CLI Reference')
    expect(
      within(pages()).getByRole('button', { name: 'wee dataset' }),
    ).toHaveAttribute('aria-current', 'location')

    fireEvent.click(screen.getByRole('button', { name: /^Next: Go SDK/ }))
    expect(title()).toBe('SDK Reference')
    expect(screen.queryByRole('button', { name: /^Next:/ })).not.toBeInTheDocument()

    fireEvent.click(within(pages()).getByRole('button', { name: 'What is wee' }))
    expect(title()).toBe('What is wee')
  })

  it('searches every page and opens the section found', () => {
    render(<DocsView />)
    const search = screen.getByRole('searchbox', { name: 'Search docs' })
    fireEvent.change(search, { target: { value: 'wee replay' } })
    fireEvent.submit(search)
    expect(title()).toBe('CLI Reference')
    expect(
      within(pages()).getByRole('button', { name: 'wee replay' }),
    ).toHaveAttribute('aria-current', 'location')

    fireEvent.change(search, { target: { value: 'zzz' } })
    expect(screen.getByRole('status')).toHaveTextContent('Nothing about “zzz”.')
  })

  it('does not count a section of the page on screen as another place to go back to', () => {
    render(<DocsView />)
    const sections = within(screen.getByRole('list', { name: /^Sections of/ }))
    fireEvent.click(sections.getAllByRole('button')[1])
    expect(useKeptValues.getState()[detailOf('docs')]).toBeUndefined()
    fireEvent.click(screen.getByRole('button', { name: 'CLI' }))
    expect(useKeptValues.getState()[detailOf('docs')]).toBe('cli')
  })
})

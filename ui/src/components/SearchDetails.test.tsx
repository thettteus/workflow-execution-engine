import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { WFEvent } from '../core/live'
import { searchOf, type SearchRecord } from '../core/searchRecord'
import { SearchDetails } from './SearchDetails'

const search: SearchRecord = {
  passages: 40,
  models: [
    { use: 'meaning', model: 'local-omlx:mlx/small-embedding', requests: 2, texts: 41, saved: 12, durationMs: 1500 },
    { use: 'order', model: 'local-omlx:small-reranker', requests: 1, texts: 20, durationMs: 800 },
  ],
  given: [
    { place: 'docs/limits.md:5-9', under: 'Limits > Rate', by: ['section', 'words', 'meaning'], score: 0.914 },
    { place: 'docs/billing.md:1-4', under: '', by: ['words'], score: 0.2 },
  ],
}

describe('SearchDetails (REQ-UI-73)', () => {
  it('names each model it called, and says why each passage is there', () => {
    render(<SearchDetails search={search} />)
    expect(screen.getByText('small-embedding, small-reranker')).toBeInTheDocument()
    expect(screen.getByText('local-omlx:mlx/small-embedding')).toBeInTheDocument()
    expect(screen.getByText(/2 requests · 41 texts · 12 kept from an earlier search/)).toBeInTheDocument()
    expect(screen.getByText('2 of 40 passages')).toBeInTheDocument()
    const [first, second] = within(screen.getByRole('list', { name: 'Passages, the best first' })).getAllByRole('listitem')
    expect(first).toHaveTextContent('Limits > Ratedocs/limits.md:5-9Chosen sectionWordsMeaning0.91')
    expect(second).toHaveTextContent('docs/billing.md:1-4docs/billing.md:1-4Words0.20')
  })

  it('says that a search by words called no model, and has no numbers to show', () => {
    render(<SearchDetails search={{ passages: 1, given: [{ place: 'a.md:1-2', under: 'A', by: ['words'] }] }} />)
    expect(screen.getByText('Words only')).toBeInTheDocument()
    expect(screen.getByText('It compared words, and called no model.')).toBeInTheDocument()
    expect(screen.getByRole('listitem')).toHaveTextContent('Aa.md:1-2Words')
  })

  it('says when nothing was found', () => {
    render(<SearchDetails search={{ passages: 3, given: null }} />)
    expect(screen.getByText('No passage was given.')).toBeInTheDocument()
  })
})

describe('searchOf', () => {
  it('reads the last search of a step', () => {
    const result = (nodeId: string, record?: unknown) => ({ nodeId, type: 'ToolResult', payload: { record } }) as unknown as WFEvent
    const events = [result('find', { search: { passages: 1 } }), result('find', { search }), result('write')]
    expect(searchOf(events, 'find')).toBe(search)
    expect(searchOf(events, 'write')).toBeUndefined()
  })
})

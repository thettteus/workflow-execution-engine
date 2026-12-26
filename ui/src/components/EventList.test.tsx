import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { WFEvent } from '../core/live'
import { EventList } from './EventList'

const events: WFEvent[] = [
  {
    type: 'ExecutionStarted',
    timestamp: '2026-01-01T00:00:00Z',
    executionId: 'x',
    prevHash: '',
    payload: { workflow: 'wf' },
  },
  {
    type: 'WorkerStarted',
    timestamp: '2026-01-01T00:00:01Z',
    executionId: 'x',
    nodeId: 'a',
    prevHash: '',
  },
  {
    type: 'WorkerFinished',
    timestamp: '2026-01-01T00:00:02Z',
    executionId: 'x',
    nodeId: 'a',
    prevHash: '',
    payload: { costUsd: 0.01 },
  },
  {
    type: 'WorkerStarted',
    timestamp: '2026-01-01T00:00:01Z',
    executionId: 'x',
    nodeId: 'b',
    prevHash: '',
  },
]

function rowTypeSpans(text: string) {
  return screen.getAllByText(text, { selector: 'span' })
}

describe('EventList', () => {
  it('names both models on a ModelEscalated row', () => {
    const escalated: WFEvent = {
      type: 'ModelEscalated',
      timestamp: '2026-01-01T00:00:03Z',
      executionId: 'x',
      nodeId: 'a',
      prevHash: '',
      payload: {
        from: { provider: 'openai', model: 'gpt-4o-mini' },
        to: { provider: 'openai', model: 'gpt-4.1' },
      },
    }
    render(<EventList events={[escalated]} />)
    expect(screen.getByText('gpt-4o-mini → gpt-4.1')).toBeInTheDocument()
  })

  it('lists every event', () => {
    render(<EventList events={events} />)
    expect(rowTypeSpans('WorkerStarted')).toHaveLength(2)
  })

  it('expands a row to show its raw payload on click', () => {
    render(<EventList events={events} />)
    expect(screen.queryByText(/"costUsd": 0.01/)).not.toBeInTheDocument()
    fireEvent.click(rowTypeSpans('WorkerFinished')[0])
    expect(screen.getByText(/"costUsd": 0.01/)).toBeInTheDocument()
  })

  it('shows the start of a folded payload and how many lines it has', () => {
    render(<EventList events={events} />)
    const row = screen.getByRole('button', { name: /WorkerFinished/ })
    expect(row).toHaveAttribute('aria-expanded', 'false')
    expect(within(row).getByText('{"costUsd":0.01}')).toBeInTheDocument()
    expect(within(row).getByText('3 lines')).toBeInTheDocument()
    // Nothing to open: no mark that says there is.
    const empty = screen.getAllByRole('button', { name: /WorkerStarted/ })[0]
    expect(empty).toBeDisabled()
    expect(empty).not.toHaveAttribute('aria-expanded')
    expect(empty.querySelector('.icon')).toBeNull()
  })

  it('counts and draws the changes of a result that is a diff', () => {
    const body = '--- a/x.txt\n+++ b/x.txt\n@@ -1 +1,2 @@\n-a\n+b\n+c\n'
    render(
      <EventList
        events={[
          { ...events[2], type: 'ToolResult', payload: { output: { body } } },
        ]}
      />,
    )
    const row = screen.getByRole('button', { name: /ToolResult/ })
    expect(
      within(row).getByRole('img', { name: '2 added, 1 removed' }),
    ).toBeInTheDocument()
    fireEvent.click(row)
    expect(screen.getByText('x.txt')).toBeInTheDocument()
    expect(screen.getByText(/"body": "\(the changes above\)"/)).toBeInTheDocument()
  })

  it('shows retries in a row as one line that holds them all', () => {
    const retry = (attempt: number): WFEvent => ({
      ...events[1],
      type: 'Retry',
      payload: { attempt },
    })
    render(
      <EventList events={[events[1], retry(1), retry(2), retry(3), events[2], retry(4)]} />,
    )
    const rows = screen.getAllByRole('button')
    expect(rows).toHaveLength(4)
    expect(within(rows[1]).getByText('×3')).toBeInTheDocument()
    expect(within(rows[3]).queryByText(/×/)).not.toBeInTheDocument()
    fireEvent.click(rows[1])
    expect(screen.getByText(/"attempt": 1/)).toHaveTextContent('"attempt": 3')
  })
})

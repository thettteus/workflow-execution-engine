import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { Audit } from '../core/audit'
import { MetricsPanel } from './MetricsPanel'

const audit: Audit = {
  executionId: 'exec-1',
  workflow: {
    id: 'wf',
    version: '1.0.0',
    nodes: [{ id: 'review', worker: 'reviewer@1.0.0' }],
    edges: [],
    budget: {
      maxCostUsd: 0,
      maxTokens: 0,
      maxDurationMs: 0,
      maxRetriesPerNode: 0,
    },
  },
  budget: {
    maxCostUsd: 0,
    maxTokens: 0,
    maxDurationMs: 0,
    maxRetriesPerNode: 0,
  },
  events: [
    {
      type: 'ExecutionStarted',
      timestamp: '2026-01-01T00:00:00.000Z',
      executionId: 'exec-1',
      prevHash: '',
    },
    {
      type: 'WorkerStarted',
      timestamp: '2026-01-01T00:00:00.000Z',
      executionId: 'exec-1',
      nodeId: 'review',
      prevHash: '',
    },
    {
      type: 'WorkerFinished',
      timestamp: '2026-01-01T00:00:02.000Z',
      executionId: 'exec-1',
      nodeId: 'review',
      prevHash: '',
    },
    {
      type: 'ExecutionFinished',
      timestamp: '2026-01-01T00:00:02.000Z',
      executionId: 'exec-1',
      prevHash: '',
    },
  ],
  nodes: {
    review: {
      state: 'succeeded',
      hash: 'h1',
      type: 'json',
      costUsd: 0.02,
      tokens: 500,
    },
  },
  spentCostUsd: 0.02,
  spentTokens: 500,
  state: 'succeeded',
}

describe('MetricsPanel', () => {
  it('shows a placeholder before any execution has loaded', () => {
    render(<MetricsPanel audit={null} />)
    expect(
      screen.getByText('Metrics appear here once a run starts.'),
    ).toBeInTheDocument()
  })

  it('leads with cost, time, tokens and reuse, then lists every step', () => {
    render(<MetricsPanel audit={audit} />)
    const figures = ['AI cost', 'Time', 'Tokens', 'Reused from cache'].map(
      (name) =>
        screen.getAllByText(name, { selector: 'dt' })[0].nextSibling?.textContent,
    )
    expect(figures).toEqual(['$0.0200', '2s', '500', '0%'])
    expect(
      screen.getByRole('region', { name: 'AI cost by step' }),
    ).toHaveTextContent('Review$0.0200')
    expect(screen.getByRole('region', { name: 'Time by step' })).toHaveTextContent(
      'Review2s',
    )
    expect(
      screen.getByRole('region', { name: 'Problems along the way' }),
    ).toHaveTextContent('Retries0Outputs in the wrong format0Failed steps0')
    const row = screen.getByRole('row', { name: /^review/ })
    expect(
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['Succeeded', '$0.0200', '500', '2s', '0', '0', 'Yes', '0 steps'])
  })

  it('keeps tool steps out of AI cost while retaining their row', () => {
    render(
      <MetricsPanel
        audit={{
          ...audit,
          workflow: {
            ...audit.workflow,
            nodes: [
              ...audit.workflow.nodes,
              { id: 'read-file', tool: { toolName: 'filesystem', input: {} } },
            ],
          },
          nodes: {
            ...audit.nodes,
            'read-file': { state: 'succeeded', costUsd: 0, tokens: 0 },
          },
        }}
      />,
    )
    expect(
      screen.getByRole('region', { name: 'AI cost by step' }),
    ).not.toHaveTextContent('Read File')
    const row = screen.getByRole('row', { name: /^read-file/ })
    const usage = within(row).getAllByRole('cell').slice(1, 3)
    expect(usage.map((cell) => cell.textContent)).toEqual(['—', '—'])
  })
})

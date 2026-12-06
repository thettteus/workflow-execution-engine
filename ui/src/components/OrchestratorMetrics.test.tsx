import { render, screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { ExecutionSummary } from '../core/audit'
import { OrchestratorMetrics } from './OrchestratorMetrics'

it('combines recorded weekly usage with current runs across all dates', () => {
  const old = new Date()
  old.setDate(old.getDate() - 8)
  const today = new Date().toISOString()
  function run(
    id: string,
    state: string,
    startedAt: string,
    spentTokens: number,
    spentCostUsd: number,
  ): ExecutionSummary {
    return {
      id,
      state,
      startedAt,
      spentTokens,
      spentCostUsd,
      workflow: 'review',
      version: '1.0.0',
      durationMs: 0,
    }
  }
  render(
    <OrchestratorMetrics
      loading={false}
      error={null}
      runs={[
        run('success', 'succeeded', today, 200, 0.25),
        run('failed', 'failed', today, 100, 0.25),
        run('running', 'running', today, 0, 0),
        run('paused', 'paused', old.toISOString(), 900, 1),
      ]}
    />,
  )
  const active = within(screen.getByLabelText('Current runs'))
  const totals = within(screen.getByLabelText('Totals for the last seven days'))
  expect(
    active.getAllByRole('definition').map((item) => item.textContent),
  ).toEqual(['1', '1'])
  expect(
    totals.getAllByRole('definition').map((item) => item.textContent),
  ).toEqual(['3', '1', '300', '$0.50'])
  expect(
    screen.getByRole('list', { name: 'Runs started per day' }),
  ).toBeInTheDocument()
})

import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { ExecutionSummary } from '../core/audit'
import { OrchestratorMetrics } from './OrchestratorMetrics'

function run(
  id: string,
  state: string,
  extra: Partial<ExecutionSummary> = {},
): ExecutionSummary {
  return {
    id,
    state,
    startedAt: '2026-01-05T10:00:00Z',
    spentTokens: 0,
    spentCostUsd: 0,
    workflow: 'review',
    version: '1.0.0',
    durationMs: 0,
    ...extra,
  }
}

function show(runs: ExecutionSummary[], onOpenRun = vi.fn()) {
  render(
    <OrchestratorMetrics
      runs={runs}
      loading={false}
      error={null}
      titleOf={(item) => item.workflow}
      onOpenRun={onOpenRun}
    />,
  )
  return onOpenRun
}

const texts = (elements: HTMLElement[]) =>
  elements.map((element) => element.textContent)
const items = (list: HTMLElement) =>
  texts(within(list).getAllByRole('listitem'))
const reasons = () => items(screen.getByRole('list', { name: 'Why runs fail' }))
const flow = () => screen.getByRole('group', { name: /by workflow, result/ })
const tiles = () =>
  screen
    .getAllByRole('heading', { level: 4 })
    .filter((heading) => heading.textContent !== 'Why runs fail')

const runs = [
  run('live', 'running'),
  run('held', 'paused'),
  run('new', 'succeeded', {
    aiMs: 60_000,
    waitMs: 5_000,
    spentCostUsd: 0.5,
    stepCostUsd: { 'write-fix': 0.4, check: 0.1 },
  }),
  run('bad', 'failed', {
    aiMs: 1_000,
    spentCostUsd: 0.25,
    stepCostUsd: { 'write-fix': 0.25 },
    failedStep: 'push-fix',
    failureReason: 'Missing input',
  }),
  run('other', 'failed', {
    workflow: 'triage',
    toolMs: 2_000,
    failureReason: 'File not found',
  }),
]

it('follows runs from workflow to result and cause, then what they cost', () => {
  const onOpenRun = show(runs)
  expect(
    screen.getByRole('heading', { name: '1 of the last 3 runs succeeded' }),
  ).toBeInTheDocument()
  expect(
    screen.getByText(
      'The 2 that failed used 33% of the money and 5% of the working time.',
    ),
  ).toBeInTheDocument()
  expect(screen.getByText('1 running')).toBeInTheDocument()
  expect(screen.getByText('1 waiting for approval')).toBeInTheDocument()

  for (const node of [
    '3 runs',
    '2 review',
    '1 triage',
    '1 Succeeded',
    '2 Failed',
    '1 Missing input',
    '1 File not found',
  ])
    expect(flow()).toHaveTextContent(node)
  expect(reasons()).toEqual(['File not found1', 'Missing input1'])

  const spend = screen.getByRole('region', { name: 'AI spend' })
  expect(spend).toHaveTextContent('$0.75 per successful run')
  expect(
    items(
      within(screen.getByRole('region', { name: 'AI spend by step' })).getByRole(
        'list',
      ),
    ),
  ).toEqual(['Write Fix$0.65', 'Check$0.10'])
  expect(
    items(
      within(screen.getByRole('region', { name: 'Time' })).getAllByRole('list')[0],
    ),
  ).toEqual(['AI steps1m 1s · 90%', 'Tools2s · 3%', 'Waiting for approval5s · 7%'])

  // Oldest first, and each bar says what happened and opens its run.
  const bars = within(
    screen.getByRole('list', { name: 'Runs of review, oldest first' }),
  ).getAllByRole('button')
  expect(bars).toHaveLength(2)
  expect(bars[0]).toHaveAccessibleName(
    /^review\. Failed at Push Fix: Missing input\. 1s, \$0\.25\./,
  )
  fireEvent.click(bars[0])
  expect(onOpenRun).toHaveBeenCalledWith('bad')
})

it('measures the same flow in runs, money or time', () => {
  show(runs)
  fireEvent.click(screen.getByRole('button', { name: 'AI spend' }))
  expect(flow()).toHaveTextContent('$0.75 AI spend')
  expect(flow()).toHaveTextContent('$0.25 Failed')
  expect(flow()).not.toHaveTextContent('triage')
  fireEvent.click(screen.getByRole('button', { name: 'Working time' }))
  expect(flow()).toHaveTextContent('1m 3s working time')
  expect(flow()).toHaveTextContent('2s triage')
})

it('narrows the numbers to one workflow and back, keeping the whole flow', () => {
  show(runs)
  fireEvent.click(within(flow()).getByRole('button', { name: '2 review' }))
  expect(
    screen.getByRole('heading', { name: '1 of the last 2 runs succeeded' }),
  ).toBeInTheDocument()
  expect(flow()).toHaveTextContent('1 triage')
  expect(tiles()).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: 'Show every workflow' }))
  expect(
    screen.getByRole('heading', { name: '1 of the last 3 runs succeeded' }),
  ).toBeInTheDocument()
})

it('folds small reasons and extra workflows, and keeps to the last 30 runs', () => {
  show(
    Array.from({ length: 40 }, (_, index) =>
      run(`r${index}`, 'failed', {
        failureReason: `Reason ${index % 8}`,
        workflow: `flow-${index % 8}`,
      }),
    ),
  )
  expect(
    screen.getByRole('heading', { name: '0 of the last 30 runs succeeded' }),
  ).toBeInTheDocument()
  expect(reasons()).toHaveLength(6)
  expect(reasons()[5]).toBe('Other reasons10')
  expect(flow()).toHaveTextContent('10 Other workflows')
  expect(tiles()).toHaveLength(6)
  fireEvent.click(screen.getByRole('button', { name: 'Show 2 more' }))
  expect(tiles()).toHaveLength(8)
})

it('explains itself before the first run', () => {
  show([])
  expect(screen.getByText('No runs yet')).toBeInTheDocument()
})

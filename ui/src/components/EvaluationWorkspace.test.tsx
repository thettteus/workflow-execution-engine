import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import {
  parseEvaluationReport,
  scoreModel,
  simulatePolicy,
  type EvaluationReport,
} from '../core/evaluationReport'
import { EvaluationWorkspace } from './EvaluationWorkspace'

const digest = 'f'.repeat(64)

const report: EvaluationReport = {
  schemaVersion: 1,
  experimentId: 'test-fixture-v1',
  task: 'Review finding triage',
  rubricVersion: 'triage-v1',
  source: 'fixture',
  cacheMode: 'off',
  models: [
    { id: 'base', name: 'Base model', ref: 'small@base', kind: 'base' },
    {
      id: 'adapter',
      name: 'Fine-tuned model',
      ref: 'small@adapter',
      kind: 'adapter',
      adapterDigest: digest,
    },
  ],
  cases: [
    {
      id: 'case-1',
      group: 'group-1',
      cohort: 'normal',
      expected: 'A',
      finding: 'Null guard is missing.',
      diffHunk: '@@ -7,2 +7,2 @@\n func f() {\n-old()\n+new()',
      trace: {
        executionId: 'exec-fixture',
        nodeId: 'review-triage',
        attempt: 1,
        artifactSha256: digest,
      },
      annotation: {
        source: 'fixture',
        reason: 'The null branch is exercised by the fixture.',
      },
      results: [
        {
          modelId: 'base',
          status: 'ok',
          label: 'B',
          costUsd: 0.01,
          latencyMs: 23,
        },
        {
          modelId: 'adapter',
          status: 'ok',
          label: 'A',
          costUsd: 0,
          latencyMs: 15,
          score: 0.9,
        },
      ],
    },
    {
      id: 'case-2',
      group: 'group-2',
      cohort: 'shifted',
      expected: 'C',
      results: [
        { modelId: 'base', status: 'skipped' },
        {
          modelId: 'adapter',
          status: 'ok',
          label: 'C',
          costUsd: 0,
          latencyMs: 16,
          score: 0.99,
        },
      ],
    },
  ],
  dataset: {
    id: 'dataset-v1',
    digest,
    splits: { train: 10, validation: 3, test: 2 },
    groupOverlap: 0,
    testFrozen: true,
  },
  training: {
    modelId: 'adapter',
    checkpointStep: 10,
    samples: [{ step: 10, trainLoss: 0.7, validationLoss: 0.8 }],
  },
  routing: {
    candidateId: 'adapter',
    fallbackId: 'base',
    scoreKind: 'raw',
    validationThreshold: 0.8,
  },
}

function importReport(data: unknown) {
  const contents = JSON.stringify(data)
  const file = Object.assign(
    new File([contents], 'report.json', { type: 'application/json' }),
    {
      text: async () => contents,
    },
  )
  fireEvent.change(screen.getByTestId('evaluation-report-input'), {
    target: { files: [file] },
  })
}

describe('Evaluation workspace (REQ-UI-25)', () => {
  it('opens real report values, drills into the matrix and opens the source execution', async () => {
    const open = vi.fn(async () => true)
    render(<EvaluationWorkspace visible onOpenSourceRun={open} />)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    importReport(report)
    expect(await screen.findByText('2 labeled cases · Fixture data')).toBeInTheDocument()
    expect(
      await screen.findByRole('heading', { name: 'Evaluations' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: '1 improved' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: '1 unpaired' }),
    ).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Fine-tuned model: expected A, observed A, 1 cases',
      }),
    )
    expect(
      screen.queryByRole('button', { name: 'case-2' }),
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'case-1' }))
    const inspector = screen.getByRole('complementary', { name: 'case-1' })
    expect(
      within(inspector).getByText('Null guard is missing.'),
    ).toBeInTheDocument()
    // The recorded lines read as a diff, with the numbers they have in the file.
    const removed = inspector.querySelector('.diff-code-delete')!
    expect(removed).toHaveTextContent('old()')
    expect(removed.closest('tr')).toHaveTextContent('8')
    fireEvent.click(
      within(inspector).getByRole('button', { name: 'Open source execution' }),
    )
    expect(open).toHaveBeenCalledWith('exec-fixture')
  })

  it('shows reported dataset checks, training loss, and selective coverage', async () => {
    render(<EvaluationWorkspace visible onOpenSourceRun={async () => false} />)
    importReport(report)
    fireEvent.click(await screen.findByRole('button', { name: 'Dataset' }))
    expect(screen.getByRole('heading', { name: 'Ground truth' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Approve 1' }))
    expect(screen.queryByText('case-2')).not.toBeInTheDocument()
    expect(screen.getByText('1 of 2 cases')).toBeInTheDocument()
    expect(screen.getByText('The null branch is exercised by the fixture.')).toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search cases' }), {
      target: { value: 'something absent' },
    })
    expect(screen.getByText('No cases match these filters.')).toBeInTheDocument()
    expect(screen.getByText('dataset-v1')).toBeInTheDocument()
    expect(
      screen.getByText('Duplicate inputs').nextElementSibling,
    ).toHaveTextContent('Not checked')
    fireEvent.click(screen.getByRole('button', { name: 'Training' }))
    expect(
      screen.getByRole('img', {
        name: 'Recorded training and validation loss by step',
      }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Routing' }))
    expect(
      screen.getByText('Handled locally').nextElementSibling,
    ).toHaveTextContent('1 / 2 (50%)')
    fireEvent.change(screen.getByRole('slider', { name: /Score threshold/ }), {
      target: { value: '0.95' },
    })
    expect(
      screen.getByText('Handled locally').nextElementSibling,
    ).toHaveTextContent('0 / 2 (0%)')
    expect(
      screen.getByText('Inference spend avoided').nextElementSibling,
    ).toHaveTextContent('Incomplete cost observations')
  })

  it('rejects incompatible reports and preserves the currently open report', async () => {
    render(<EvaluationWorkspace visible onOpenSourceRun={async () => false} />)
    importReport(report)
    expect(await screen.findByText('2 labeled cases · Fixture data')).toBeInTheDocument()
    importReport({ ...report, schemaVersion: 2 })
    expect(await screen.findByRole('alert')).toHaveTextContent('/schemaVersion')
    expect(screen.getByText('2 labeled cases · Fixture data')).toBeInTheDocument()
  })

  it('keeps missing results in the denominator and sends C to fallback regardless of score', () => {
    expect(parseEvaluationReport(JSON.stringify(report))).toEqual(report)
    expect(scoreModel(report.cases, 'base')).toMatchObject({
      total: 2,
      attempted: 1,
      correct: 0,
      p95: 23,
    })
    expect(simulatePolicy(report.cases, 'adapter', 'base', 0.8)).toMatchObject({
      scored: 2,
      accepted: 1,
      fallback: 1,
      missedActionable: 0,
      cost: undefined,
    })
  })
})

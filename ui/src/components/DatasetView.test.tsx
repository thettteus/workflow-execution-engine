import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as liveClient from '../liveClient'
import type { DatasetExample, DatasetVersion } from '../liveClient'
import { useLive } from '../liveStore'
import { DatasetView } from './DatasetView'
import { when } from './eval/shared'

const base = 'http://127.0.0.1:7676'
const b64 = (text: string) => btoa(text)

const example: DatasetExample = {
  id: 'a'.repeat(64),
  executionId: 'pr-00',
  node: 'review',
  worker: 'reviewer@1.0.0',
  provider: 'openai',
  model: 'gpt-4.1',
  inputHashes: ['i'.repeat(64)],
  outputHash: 'o'.repeat(64),
  startedAt: '2026-12-01T00:00:00Z',
  group: 'pr-00',
  duplicates: [{ executionId: 'pr-03', node: 'review' }],
  inputContent: [b64('--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new\n')],
  outputContent: b64('{"verdict":"approve"}'),
}

const version: DatasetVersion = {
  datasetId: 'reviews',
  version: 1,
  worker: 'reviewer@1.0.0',
  ratios: { validation: 0, test: 0.5 },
  createdAt: '2026-12-20T10:00:00Z',
  rows: [
    {
      exampleId: example.id,
      executionId: 'pr-00',
      node: 'review',
      group: 'pr-00',
      split: 'test',
      provider: 'openai',
      model: 'gpt-4.1',
      reviewDecision: 'approve',
    },
  ],
  duplicates: [],
  excluded: { rejected: 1, unreviewed: 2 },
  digest: 'd'.repeat(64),
}

function setup(versions: DatasetVersion[] = []) {
  vi.spyOn(liveClient, 'fetchDatasets').mockResolvedValue([
    { id: 'reviews', worker: 'reviewer@1.0.0' },
  ])
  vi.spyOn(liveClient, 'fetchDatasetExamples').mockResolvedValue([example])
  vi.spyOn(liveClient, 'fetchDatasetVersions').mockResolvedValue(versions)
  const onOpenSourceRun = vi.fn().mockResolvedValue(true)
  render(<DatasetView visible onOpenSourceRun={onOpenSourceRun} />)
  return { onOpenSourceRun }
}

describe('DatasetView', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useLive.setState({ serverUrl: base })
  })

  it('shows an example readably, with its provenance', async () => {
    const { onOpenSourceRun } = setup()
    const card = await screen.findByRole('article', {
      name: /Example aaaaaaaaaaaa/,
    })
    expect(within(card).getByText('Not reviewed')).toBeInTheDocument()
    expect(within(card).getByText('openai:gpt-4.1')).toBeInTheDocument()
    expect(within(card).getByText('Seen 1 more times')).toBeInTheDocument()
    expect(
      within(card).getByRole('img', { name: '1 added, 1 removed' }),
    ).toBeInTheDocument()
    // The output reads by its fields, not as raw JSON.
    expect(within(card).getByText('verdict')).toBeInTheDocument()
    expect(
      within(card).queryByText('{"verdict":"approve"}'),
    ).not.toBeInTheDocument()
    fireEvent.click(
      within(card).getByRole('button', { name: 'Open source run pr-00' }),
    )
    expect(onOpenSourceRun).toHaveBeenCalledWith('pr-00')
  })

  it('approves, and corrects with a reason and an edited output', async () => {
    setup()
    const review = vi
      .spyOn(liveClient, 'reviewDatasetExample')
      .mockResolvedValue({
        exampleId: example.id,
        decision: 'approve',
        at: '2026-12-20T10:00:00Z',
      })
    const card = await screen.findByRole('article', { name: /Example/ })
    fireEvent.click(within(card).getByRole('button', { name: 'Approve' }))
    await waitFor(() =>
      expect(review).toHaveBeenCalledWith(base, 'reviews', example.id, {
        decision: 'approve',
        reason: undefined,
        corrected: undefined,
      }),
    )

    fireEvent.click(within(card).getByRole('button', { name: 'Correct' }))
    const output = within(card).getByLabelText('Corrected output')
    expect(output).toHaveValue('{\n  "verdict": "approve"\n}')
    fireEvent.change(output, {
      target: { value: '{"verdict":"request-changes"}' },
    })
    fireEvent.change(within(card).getByLabelText('Reason'), {
      target: { value: 'missed a defect' },
    })
    fireEvent.click(
      within(card).getByRole('button', { name: 'Save correction' }),
    )
    await waitFor(() =>
      expect(review).toHaveBeenLastCalledWith(base, 'reviews', example.id, {
        decision: 'correct',
        reason: 'missed a defect',
        corrected: '{"verdict":"request-changes"}',
      }),
    )
  })

  it('shows a rejected review as an error and keeps the form open', async () => {
    setup()
    vi.spyOn(liveClient, 'reviewDatasetExample').mockRejectedValue(
      new Error('a reason is required to reject an example'),
    )
    const card = await screen.findByRole('article', { name: /Example/ })
    fireEvent.click(within(card).getByRole('button', { name: 'Reject' }))
    fireEvent.click(
      within(card).getByRole('button', { name: 'Save rejection' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'a reason is required',
    )
    expect(
      within(card).getByRole('button', { name: 'Save rejection' }),
    ).toBeInTheDocument()
  })

  it('freezes a version and opens its manifest with links to source runs', async () => {
    const { onOpenSourceRun } = setup([version])
    const freeze = vi
      .spyOn(liveClient, 'freezeDataset')
      .mockResolvedValue(version)
    fireEvent.change(await screen.findByLabelText('Test share'), {
      target: { value: '0.5' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Freeze version' }))
    await waitFor(() =>
      expect(freeze).toHaveBeenCalledWith(base, 'reviews', {
        validation: 0,
        test: 0.5,
      }),
    )

    fireEvent.click(
      await screen.findByRole('button', {
        // In local time, as everywhere else in the app.
        name: `v1 · ${when(version.createdAt)}0 train · 0 validation · 1 test`,
      }),
    )
    const manifest = screen.getByLabelText('Manifest v1')
    expect(
      within(manifest).getByText('Left out: 1 rejected, 2 not reviewed.'),
    ).toBeInTheDocument()
    const row = within(manifest).getAllByRole('row')[1]
    expect(within(row).getByText('test')).toBeInTheDocument()
    expect(within(row).getByText('Approved')).toBeInTheDocument()
    fireEvent.click(within(row).getByRole('button', { name: 'pr-00' }))
    expect(onOpenSourceRun).toHaveBeenCalledWith('pr-00')
  })

  it('explains how to create the first dataset', async () => {
    vi.spyOn(liveClient, 'fetchDatasets').mockResolvedValue([])
    render(<DatasetView visible onOpenSourceRun={vi.fn()} />)
    expect(await screen.findByText(/wee dataset create/)).toBeInTheDocument()
  })
})

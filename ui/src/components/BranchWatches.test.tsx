import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { BranchWatch } from '../core/audit'
import * as liveClient from '../liveClient'
import { useLive } from '../liveStore'
import { BranchWatches } from './BranchWatches'

const base = 'http://127.0.0.1:7676'
const a = 'a'.repeat(40)
const b = 'b'.repeat(40)

const watch: BranchWatch = {
  id: 'acme-app-main',
  repo: 'acme/app',
  branch: 'main',
  workflow: 'change-risk',
  input: 'compareUrl',
  dailyBudgetUsd: 1,
  createdAt: '2026-12-05T10:00:00Z',
  checkEverySeconds: 300,
  state: {
    head: b,
    dispatched: b,
    lastCheckedAt: new Date().toISOString(),
    records: [
      { at: '2026-12-05T10:00:00Z', kind: 'baseline', commit: a },
      { at: '2026-12-05T10:05:00Z', kind: 'started', commit: b, base: a, executionId: 'change-risk-e1' },
    ],
  },
}

describe('BranchWatches', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useLive.setState({ serverUrl: base })
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    vi.spyOn(liveClient, 'fetchLibrary').mockResolvedValue([
      {
        id: 'change-risk',
        name: 'change-risk',
        path: '.workflow/workflows/change-risk/workflow.yaml',
        workflowId: 'change-risk',
        version: '1.0.0',
        hash: 'h',
        createdAt: '',
        updatedAt: '',
      },
    ])
    vi.spyOn(liveClient, 'fetchLibraryWorkflow').mockResolvedValue({
      entry: {} as never,
      workflow: { id: 'change-risk', version: '1.0.0', nodes: [], edges: [], inputs: [{ name: 'compareUrl', required: true }] } as never,
    })
  })

  it('shows a watch, its activity, and opens the run it started', async () => {
    vi.spyOn(liveClient, 'fetchWatches').mockResolvedValue([watch])
    const onOpenRun = vi.fn()
    render(<BranchWatches onClose={() => {}} onBrowseTemplates={() => {}} onOpenRun={onOpenRun} />)

    expect(await screen.findByText('acme/app · main')).toBeInTheDocument()
    expect(screen.getByText('Watching')).toBeInTheDocument()
    expect(screen.getByText('Run started for aaaaaaa…bbbbbbb')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open run' }))
    expect(onOpenRun).toHaveBeenCalledWith('change-risk-e1')
  })

  it('creates a watch on the workflow input that takes the compare URL', async () => {
    vi.spyOn(liveClient, 'fetchWatches').mockResolvedValue([])
    const create = vi.spyOn(liveClient, 'createWatch').mockResolvedValue(watch)
    render(<BranchWatches onClose={() => {}} onBrowseTemplates={() => {}} onOpenRun={() => {}} />)

    fireEvent.change(await screen.findByLabelText('Repository'), { target: { value: 'acme/app' } })
    await screen.findByRole('option', { name: 'compareUrl' })
    fireEvent.click(screen.getByRole('button', { name: 'Start watching' }))

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(base, {
        repo: 'acme/app',
        branch: 'main',
        workflow: 'change-risk',
        input: 'compareUrl',
        connection: undefined,
        dailyBudgetUsd: 1,
      }),
    )
  })

  it('asks for a saved workflow before a watch can be created', async () => {
    vi.spyOn(liveClient, 'fetchWatches').mockResolvedValue([])
    vi.spyOn(liveClient, 'fetchLibrary').mockResolvedValue([])
    const browse = vi.fn()
    render(<BranchWatches onClose={() => {}} onBrowseTemplates={browse} onOpenRun={() => {}} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Browse templates' }))
    expect(browse).toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Start watching' })).not.toBeInTheDocument()
  })
})

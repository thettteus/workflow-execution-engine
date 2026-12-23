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

  it('names what a watch on issues or failed CI runs reacted to', async () => {
    const issues: BranchWatch = {
      ...watch,
      id: 'acme-app-issue',
      event: 'issue',
      branch: undefined,
      state: {
        records: [
          { at: '2026-12-05T10:00:00Z', kind: 'baseline' },
          { at: '2026-12-05T10:05:00Z', kind: 'started', key: 'acme/app/7', url: 'https://github.com/acme/app/issues/7', executionId: 'e7' },
        ],
      },
    }
    const failures: BranchWatch = {
      ...issues,
      id: 'acme-app-workflow-failure',
      event: 'workflow_failure',
      state: { records: [{ at: '2026-12-05T10:05:00Z', kind: 'skipped', commit: a, key: 'acme/app/52/1', url: 'https://github.com/acme/app/actions/runs/52', reason: 'bot author' }] },
    }
    vi.spyOn(liveClient, 'fetchWatches').mockResolvedValue([issues, failures])
    render(<BranchWatches onClose={() => {}} onBrowseTemplates={() => {}} onOpenRun={() => {}} />)
    expect(await screen.findByText('acme/app · new issues')).toBeInTheDocument()
    expect(screen.getByText('Run started for #7')).toBeInTheDocument()
    expect(screen.getByText('acme/app · failed CI runs')).toBeInTheDocument()
    expect(screen.getByText('Skipped CI run 52: bot author')).toBeInTheDocument()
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

  it('creates an issue watch on the issue template, without a branch (REQ-ROUTE-16)', async () => {
    vi.spyOn(liveClient, 'fetchWatches').mockResolvedValue([])
    const entry = (id: string) => ({ id, name: id, path: '', workflowId: id, version: '1.0.0', hash: 'h', createdAt: '', updatedAt: '' })
    vi.spyOn(liveClient, 'fetchLibrary').mockResolvedValue([entry('change-risk'), entry('issue-triage')])
    vi.spyOn(liveClient, 'fetchLibraryWorkflow').mockImplementation(async (_, id) => ({
      entry: {} as never,
      workflow: { id, version: '1.0.0', nodes: [], edges: [], inputs: id === 'issue-triage' ? [{ name: 'note' }, { name: 'issueUrl', required: true }] : [{ name: 'compareUrl', required: true }] } as never,
    }))
    const create = vi.spyOn(liveClient, 'createWatch').mockResolvedValue(watch)
    render(<BranchWatches onClose={() => {}} onBrowseTemplates={() => {}} onOpenRun={() => {}} />)

    fireEvent.change(await screen.findByLabelText('Start a run for'), { target: { value: 'workflow_failure' } })
    expect(await screen.findByText(/No input of this workflow looks made/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Start a run for'), { target: { value: 'issue' } })
    expect(screen.queryByLabelText('Branch')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Repository'), { target: { value: 'acme/app' } })
    await screen.findByRole('option', { name: 'issueUrl' })
    expect(screen.queryByText(/No input of this workflow looks made/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Start watching' }))

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(base, {
        repo: 'acme/app',
        event: 'issue',
        skipBots: true,
        workflow: 'issue-triage',
        input: 'issueUrl',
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

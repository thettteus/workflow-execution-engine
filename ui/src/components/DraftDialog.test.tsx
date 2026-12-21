import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as liveClient from '../liveClient'
import { DraftDialog } from './DraftDialog'

const provenance = {
  provider: 'openai',
  model: 'gpt-4.1',
  attempts: 1,
  inputTokens: 100,
  outputTokens: 50,
  costUsd: 0.01,
  descriptionHash: 'd',
}

const draft: liveClient.AuthorDraft = {
  draft: {
    workflow: { id: 'triage', version: '0.1.0', nodes: [], edges: [], budget: { maxCostUsd: 0, maxTokens: 0, maxDurationMs: 0, maxRetriesPerNode: 0 } },
    workers: [],
  },
  changes: [
    { op: 'added', target: 'node save', concern: 'approval', detail: 'asks for approval before it runs: write label.txt' },
  ],
  provenance,
  baseHash: 'h1',
}

function open(props: Partial<Parameters<typeof DraftDialog>[0]> = {}) {
  vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({} as never)
  const onSaved = vi.fn().mockResolvedValue(undefined)
  const onClose = vi.fn()
  render(<DraftDialog localServers={[]} onSaved={onSaved} onClose={onClose} {...props} />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Describe the process or the change' }), {
    target: { value: 'Classify an issue and save the label.' },
  })
  return { onSaved, onClose }
}

afterEach(() => vi.restoreAllMocks())

describe('DraftDialog', () => {
  it('shows the changes and saves only when the person chooses Save', async () => {
    const draftCall = vi.spyOn(liveClient, 'draftWorkflow').mockResolvedValue(draft)
    const accept = vi.spyOn(liveClient, 'acceptDraft').mockResolvedValue({ id: 'triage' } as never)
    const { onSaved, onClose } = open({ libraryId: 'triage', workflowName: 'Triage' })

    fireEvent.click(screen.getByRole('button', { name: 'Draft' }))
    expect(await screen.findByText(/write label\.txt/)).toBeInTheDocument()
    expect(draftCall).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ libraryId: 'triage', provider: 'openai', model: 'gpt-4.1' }))
    expect(accept).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Save to workspace' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('triage'))
    expect(accept).toHaveBeenCalledWith(expect.any(String), draft, 'triage')
    expect(onClose).toHaveBeenCalled()
  })

  it('keeps Save disabled while the draft has problems, and Discard saves nothing', async () => {
    vi.spyOn(liveClient, 'draftWorkflow').mockResolvedValue({ ...draft, problems: ['node read: unknown tool "tool"'] })
    const accept = vi.spyOn(liveClient, 'acceptDraft')
    const { onClose } = open()

    fireEvent.click(screen.getByRole('button', { name: 'Draft' }))
    expect(await screen.findByText('node read: unknown tool "tool"')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save to workspace' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(onClose).toHaveBeenCalled()
    expect(accept).not.toHaveBeenCalled()
  })

  it('shows a refused save, such as a newer saved version', async () => {
    vi.spyOn(liveClient, 'draftWorkflow').mockResolvedValue(draft)
    vi.spyOn(liveClient, 'acceptDraft').mockRejectedValue(new Error('A newer version is saved on the server. Draft again from the saved workflow.'))
    const { onClose } = open({ libraryId: 'triage' })

    fireEvent.click(screen.getByRole('button', { name: 'Draft' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Save to workspace' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('A newer version is saved')
    expect(onClose).not.toHaveBeenCalled()
  })
})

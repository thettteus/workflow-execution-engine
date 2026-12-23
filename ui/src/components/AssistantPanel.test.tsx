import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as liveClient from '../liveClient'
import { AssistantPanel } from './AssistantPanel'

const draft: liveClient.AuthorDraft = {
  draft: {
    workflow: { id: 'triage', version: '0.1.0', nodes: [], edges: [], budget: { maxCostUsd: 0, maxTokens: 0, maxDurationMs: 0, maxRetriesPerNode: 0 } },
    workers: [],
  },
  changes: [
    { op: 'added', target: 'node save', concern: 'approval', detail: 'asks for approval before it runs: write label.txt' },
    { op: 'changed', target: 'worker classifier@0.1.0', detail: 'success criteria', before: ['Kept line.', 'Old line.'], after: ['Kept line.', 'New line.'] },
  ],
  provenance: { provider: 'openai', model: 'gpt-4.1', attempts: 1, inputTokens: 100, outputTokens: 50, costUsd: 0.01, descriptionHash: 'd' },
  baseHash: 'h1',
}

const triage = { name: 'Triage', libraryId: 'triage' }

function open(props: Partial<Parameters<typeof AssistantPanel>[0]> = {}) {
  vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({} as never)
  vi.spyOn(liveClient, 'fetchConnectionModels').mockResolvedValue(['gpt-4.1', 'gpt-4.1-mini'])
  const all = {
    open: true,
    localServers: [],
    onClearStep: vi.fn(),
    onOpen: vi.fn(),
    onOpenSettings: vi.fn(),
    onSaved: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
    beforeRevise: vi.fn().mockResolvedValue(undefined),
    ...props,
  }
  const view = render(<AssistantPanel {...all} />)
  return { ...all, rerender: (next: typeof props) => view.rerender(<AssistantPanel {...all} {...next} />) }
}

function ask(text: string) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Describe the process or the change' }), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
}

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('AssistantPanel', () => {
  it('shows the words that changed and saves only when the person chooses Save', async () => {
    const call = vi.spyOn(liveClient, 'draftWorkflow').mockResolvedValue(draft)
    const accept = vi.spyOn(liveClient, 'acceptDraft').mockResolvedValue({ id: 'triage' } as never)
    const { onSaved, beforeRevise } = open({ workflow: triage })
    ask('Tighten the criteria.')

    expect(await screen.findByText(/write label\.txt/)).toBeInTheDocument()
    expect(screen.getByText('Changed success criteria')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'See changes' }))
    const view = within(screen.getByRole('dialog', { name: 'Changes in this draft' }))
    expect(view.getByText('Old line.').tagName).toBe('DEL')
    expect(view.getByText('New line.').tagName).toBe('INS')
    expect(view.getAllByText('Kept line.')).toHaveLength(2)
    fireEvent.click(view.getByRole('button', { name: 'Close' }))
    expect(beforeRevise).toHaveBeenCalled()
    expect(call).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ description: 'Tighten the criteria.', libraryId: 'triage' }), expect.any(AbortSignal))
    expect(accept).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Save to Triage' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('triage'))
    expect(accept).toHaveBeenCalledWith(expect.any(String), draft, 'triage')
    expect(await screen.findByText(/Saved as a new version/)).toBeInTheDocument()
  })

  it('continues the unsaved draft, and Discard goes back to the saved version', async () => {
    const call = vi.spyOn(liveClient, 'draftWorkflow').mockResolvedValue(draft)
    const accept = vi.spyOn(liveClient, 'acceptDraft')
    open({ workflow: triage })
    ask('First change.')
    await screen.findByRole('button', { name: 'Discard' })
    ask('Second change.')
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2))
    expect(call.mock.calls[1][1]).toMatchObject({ draft: draft.draft, baseHash: 'h1' })

    await waitFor(() => expect(screen.getByRole('button', { name: 'Discard' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.queryByRole('button', { name: 'Save to Triage' })).not.toBeInTheDocument()
    ask('Third change.')
    await waitFor(() => expect(call).toHaveBeenCalledTimes(3))
    expect(call.mock.calls[2][1].draft).toBeUndefined()
    expect(accept).not.toHaveBeenCalled()
  })

  it('limits a request to the selected step, and a suggestion never sends by itself', async () => {
    const call = vi.spyOn(liveClient, 'draftWorkflow').mockResolvedValue(draft)
    open({ workflow: { ...triage, step: { id: 'classify', icon: 'ai' } } })
    fireEvent.click(within(screen.getByRole('list', { name: 'Suggestions' })).getByRole('button', { name: /Write success criteria/ }))
    expect(call).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(call).toHaveBeenCalled())
    expect(call.mock.calls[0][1].description).toMatch(/^Change only what the step "classify" needs\. Write success criteria/)
    await screen.findByRole('button', { name: 'Discard' })
  })

  it('names what a request changes before it is sent, and lets the person switch', async () => {
    const call = vi.spyOn(liveClient, 'draftWorkflow').mockResolvedValue(draft)
    const { onClearStep, rerender } = open({ workflow: { ...triage, step: { id: 'classify', icon: 'ai' } } })
    const target = screen.getByRole('group', { name: 'What this request changes' })
    expect(target).toHaveTextContent('Changes ClassifyOne step of Triage.')
    fireEvent.click(screen.getByRole('radio', { name: 'Whole workflow' }))
    expect(onClearStep).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('radio', { name: 'New workflow' }))
    expect(target).toHaveTextContent('Creates a new workflowTriage stays as it is.')
    fireEvent.click(screen.getByRole('radio', { name: 'This step' }))

    ask('Tighten it.')
    expect(await screen.findByText('Classify in Triage')).toBeInTheDocument()
    // The step is only asked for, so a draft that goes further says so.
    expect(await screen.findByText(/This draft also changes: Save/)).toBeInTheDocument()
    expect(call.mock.calls[0][1]).toMatchObject({ libraryId: 'triage' })

    rerender({ workflow: { name: 'Sketch' } })
    expect(target).toHaveTextContent('Sketch is not saved yet, so AI cannot change it.')
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
  })

  it('keeps an unsaved draft while the person looks at another workflow', async () => {
    vi.spyOn(liveClient, 'draftWorkflow').mockResolvedValue(draft)
    const { rerender } = open({ workflow: triage })
    ask('A change.')
    await screen.findByRole('button', { name: 'Save to Triage' })
    rerender({ workflow: { name: 'Other', libraryId: 'other' } })
    expect(screen.queryByRole('button', { name: 'Save to Triage' })).not.toBeInTheDocument()
    rerender({ workflow: triage })
    expect(screen.getByRole('button', { name: 'Save to Triage' })).toBeInTheDocument()
  })

  it('shows that it is working, and the tab says when a hidden draft is ready', async () => {
    let finish!: (d: liveClient.AuthorDraft) => void
    vi.spyOn(liveClient, 'draftWorkflow').mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const { rerender, onOpen } = open({ workflow: triage })
    ask('A change.')
    expect(await screen.findByRole('status')).toHaveTextContent('Writing the draft')
    rerender({ open: false, workflow: triage })
    expect(screen.getByRole('button', { name: 'AI is writing…' })).toBeInTheDocument()
    finish(draft)
    fireEvent.click(await screen.findByRole('button', { name: 'Review AI draft' }))
    expect(onOpen).toHaveBeenCalled()
  })

  it('picks a model from one list and remembers it', async () => {
    const call = vi.spyOn(liveClient, 'draftWorkflow').mockResolvedValue(draft)
    const { onOpenSettings } = open({ localServers: [{ id: 'ollama', label: 'Ollama', models: ['qwen'] } as never] })
    const picker = screen.getByRole('combobox', { name: 'Model that writes the draft' })
    fireEvent.change(picker, { target: { value: 'add' } })
    expect(onOpenSettings).toHaveBeenCalled()
    fireEvent.change(picker, { target: { value: JSON.stringify(['ollama', 'qwen']) } })
    ask('Classify an issue.')
    await waitFor(() => expect(call).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ provider: 'ollama', model: 'qwen', maxTokens: 30000 }), expect.any(AbortSignal)))
    expect(localStorage.getItem('wee.assistant-model')).toContain('qwen')
    await screen.findByRole('button', { name: 'Discard' })
  })

  it('blocks Save while the draft has problems', async () => {
    vi.spyOn(liveClient, 'draftWorkflow').mockResolvedValue({ ...draft, problems: ['node read: unknown tool "tool"'] })
    open()
    ask('Classify an issue.')
    expect(await screen.findByText('node read: unknown tool "tool"')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create workflow' })).toBeDisabled()
  })

  it('shows a refused save, such as a newer saved version', async () => {
    vi.spyOn(liveClient, 'draftWorkflow').mockResolvedValue(draft)
    vi.spyOn(liveClient, 'acceptDraft').mockRejectedValue(new Error('A newer version is saved on the server.'))
    const { onSaved } = open({ workflow: triage })
    ask('A change.')
    fireEvent.click(await screen.findByRole('button', { name: 'Save to Triage' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('A newer version is saved')
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('stops the model call when asked, and gives the request back', async () => {
    vi.spyOn(liveClient, 'draftWorkflow').mockImplementation(
      (_url, _request, signal) =>
        new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted')))),
    )
    open()
    ask('Classify an issue.')
    fireEvent.click(await screen.findByRole('button', { name: 'Stop' }))
    expect(await screen.findByText('Stopped. Nothing changed.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Describe the process or the change' })).toHaveValue('Classify an issue.')
  })

  it('starts a new conversation only when no draft would be lost', async () => {
    vi.spyOn(liveClient, 'draftWorkflow').mockResolvedValue(draft)
    open({ workflow: triage })
    ask('A change.')
    await screen.findByRole('button', { name: 'Discard' })
    const clear = screen.getByRole('button', { name: 'New conversation' })
    expect(clear).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    fireEvent.click(clear)
    expect(screen.queryByText('A change.')).not.toBeInTheDocument()
  })

  it('gives the request back when the model call fails', async () => {
    vi.spyOn(liveClient, 'draftWorkflow').mockRejectedValue(new Error('no key'))
    open()
    ask('Classify an issue.')
    expect(await screen.findByRole('alert')).toHaveTextContent('no key')
    expect(screen.getByRole('textbox', { name: 'Describe the process or the change' })).toHaveValue('Classify an issue.')
  })
})

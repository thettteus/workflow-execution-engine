import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as liveClient from '../liveClient'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { useModelPreferences } from '../modelSelection'
import { Toolbar } from './Toolbar'

function resetStores() {
  useLive.getState().disconnect()
  useLive.setState({ serverUrl: 'http://127.0.0.1:7676', error: null })
  useModelPreferences.setState({ choices: {} })
  useWorkspace.setState({ documents: [], activeDocumentId: null, nodes: [], edges: [], fileName: null })
  useWorkspace.getState().importText(JSON.stringify({
    id: 'wf', version: '1.0.0',
    nodes: [], edges: [],
    budget: { maxCostUsd: 0, maxTokens: 0, maxDurationMs: 0, maxRetriesPerNode: 0 },
  }), 'json', 'wf.yaml')
}

// Toolbar's Run button is the interface-side trigger for REQ-INPUT-01: a
// workflow with declared Inputs must pause for the RunInputsModal before
// calling useLive's run(); one with none must call it immediately, unchanged.
describe('Toolbar', () => {
  beforeEach(() => {
    resetStores()
    vi.restoreAllMocks()
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    vi.spyOn(liveClient, 'fetchLocalModels').mockResolvedValue([])
  })

  it('runs immediately when the workflow declares no inputs', async () => {
    const run = vi.fn()
    useLive.setState({ run })
    render(
      <Toolbar
        onOpenPalette={() => {}}
        onOpenTemplates={() => {}}
        onOpenSettings={() => {}}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Run' }))

    await waitFor(() => expect(run).toHaveBeenCalledWith('wf.yaml', []))
    expect(screen.queryByText('Prepare run')).not.toBeInTheDocument()
  })

  it('opens the inputs modal first when the workflow declares inputs, then runs with the collected values', async () => {
    const run = vi.fn()
    useLive.setState({ run })
    useWorkspace.setState((s) => ({
      meta: { ...s.meta, inputs: [{ name: 'prUrl', required: true }] },
    }))
    render(
      <Toolbar
        onOpenPalette={() => {}}
        onOpenTemplates={() => {}}
        onOpenSettings={() => {}}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(await screen.findByText('Prepare run')).toBeInTheDocument()
    expect(run).not.toHaveBeenCalled()

    fireEvent.change(screen.getByRole('textbox', { name: 'PR URL' }), {
      target: { value: 'https://example.com/42' },
    })
    fireEvent.click(screen.getAllByRole('button', { name: 'Run' })[1])

    await waitFor(() => expect(run).toHaveBeenCalledWith('wf.yaml', [], { prUrl: 'https://example.com/42' }))
    await waitFor(() => expect(screen.queryByText('Prepare run')).not.toBeInTheDocument())
  })

  it('uses a detected model and remembers it for the next run (REQ-UI-34)', async () => {
    const run = vi.fn()
    useLive.setState({ run })
    useWorkspace.getState().importText(JSON.stringify({
      ...useWorkspace.getState().workflow(),
      nodes: [{ id: 'review', worker: 'reviewer@1.0.0' }],
    }), 'json', 'wf.yaml')
    vi.spyOn(liveClient, 'fetchLocalModels').mockResolvedValue([
      { id: 'local-ollama', label: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', models: ['qwen3:4b'] },
    ])
    render(<Toolbar onOpenPalette={() => {}} onOpenTemplates={() => {}} onOpenSettings={() => {}} />)

    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    await screen.findByRole('option', { name: 'qwen3:4b' })
    const choice = JSON.stringify(['local-ollama', 'qwen3:4b'])
    fireEvent.change(screen.getByRole('combobox', { name: 'Model' }), { target: { value: choice } })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(run).toHaveBeenCalledWith('wf.yaml', ['review'], {}, { provider: 'local-ollama', model: 'qwen3:4b' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveValue(choice)
  })

  it('renders the theme toggle as a single icon-only button', () => {
    const onToggleTheme = vi.fn()
    render(
      <Toolbar
        onOpenPalette={() => {}}
        onOpenTemplates={() => {}}
        onOpenSettings={() => {}}
        theme="dark"
        onToggleTheme={onToggleTheme}
      />,
    )

    const button = screen.getByRole('button', { name: 'Switch to light theme' })
    expect(button).toHaveTextContent('')
    expect(button.querySelectorAll('svg')).toHaveLength(1)

    fireEvent.click(button)
    expect(onToggleTheme).toHaveBeenCalled()
  })

  it('renders help as an icon-only toolbar button', () => {
    const onOpenHelp = vi.fn()
    render(
      <Toolbar
        onOpenPalette={() => {}}
        onOpenTemplates={() => {}}
        onOpenSettings={() => {}}
        onOpenHelp={onOpenHelp}
      />,
    )

    const button = screen.getByRole('button', { name: 'Help' })
    expect(button).toHaveTextContent('')
    expect(button).toHaveClass('toolbar-icon-button')
    expect(button.querySelectorAll('svg')).toHaveLength(1)

    fireEvent.click(button)
    expect(onOpenHelp).toHaveBeenCalled()
  })

  it('groups workflow actions separately from workspace utilities (REQ-UI-22)', () => {
    render(
      <Toolbar
        onOpenPalette={() => {}}
        onOpenTemplates={() => {}}
        onOpenSettings={() => {}}
        onOpenHelp={() => {}}
      />,
    )

    const workflowActions = screen.getByRole('group', {
      name: 'Workflow actions',
    })
    const utilities = screen.getByRole('group', { name: 'Workspace utilities' })
    const labels = within(workflowActions)
      .getAllByRole('button')
      .map((button) => button.textContent)

    expect(labels).toEqual(['Templates', 'Import', 'Draft with AI', 'Export', 'Run'])
    expect(
      within(utilities).getByRole('button', { name: 'Settings' }),
    ).toBeInTheDocument()
  })
})

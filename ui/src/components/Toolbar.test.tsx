import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as liveClient from '../liveClient'
import { useLive } from '../liveStore'
import { sessionOf } from '../sessions'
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
    const run = vi.fn(async () => 'started')
    useLive.setState({ run })
    render(
      <Toolbar
        tabs="tabs"
        onOpenTemplates={() => {}}
        onOpenSettings={() => {}}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Run' }))

    await waitFor(() => expect(run).toHaveBeenCalledWith('wf.yaml', [], undefined, undefined))
    // The run is on the canvas of the workflow it is of, and opens no panel.
    expect(sessionOf()).toMatchObject({ run: 'started', open: false })
    expect(screen.queryByText('Prepare run')).not.toBeInTheDocument()
  })

  it('opens the inputs modal first when the workflow declares inputs, then runs with the collected values', async () => {
    const run = vi.fn(async () => 'started')
    useLive.setState({ run })
    useWorkspace.setState((s) => ({
      meta: { ...s.meta, inputs: [{ name: 'prUrl', required: true }] },
    }))
    render(
      <Toolbar
        tabs="tabs"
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

    await waitFor(() => expect(run).toHaveBeenCalledWith('wf.yaml', [], { prUrl: 'https://example.com/42' }, undefined))
    await waitFor(() => expect(screen.queryByText('Prepare run')).not.toBeInTheDocument())
  })

  it('uses a detected model and remembers it for the next run (REQ-UI-34)', async () => {
    const run = vi.fn(async () => 'started')
    useLive.setState({ run })
    useWorkspace.getState().importText(JSON.stringify({
      ...useWorkspace.getState().workflow(),
      nodes: [{ id: 'review', worker: 'reviewer@1.0.0' }],
    }), 'json', 'wf.yaml')
    vi.spyOn(liveClient, 'fetchLocalModels').mockResolvedValue([
      { id: 'local-ollama', label: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', models: ['qwen3:4b'] },
    ])
    render(<Toolbar tabs="tabs" onOpenTemplates={() => {}} onOpenSettings={() => {}} />)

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

  it('keeps Run in view and the file actions in one menu (REQ-UI-45)', () => {
    const onOpenTemplates = vi.fn()
    const { rerender } = render(
      <Toolbar
        tabs="tabs"
        onOpenTemplates={onOpenTemplates}
        onOpenSettings={() => {}}
      />,
    )
    const more = screen.getByRole('button', { name: 'More workflow actions' })
    fireEvent.click(more)
    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual([
      'Version history',
      'Browse templates',
      'Import workflow',
      'Export workflow',
    ])
    // Nothing is saved yet, so there are no versions.
    expect(screen.getByRole('menuitem', { name: 'Version history' })).toBeDisabled()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Browse templates' }))
    expect(onOpenTemplates).toHaveBeenCalled()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    rerender(
      <Toolbar
        tabs="tabs"
        runShown
        onOpenTemplates={onOpenTemplates}
        onOpenSettings={() => {}}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Run' })).not.toBeInTheDocument()
  })
})

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as liveClient from '../liveClient'
import { useLive } from '../liveStore'
import { useNeeds } from '../setupStatus'
import { useWorkspace } from '../store'
import { Toolbar } from './Toolbar'
import { WorkflowNeeds } from './WorkflowNeeds'

const send = (id: string, key: string) => ({
  id,
  tool: { toolName: 'http', input: { method: 'POST', url: 'https://api.test/x', headers: { Authorization: key } } },
})

let set: Record<string, boolean>

function open(...nodes: ReturnType<typeof send>[]) {
  useWorkspace.getState().importText(
    JSON.stringify({
      id: 'wf',
      version: '1.0.0',
      nodes,
      edges: [],
      budget: { maxCostUsd: 0, maxTokens: 0, maxDurationMs: 0, maxRetriesPerNode: 0 },
    }),
    'json',
    'wf.yaml',
  )
}

function List() {
  return <WorkflowNeeds needs={useNeeds(null, {})} />
}

describe('WorkflowNeeds (REQ-UI-62)', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    set = {}
    useLive.getState().disconnect()
    useLive.setState({ serverUrl: 'http://wee.test', error: null })
    useWorkspace.setState({ documents: [], activeDocumentId: null, nodes: [], edges: [], fileName: null })
    vi.spyOn(liveClient, 'fetchLocalModels').mockResolvedValue([])
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({
      connections: [{ id: 'github', label: 'GitHub', kind: 'change-source', type: 'github', secretEnv: 'GITHUB_AUTH_HEADER' }],
    })
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockImplementation(async () => ({ ...set }))
  })

  it('adds a missing key where it is missed, without starting the run around it', async () => {
    const save = vi.spyOn(liveClient, 'setSecret').mockImplementation(async (_, name) => {
      set[name] = true
    })
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault())
    open(send('publish', '${env:GITHUB_AUTH_HEADER}'))
    render(<form onSubmit={onSubmit}><List /></form>)
    expect(await screen.findByText('Key missing')).toBeInTheDocument()
    expect(screen.getByText('GitHub access')).toBeInTheDocument()
    expect(screen.getByText('GITHUB_AUTH_HEADER · needed by Publish')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Add key' }))
    const field = screen.getByLabelText('Value of GITHUB_AUTH_HEADER')
    fireEvent.change(field, { target: { value: ' ghp_x ' } })
    // False: the form around it does not get the key press.
    expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(false)
    expect(await screen.findByText('Key set')).toBeInTheDocument()
    expect(save).toHaveBeenCalledWith('http://wee.test', 'GITHUB_AUTH_HEADER', 'Bearer ghp_x')
    expect(screen.queryByLabelText('Value of GITHUB_AUTH_HEADER')).not.toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('keeps the typed key and says why when it was not saved', async () => {
    vi.spyOn(liveClient, 'setSecret').mockRejectedValue(new Error('no such name'))
    open(send('publish', '${env:HOOK_TOKEN}'))
    render(<List />)
    fireEvent.click(await screen.findByRole('button', { name: 'Add key' }))
    fireEvent.change(screen.getByLabelText('Value of HOOK_TOKEN'), { target: { value: 'x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save key' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('no such name')
    expect(screen.getByLabelText('Value of HOOK_TOKEN')).toHaveValue('x')
  })

  it('does not call an optional key missing', async () => {
    open(send('publish', '${env:HOOK_TOKEN:-}'))
    render(<List />)
    expect(await screen.findByText('No key')).toBeInTheDocument()
    expect(screen.getByText('optional for Publish')).toBeInTheDocument()
  })

  it('warns before a run, and opens the list instead of running', async () => {
    const run = vi.fn(async () => 'started')
    useLive.setState({ run })
    open(send('publish', '${env:HOOK_TOKEN}'))
    render(<Toolbar tabs="tabs" onOpenTemplates={() => {}} onOpenSettings={() => {}} />)
    expect(await screen.findByText('HOOK_TOKEN is not set')).toBeInTheDocument()
    expect(screen.getByText(/so Publish will fail/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Add key' }))
    expect(await screen.findByText('What this run needs')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('Publish will fail without HOOK_TOKEN.')).toBeInTheDocument())
    expect(run).not.toHaveBeenCalled()
  })
})

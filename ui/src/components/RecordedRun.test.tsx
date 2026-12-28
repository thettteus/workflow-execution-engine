import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Audit, LibraryEntry, Template } from '../core/audit'
import * as liveClient from '../liveClient'
import { useLive } from '../liveStore'
import { sessionOf, useSessions } from '../sessions'
import { useWorkspace } from '../store'
import { Canvas } from './Canvas'

const workflow = {
  id: 'demo',
  version: '1.0.0',
  nodes: [{ id: 'read', worker: 'read@1.0.0' }],
  edges: [],
  budget: { maxCostUsd: 1, maxTokens: 1, maxDurationMs: 1, maxRetriesPerNode: 0 },
}
const template: Template = {
  name: 'demo',
  workflowId: 'demo',
  version: '1.0.0',
  nodeCount: 1,
  tools: [],
  writeCapable: false,
  expectedCostUsd: 0,
  expectedDurationMs: 0,
  inputs: [],
  recorded: true,
}
const recording: Audit = {
  executionId: 'exec-old',
  workflow,
  budget: workflow.budget,
  events: [
    {
      type: 'ExecutionStarted',
      timestamp: '2026-12-01T10:00:00Z',
      executionId: 'exec-old',
      prevHash: '',
      payload: { workflow: 'demo', version: '1.0.0' },
    },
    {
      type: 'ExecutionFinished',
      timestamp: '2026-12-01T10:00:09Z',
      executionId: 'exec-old',
      prevHash: '',
      payload: { state: 'succeeded' },
    },
  ],
  nodes: {},
  spentCostUsd: 0,
  spentTokens: 0,
  state: 'succeeded',
}
const entry: LibraryEntry = {
  id: 'demo',
  name: 'Demo',
  path: 'library/demo/workflow.yaml',
  workflowId: 'demo',
  version: '1.0.0',
  hash: 'h',
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
}

let server = 0
beforeEach(() => {
  vi.restoreAllMocks()
  // What was found of a server is kept: each test asks another one.
  useLive.getState().setServerUrl(`http://demo-${++server}`)
  useWorkspace.setState({ nodes: [], edges: [], documents: [], activeDocumentId: null })
  useSessions.setState({ byDocument: {}, page: undefined, pages: [] })
  vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
  vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({})
  vi.spyOn(liveClient, 'fetchLibrary').mockResolvedValue([])
  vi.spyOn(liveClient, 'fetchRecording').mockResolvedValue(recording)
  vi.spyOn(liveClient, 'importTemplate').mockResolvedValue({
    workflowPath: entry.path,
    workflow,
    libraryId: entry.id,
    entry,
  })
  useLive.setState({
    loadTemplates: async () => useLive.setState({ templates: [template] }),
  })
})
afterEach(() => useLive.getState().setServerUrl('http://none'))

const offer = () => screen.findByRole('button', { name: 'Watch a recorded run' })

describe('A recorded run on the first screen (REQ-UI-27)', () => {
  it('opens the example and plays the run in its panel', async () => {
    const run = vi.spyOn(liveClient, 'startRun')
    render(<Canvas />)
    fireEvent.click(await offer())

    await waitFor(() => expect(useLive.getState().recorded).toBeDefined())
    const { activeDocumentId, fileName } = useWorkspace.getState()
    expect(fileName).toBe(entry.path)
    expect(sessionOf(activeDocumentId!)).toMatchObject({
      run: 'recorded-exec-old',
      open: true,
    })
    expect(run).not.toHaveBeenCalled()
  })

  it('uses again the copy that nobody changed', async () => {
    vi.mocked(liveClient.fetchLibrary).mockResolvedValue([entry])
    vi.spyOn(liveClient, 'fetchLibraryWorkflow').mockResolvedValue({ entry, workflow })
    render(<Canvas />)
    fireEvent.click(await offer())
    await waitFor(() => expect(useLive.getState().recorded).toBeDefined())
    expect(liveClient.importTemplate).not.toHaveBeenCalled()
  })

  it('says why the recording could not open', async () => {
    vi.mocked(liveClient.fetchRecording).mockRejectedValue(new Error('the recording changed'))
    render(<Canvas />)
    fireEvent.click(await offer())
    expect(await screen.findByRole('alert')).toHaveTextContent('the recording changed')
    expect(liveClient.importTemplate).not.toHaveBeenCalled()
  })

  it('is not offered to a person who has a model', async () => {
    vi.mocked(liveClient.fetchSecretsStatus).mockResolvedValue({ OPENAI_API_KEY: true })
    const load = vi.fn(async () => useLive.setState({ templates: [template] }))
    useLive.setState({ loadTemplates: load, templates: [template] })
    render(<Canvas />)
    await waitFor(() => expect(liveClient.fetchSecretsStatus).toHaveBeenCalled())
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Set up a model' })).not.toBeInTheDocument(),
    )
    expect(screen.queryByRole('button', { name: 'Watch a recorded run' })).not.toBeInTheDocument()
  })
})

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import App from './App'
import * as client from './liveClient'
import { reduceAll } from './core/live'
import type { Worker } from './core/model'
import { useLive } from './liveStore'
import { openRun, useSessions } from './sessions'
import { useWorkspace } from './store'
import { unsavedKeyOf, useUnsavedSteps } from './workerModels'

function resetWorkspace() {
  localStorage.clear()
  useSessions.setState({ byDocument: {}, page: undefined, pages: [] })
  const meta = {
    id: 'untitled',
    version: '0.1.0',
    budget: {
      maxCostUsd: 0,
      maxTokens: 0,
      maxDurationMs: 0,
      maxRetriesPerNode: 0,
    },
  }
  useWorkspace.setState({
    meta,
    nodes: [],
    edges: [],
    selectedNodeId: null,
    fileName: null,
    error: null,
    activeDocumentId: null,
    history: [],
    documents: [],
  })
}

function openEditor() {
  fireEvent.click(screen.getByRole('button', { name: 'Editor' }))
}

// React Flow renders via the ResizeObserver stub in test/setup.ts.
describe('App', () => {
  beforeEach(resetWorkspace)

  it('offers evaluations as a workspace view and keeps run activity in the Editor', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Evaluations' }))
    expect(
      screen.getByRole('heading', { name: 'Evaluations' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('main', { name: 'Canvas' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Run activity' }),
    ).not.toBeInTheDocument()
    openEditor()
    expect(screen.getByRole('main', { name: 'Canvas' })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Run activity' }),
    ).toHaveAttribute('aria-expanded', 'false')
  })

  it('keeps the AI assistant in reach from every view and the empty canvas', () => {
    useLive.setState({ serverUrl: 'http://draft-entry' })
    render(<App />)
    for (const view of ['Orchestrator', 'Evaluations', 'Datasets', 'Docs', 'Editor']) {
      fireEvent.click(screen.getByRole('button', { name: view }))
      fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }))
      const panel = screen.getByRole('complementary', { name: 'AI assistant' })
      fireEvent.click(within(panel).getByRole('button', { name: 'Hide' }))
      expect(panel).toHaveAttribute('data-open', 'false')
      expect(panel).toHaveAttribute('inert')
    }
    fireEvent.click(screen.getByRole('button', { name: 'Draft with AI' }))
    expect(
      screen.getByRole('complementary', { name: 'AI assistant' }),
    ).toBeVisible()
  })

  it('keeps the workspace quiet until the user opens run history', () => {
    render(<App />)
    openEditor()
    const activity = screen.getByRole('button', { name: 'Run activity' })
    expect(activity).toHaveAttribute('aria-expanded', 'false')
    expect(
      screen.queryByRole('group', { name: 'Activity view' }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'History' }))
    expect(activity).toHaveAttribute('aria-expanded', 'true')
    expect(
      screen.getByRole('button', { name: 'history', pressed: true }),
    ).toBeInTheDocument()
  })

  it('opens templates directly from the empty canvas (REQ-UI-20)', () => {
    render(<App />)
    expect(
      screen.getByRole('button', { name: 'Editor', pressed: true }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: 'Build workflows you can audit.' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Import workflow' }),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Browse templates' }))

    expect(
      screen.getByRole('dialog', { name: 'Workflow templates' }),
    ).toBeInTheDocument()
  })

  it('saves the credential-free first step and runs it only when requested', async () => {
    const entry = {
      id: 'list-files',
      name: 'List a folder',
      path: 'workflows/list-files/workflow.yaml',
      workflowId: 'list-files',
      version: '0.1.0',
      hash: 'starter',
      createdAt: '2026-12-09T00:00:00Z',
      updatedAt: '2026-12-09T00:00:00Z',
    }
    const create = vi
      .spyOn(client, 'createLibraryWorkflow')
      .mockResolvedValue(entry)
    const run = vi.spyOn(useLive.getState(), 'run').mockResolvedValue('started')
    try {
      render(<App />)
      fireEvent.click(screen.getByRole('button', { name: /^List a folder/ }))
      const runButton = await screen.findByRole('button', { name: 'Run' })
      expect(create).toHaveBeenCalledWith(
        expect.any(String),
        entry.name,
        expect.objectContaining({
          nodes: [
            {
              id: 'list-files',
              tool: {
                toolName: 'filesystem',
                input: { op: 'list', path: '.' },
              },
            },
          ],
        }),
      )
      expect(run).not.toHaveBeenCalled()
      expect(runButton).toBeEnabled()
      fireEvent.click(runButton)
      await waitFor(() =>
        expect(run).toHaveBeenCalledWith(
          entry.path,
          ['list-files'],
          undefined,
          undefined,
        ),
      )
    } finally {
      run.mockRestore()
      create.mockRestore()
    }
  })

  it('renames a tab inline and returns to the empty editor after closing it', async () => {
    render(<App />)
    openEditor()
    fireEvent.click(screen.getByRole('button', { name: 'New blank workflow' }))
    fireEvent.click(screen.getByRole('button', { name: 'Rename tab' }))
    const name = screen.getByRole('textbox', { name: 'Tab name' })
    fireEvent.change(name, { target: { value: 'Review queue' } })
    fireEvent.keyDown(name, { key: 'Enter' })
    fireEvent.click(
      await screen.findByRole('button', { name: 'Close Review queue' }),
    )
    expect(
      screen.getByRole('heading', { name: 'Build workflows you can audit.' }),
    ).toBeInTheDocument()
  })

  it('takes the user from the tour to a template when no workflow is open', () => {
    render(<App />)
    openEditor()
    fireEvent.click(screen.getByRole('button', { name: 'Take a guided tour' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Prepare run' }))
    expect(
      screen.getByRole('dialog', { name: 'Workflow templates' }),
    ).toBeInTheDocument()
  })

  it('renders the workspace shell after importing a workflow', () => {
    useWorkspace
      .getState()
      .importText(
        'id: demo\nversion: 1.0.0\nnodes:\n  - id: a\n    worker: wa@1.0.0\nedges: []\nbudget:\n  maxCostUsd: 1\n  maxTokens: 1\n  maxDurationMs: 1\n  maxRetriesPerNode: 0\n',
        'yaml',
      )
    render(<App />)
    openEditor()

    expect(screen.getByRole('heading', { name: 'Demo' })).toBeInTheDocument()
    expect(screen.getByRole('main', { name: /canvas/i })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'More workflow actions' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Details' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Run activity' }),
    ).toHaveAttribute('aria-expanded', 'false')
  })

  it('opens views and help from the keyboard, and Esc closes them (REQ-UI-49)', async () => {
    render(<App />)
    const views = screen.getByRole('navigation', { name: 'Workspace views' })
    fireEvent.keyDown(document.body, { key: '™', code: 'Digit2', altKey: true })
    expect(
      await within(views).findByRole('button', { name: /Orchestrator/, pressed: true }),
    ).toBeInTheDocument()

    fireEvent.keyDown(document.body, { key: '?', shiftKey: true })
    const help = await screen.findByRole('dialog', { name: 'Workspace help' })
    expect(within(help).getByText('1 to 5')).toBeInTheDocument()
    fireEvent(help, new Event('cancel', { cancelable: true }))
    await waitFor(() => expect(help).not.toBeInTheDocument())
  })

  it('shows a run on its own tab, then the workflow again (REQ-UI-45)', async () => {
    const workflow =
      'id: demo\nversion: 1.0.0\nnodes:\n  - id: a\n    worker: wa@1.0.0\nedges: []\nbudget:\n  maxCostUsd: 1\n  maxTokens: 1\n  maxDurationMs: 1\n  maxRetriesPerNode: 0\n'
    useWorkspace.getState().importText(workflow, 'yaml', 'demo.yaml')
    const live = reduceAll([
      {
        type: 'ExecutionStarted',
        timestamp: '2026-07-22T12:00:00.000Z',
        executionId: 'other-1',
        prevHash: 'x',
        payload: { workflow: 'other', version: '1.0.0' },
      },
    ])
    const previous = useLive.getState()
    render(<App />)
    await act(async () => {
      useLive.setState({
        tabs: [
          {
            id: 'other-1',
            label: 'other-1',
            live,
            connected: false,
            error: null,
            stop: null,
            audit: null,
            lastEventAt: null,
          },
        ],
      })
      await openRun('other-1')
    })
    try {
      const pressed = () =>
        within(screen.getByLabelText('Open work'))
          .getAllByRole('button', { pressed: true })
          .map((tab) => tab.textContent)
      // A run of another workflow never opens under this one's canvas.
      expect(pressed()).toEqual([expect.stringMatching(/^Other/)])
      fireEvent.click(
        within(screen.getByLabelText('Open work')).getByRole('button', { name: 'Demo' }),
      )
      expect(pressed()).toEqual(['Demo'])

      fireEvent.click(screen.getByRole('button', { name: /^Other/ }))
      expect(pressed()).toEqual([expect.stringMatching(/^Other/)])
      expect(
        screen.queryByRole('main', { name: 'Canvas' }),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Run' }),
      ).not.toBeInTheDocument()

      // The panel under the canvas closes: that run is not of this workflow.
      fireEvent.click(
        within(screen.getByLabelText('Open work')).getByRole('button', { name: 'Demo' }),
      )
      expect(screen.getByRole('main', { name: 'Canvas' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Run' })).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Run activity' }),
      ).toHaveAttribute('aria-expanded', 'false')
    } finally {
      act(() => useLive.setState(previous, true))
    }
  })

  it('opens one inspector for a selected node or workflow details and returns focus on close', () => {
    useWorkspace
      .getState()
      .importText(
        'id: demo\nversion: 1.0.0\nnodes:\n  - id: a\n    worker: wa@1.0.0\nedges: []\nbudget:\n  maxCostUsd: 1\n  maxTokens: 1\n  maxDurationMs: 1\n  maxRetriesPerNode: 0\n',
        'yaml',
      )
    render(<App />)
    openEditor()

    const details = screen.getByRole('button', { name: 'Details' })
    act(() => useWorkspace.getState().selectNode('a'))
    expect(screen.getAllByRole('complementary')).toHaveLength(1)
    expect(screen.getByLabelText('Name')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Close details' }))
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
    expect(details).toHaveFocus()

    fireEvent.click(details)
    expect(screen.getByText('Limits of a run')).toBeInTheDocument()
    expect(details).toHaveAttribute('aria-expanded', 'true')
  })

  it('says that a run leaves out the unsaved changes of an AI step', () => {
    useWorkspace
      .getState()
      .importText(
        'id: demo\nversion: 1.0.0\nnodes:\n  - id: a\n    worker: wa@1.0.0\nedges: []\nbudget:\n  maxCostUsd: 1\n  maxTokens: 1\n  maxDurationMs: 1\n  maxRetriesPerNode: 0\n',
        'yaml',
        'demo.yaml',
      )
    render(<App />)
    openEditor()
    expect(screen.queryByText(/has unsaved changes/)).not.toBeInTheDocument()
    const key = unsavedKeyOf(useLive.getState().serverUrl, useWorkspace.getState(), { id: 'a', worker: 'wa@1.0.0' })
    act(() => useUnsavedSteps.setState({ [key]: { draft: {} as Worker, schemaText: '' } }))
    const warning = screen.getByText('A has unsaved changes').parentElement!
    expect(warning).toHaveTextContent('A run uses its last saved version.')
    act(() => useUnsavedSteps.setState({}, true))
    expect(warning).not.toBeInTheDocument()
  })

  it('adds nodes and undoes authoring actions with keyboard shortcuts', () => {
    render(<App />)
    openEditor()

    fireEvent.keyDown(window, { key: 'w', metaKey: true })
    fireEvent.keyDown(window, { key: 't', metaKey: true })

    expect(useWorkspace.getState().workflow().nodes).toEqual([
      { id: 'ai-step', worker: 'ai-step@1.0.0' },
      { id: 'run-command', tool: { toolName: 'terminal', input: {} } },
    ])

    fireEvent.keyDown(window, { key: 'z', metaKey: true })

    expect(useWorkspace.getState().workflow().nodes).toEqual([
      { id: 'ai-step', worker: 'ai-step@1.0.0' },
    ])
  })

  it('persists a run setup and editor changes without starting an execution, then restores the tab', async () => {
    const workflow = {
      id: 'demo',
      version: '1.0.0',
      nodes: [{ id: 'a', worker: 'wa@1.0.0' }],
      edges: [],
      budget: {
        maxCostUsd: 1,
        maxTokens: 100,
        maxDurationMs: 1000,
        maxRetriesPerNode: 0,
      },
      inputs: [{ name: 'filePath', required: true }],
    }
    const entry: Awaited<ReturnType<typeof client.fetchLibrary>>[number] = {
      id: 'demo-copy',
      name: 'Team workflow',
      path: 'workflows/demo-copy/workflow.yaml',
      workflowId: 'demo',
      version: '1.0.0',
      hash: 'initial',
      createdAt: '2026-12-05T19:00:00Z',
      updatedAt: '2026-12-05T19:00:00Z',
    }
    const mocks = [
      vi
        .spyOn(client, 'fetchLibrary')
        .mockImplementation(async () => [{ ...entry }]),
      vi
        .spyOn(client, 'fetchLibraryWorkflow')
        .mockImplementation(async () => ({ entry: { ...entry }, workflow })),
      vi.spyOn(client, 'fetchSettings').mockResolvedValue({}),
    ]
    const saveSetup = vi
      .spyOn(client, 'saveLibraryRunSetup')
      .mockImplementation(async (_server, _id, setup) => {
        entry.runSetup = setup
        return { ...entry }
      })
    const saveWorkflow = vi
      .spyOn(client, 'saveLibraryWorkflow')
      .mockImplementation(async (_server, _id, saved) => {
        workflow.budget = saved.budget!
        entry.hash = 'saved'
        return { ...entry }
      })
    const run = vi.spyOn(useLive.getState(), 'run').mockResolvedValue('started')
    try {
      const first = render(<App />)
      fireEvent.click(screen.getByRole('button', { name: 'Orchestrator' }))
      await screen.findByRole('heading', { name: 'Team workflow' })
      fireEvent.click(
        screen.getByRole('button', { name: 'Prepare run for Team workflow' }),
      )
      const field = await screen.findByLabelText('File Path')
      fireEvent.change(field, { target: { value: 'go.mod' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save setup' }))
      await screen.findByText('Run setup saved to workspace.')
      expect(saveSetup).toHaveBeenCalledWith(expect.any(String), entry.id, {
        model: null,
        inputs: { filePath: 'go.mod' },
      })
      expect(run).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Close' }))
      expect(await screen.findByText(/1 saved input/)).toBeInTheDocument()
      openEditor()
      act(() =>
        useWorkspace.getState().setMeta({
          ...useWorkspace.getState().meta,
          budget: { ...workflow.budget, maxTokens: 5_000 },
        }),
      )
      await waitFor(
        () =>
          expect(saveWorkflow).toHaveBeenCalledWith(
            expect.any(String),
            entry.id,
            expect.objectContaining({
              budget: expect.objectContaining({ maxTokens: 5_000 }),
            }),
            'initial',
          ),
        { timeout: 3000 },
      )
      await screen.findByText('Saved')
      first.unmount()
      useWorkspace.setState({
        documents: [],
        activeDocumentId: null,
        nodes: [],
        edges: [],
        fileName: null,
      })
      render(<App />)
      openEditor()
      expect(
        screen.getByRole('heading', { name: 'Team workflow' }),
      ).toBeInTheDocument()
      expect(useWorkspace.getState().meta.budget.maxTokens).toBe(5_000)
      fireEvent.click(screen.getByRole('button', { name: /^Run$/ }))
      expect(await screen.findByLabelText('File Path')).toHaveValue('go.mod')
    } finally {
      for (const mock of [...mocks, saveSetup, saveWorkflow, run])
        mock.mockRestore()
    }
  })
})

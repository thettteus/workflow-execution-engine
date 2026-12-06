import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import App from './App'
import { useWorkspace } from './store'

function resetWorkspace() {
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

// React Flow renders via the ResizeObserver stub in test/setup.ts.
describe('App', () => {
  beforeEach(resetWorkspace)

  it('offers evaluations as a workspace view while run activity stays collapsed', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Evaluations' }))
    expect(
      screen.getByRole('heading', { name: 'Model evaluations' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('main', { name: 'Canvas' }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Run activity' }),
    ).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(screen.getByRole('button', { name: 'Workflows' }))
    expect(screen.getByRole('main', { name: 'Canvas' })).toBeInTheDocument()
  })

  it('keeps the workspace quiet until the user opens run history', () => {
    render(<App />)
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
      screen.getByRole('heading', { name: 'Run your first workflow.' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Import workflow' }),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Browse templates' }))

    expect(
      screen.getByRole('dialog', { name: 'Workflow templates' }),
    ).toBeInTheDocument()
  })

  it('renames a tab inline and returns to the home screen after closing it', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'New blank workflow' }))
    fireEvent.click(screen.getByRole('button', { name: 'Rename tab' }))
    const name = screen.getByRole('textbox', { name: 'Tab name' })
    fireEvent.change(name, { target: { value: 'Review queue' } })
    fireEvent.keyDown(name, { key: 'Enter' })
    fireEvent.click(screen.getByRole('button', { name: 'Close Review queue' }))
    expect(
      screen.getByRole('heading', { name: 'Run your first workflow.' }),
    ).toBeInTheDocument()
  })

  it('takes the user from the tour to a template when no workflow is open', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Take a guided tour' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Prepare run' }))
    expect(screen.getByRole('dialog', { name: 'Workflow templates' })).toBeInTheDocument()
  })

  it('renders the workspace shell after importing a workflow', () => {
    useWorkspace
      .getState()
      .importText(
        'id: demo\nversion: 1.0.0\nnodes:\n  - id: a\n    worker: wa@1.0.0\nedges: []\nbudget:\n  maxCostUsd: 1\n  maxTokens: 1\n  maxDurationMs: 1\n  maxRetriesPerNode: 0\n',
        'yaml',
      )
    render(<App />)

    expect(screen.getByRole('heading', { name: 'Demo' })).toBeInTheDocument()
    expect(screen.getByRole('main', { name: /canvas/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Import' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Details' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Run activity' }),
    ).toHaveAttribute('aria-expanded', 'false')
  })

  it('opens one inspector for a selected node or workflow details and returns focus on close', () => {
    useWorkspace
      .getState()
      .importText(
        'id: demo\nversion: 1.0.0\nnodes:\n  - id: a\n    worker: wa@1.0.0\nedges: []\nbudget:\n  maxCostUsd: 1\n  maxTokens: 1\n  maxDurationMs: 1\n  maxRetriesPerNode: 0\n',
        'yaml',
      )
    render(<App />)

    const details = screen.getByRole('button', { name: 'Details' })
    act(() => useWorkspace.getState().selectNode('a'))
    expect(screen.getAllByRole('complementary')).toHaveLength(1)
    expect(screen.getByText('Model and execution')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Close details' }))
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
    expect(details).toHaveFocus()

    fireEvent.click(details)
    expect(screen.getByText('Workflow budget')).toBeInTheDocument()
    expect(details).toHaveAttribute('aria-expanded', 'true')
  })

  it('adds nodes and undoes authoring actions with keyboard shortcuts', () => {
    render(<App />)

    fireEvent.keyDown(window, { key: 'w', metaKey: true })
    fireEvent.keyDown(window, { key: 't', metaKey: true })

    expect(useWorkspace.getState().workflow().nodes).toEqual([
      { id: 'worker-1', worker: 'worker-1@1.0.0' },
      { id: 'tool-1', tool: { toolName: 'terminal', input: {} } },
    ])

    fireEvent.keyDown(window, { key: 'z', metaKey: true })

    expect(useWorkspace.getState().workflow().nodes).toEqual([
      { id: 'worker-1', worker: 'worker-1@1.0.0' },
    ])
  })
})

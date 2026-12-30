import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Audit, LibraryEntry } from '../core/audit'
import { emptyLive } from '../core/live'
import * as liveClient from '../liveClient'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { Inspector } from './Inspector'

function b64(s: string): string {
  return btoa(unescape(encodeURIComponent(s)))
}

const workflow = {
  id: 'demo',
  version: '1.0.0',
  nodes: [{ id: 'review', worker: 'reviewer@1.0.0' }],
  edges: [],
  budget: {
    maxCostUsd: 1,
    maxTokens: 100,
    maxDurationMs: 1000,
    maxRetriesPerNode: 2,
  },
}

const audit: Audit = {
  executionId: 'demo-20260719T000000-aaaa',
  workflow,
  budget: workflow.budget,
  events: [
    {
      type: 'WorkerFinished',
      timestamp: '2026-07-19T00:00:02.000Z',
      executionId: 'demo-20260719T000000-aaaa',
      nodeId: 'review',
      prevHash: 'x',
      payload: { costUsd: 0.02, tokens: 10, contextHashes: ['h-diff'] },
    },
  ],
  nodes: {
    review: {
      state: 'succeeded',
      hash: 'h-review',
      type: 'json',
      content: b64('{"verdict":"approve","score":95,"issues":[]}'),
      costUsd: 0.02,
      tokens: 10,
    },
    diff: {
      state: 'succeeded',
      hash: 'h-diff',
      type: 'diff',
      content: b64(''),
    },
  },
  spentCostUsd: 0.02,
  spentTokens: 10,
  state: 'succeeded',
  workers: {
    'reviewer@1.0.0': {
      id: 'reviewer',
      version: '1.0.0',
      description: 'Reviews a diff for correctness.',
      objective:
        'Review a unified diff and report a bounded, structured verdict.',
      constraints: ['Judge only what the diff shows.'],
      tools: [],
      contextPolicy: { mode: 'diff-only' },
      contract: {
        goal: 'Produce a structured review verdict for the diff.',
        rules: ['Return at most five issues.'],
        outputSchema: {
          type: 'object',
          properties: { verdict: { enum: ['approve', 'request-changes'] } },
        },
        successCriteria: ['No critical defect is left unreported.'],
        maxRetries: 2,
      },
      model: { provider: 'openai', model: 'gpt-4o-mini' },
    },
  },
}

// diff/review nodes both have hash 'h-diff'/'h-review' — nodeIdForHash resolves
// the reviewer's admitted context hash ('h-diff') back to the 'diff' node id.
// The 'diff' node isn't itself a workflow node here (it stands in for an
// upstream artifact this test only needs by hash), which is fine: Inspector
// only looks it up via audit.nodes, never via workflow.nodes.

function selectReviewNode() {
  useWorkspace.setState({
    meta: { id: 'demo', version: '1.0.0', budget: workflow.budget },
    nodes: [
      {
        id: 'review',
        position: { x: 0, y: 0 },
        data: { node: workflow.nodes[0] },
      },
    ],
    edges: [],
    selectedNodeId: 'review',
    fileName: 'demo.yaml',
    error: null,
  })
}

describe('Inspector', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    // WorkerEditor (M1.14c) fetches a node's Worker independently of the
    // audit response (so editing works before any run) — mock it to return
    // the same Worker this file's `audit.workers` fixture already carries.
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      audit.workers!['reviewer@1.0.0'],
    ])
    useWorkspace.setState({
      meta: {
        id: 'untitled',
        version: '0.1.0',
        budget: {
          maxCostUsd: 0,
          maxTokens: 0,
          maxDurationMs: 0,
          maxRetriesPerNode: 0,
        },
      },
      nodes: [],
      edges: [],
      selectedNodeId: null,
      fileName: null,
      error: null,
      history: [],
    })
    useLive.setState({
      live: emptyLive(),
      audit: null,
      connected: false,
      error: null,
    })
  })

  it('shows workflow metadata and the Budget form when no node is selected', () => {
    render(<Inspector />)
    expect(screen.getByText('Workflow')).toBeInTheDocument()
  })

  it('keeps the unsaved edits of each step apart, also when a step is renamed', async () => {
    const reviewer = { ...audit.workers!['reviewer@1.0.0'] }
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([reviewer])
    const { importText, selectNode, undo } = useWorkspace.getState()
    const nodes = ['one', 'two'].map((id) => ({ id, worker: 'reviewer@1.0.0' }))
    importText(JSON.stringify({ ...workflow, nodes }), 'json', 'shared.json')
    render(<Inspector />)
    const instructions = () => screen.findByLabelText('Instructions')
    const look = (id: string) => act(() => selectNode(id))

    look('two')
    fireEvent.change(await instructions(), { target: { value: 'Only for two' } })
    look('one')
    expect(await instructions()).toHaveValue(reviewer.objective)
    look('two')
    expect(await instructions()).toHaveValue('Only for two')

    const name = screen.getByLabelText('Name')
    fireEvent.change(name, { target: { value: 'Second' } })
    fireEvent.blur(name)
    expect(useWorkspace.getState().selectedNodeId).toBe('second')
    expect(await instructions()).toHaveValue('Only for two')
    act(undo)
    look('two')
    expect(await instructions()).toHaveValue('Only for two')
  })

  it('names what a step read, wherever the inputs of the run are in the record', () => {
    for (const contextHashes of [['h-diff', 'h-question'], ['h-question', 'h-diff']]) {
      selectReviewNode()
      const nodes = [
        { ...workflow.nodes[0], contextPolicy: { mode: 'parent-only' as const, params: { inputs: ['question'] } } },
      ]
      const events = [{ ...audit.events[0], payload: { ...audit.events[0].payload, contextHashes } }]
      useLive.setState({ audit: { ...audit, workflow: { ...workflow, nodes }, events } })
      const { unmount } = render(<Inspector />)
      const names = contextHashes.map((hash) => (hash === 'h-diff' ? 'Diff' : 'Question'))
      expect(screen.getByText(names.join(', '))).toBeInTheDocument()
      unmount()
    }
  })

  it('says when connected steps are there but none is chosen', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([])
    const nodes = [
      { id: 'one', worker: 'a@1.0.0' },
      { id: 'two', worker: 'b@1.0.0', contextPolicy: { mode: 'artifacts', params: { artifacts: [] } } },
    ]
    useWorkspace
      .getState()
      .importText(JSON.stringify({ ...workflow, nodes, edges: [{ from: 'one', to: 'two' }] }), 'json')
    useWorkspace.getState().selectNode('two')
    render(<Inspector />)
    expect(await screen.findByText('Nothing chosen')).toBeInTheDocument()
  })

  it('edits a manually created node definition in place', async () => {
    useWorkspace.getState().addNode({ id: 'manual', worker: 'manual@1.0.0' })
    render(<Inspector />)

    const idInput = screen.getByLabelText('Name')
    expect(idInput).toHaveValue('Manual')
    fireEvent.change(idInput, { target: { value: 'Análise v1.2' } })
    fireEvent.blur(idInput)
    // An ID that ${step.field} can point to, whatever was typed.
    expect(useWorkspace.getState().nodes[0].id).toBe('analise-v1-2')

    fireEvent.change(await screen.findByLabelText('Definition in use'), {
      target: { value: 'analysis-worker@1.0.0' },
    })
    expect(useWorkspace.getState().workflow().nodes[0].worker).toBe(
      'analysis-worker@1.0.0',
    )

    fireEvent.change(screen.getByLabelText('Step type'), {
      target: { value: 'tool' },
    })
    fireEvent.change(screen.getByLabelText('Tool'), {
      target: { value: 'shell' },
    })
    const input = screen.getByLabelText('Settings as JSON')
    fireEvent.change(input, { target: { value: '{ "command": "pwd" }' } })
    fireEvent.blur(input)

    expect(useWorkspace.getState().workflow().nodes[0]).toEqual({
      id: 'analise-v1-2',
      tool: { toolName: 'shell', input: { command: 'pwd' } },
    })
  })

  it('edits a Files step as a form and names the folder its path resolves against', async () => {
    const files = {
      ...workflow,
      nodes: [{ id: 'files', tool: { toolName: 'filesystem', input: { op: 'list', path: '.' } } }],
    }
    useWorkspace.setState({ documents: [], activeDocumentId: null, nodes: [], edges: [], fileName: null })
    useWorkspace.getState().importText(JSON.stringify(files), 'json', 'workflows/files/workflow.yaml', { id: 'files', name: 'Files' })
    useWorkspace.getState().selectNode('files')
    useLive.setState({ serverUrl: 'http://wee.test' })
    vi.spyOn(liveClient, 'fetchLibraryWorkflow').mockResolvedValue({
      entry: {} as LibraryEntry,
      workflow: files,
      access: { workspaceRoot: '/home/me/repo', configFile: '/home/me/wee.yaml', commands: [], hosts: [], timeoutMs: 30000 },
    })
    render(<Inspector />)

    expect(await screen.findByTitle('/home/me/repo')).toHaveTextContent('repo')
    fireEvent.change(screen.getByLabelText('Folder'), { target: { value: 'src' } })
    fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'write' } })
    fireEvent.change(screen.getByLabelText('Content'), { target: { value: 'hi' } })
    expect(useWorkspace.getState().workflow().nodes[0].tool).toEqual({
      toolName: 'filesystem',
      input: { op: 'write', path: 'src', content: 'hi' },
    })
  })

  it("shows the run's resolved Inputs (REQ-INPUT-01) when the loaded audit has any", () => {
    useLive.setState({
      audit: { ...audit, inputs: { prUrl: 'https://example.com/42' } },
    })
    render(<Inspector />)
    expect(screen.getByText('Inputs (this run)')).toBeInTheDocument()
    expect(screen.getByText('prUrl')).toBeInTheDocument()
    expect(screen.getByText('https://example.com/42')).toBeInTheDocument()
  })

  it('omits the Inputs section when the audit has none', () => {
    render(<Inspector />)
    expect(screen.queryByText('Inputs (this run)')).not.toBeInTheDocument()
  })

  it('answers "what did this Worker see, and what did it produce" in one click (REQ-UI-03/04)', async () => {
    selectReviewNode()
    useLive.setState((s) => ({
      live: {
        ...s.live,
        nodes: {
          review: {
            id: 'review',
            status: 'succeeded',
            costUsd: 0.02,
            tokens: 10,
            cached: false,
            retries: 0,
            turns: [{ from: 1000, to: 3000 }],
          },
        },
      },
      audit,
    }))

    render(<Inspector />)

    // A step opens on its setup; what it did is one press away, and stays the
    // choice for the next step.
    const outcome = screen.getByText('Succeeded')
    expect(outcome).not.toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Result' }))
    expect(outcome).toBeVisible()

    // Goal (Worker.objective) and Contract are now an editable WorkerEditor
    // (M1.14c) — its fields are populated once the (mocked) fetch resolves.
    await waitFor(() =>
      expect(
        screen.getByDisplayValue(/Review a unified diff and report a bounded/),
      ).toBeInTheDocument(),
    )
    expect(
      screen.getByDisplayValue(
        'Produce a structured review verdict for the diff.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByDisplayValue('Return at most five issues.'),
    ).toBeInTheDocument()
    expect(screen.getByText(/"verdict"/)).toBeInTheDocument()
    // No ContractViolation events recorded.
    expect(screen.queryByText(/wee asked again/)).not.toBeInTheDocument()
    // Resolved context: the admitted hash resolves back to the 'diff' node.
    expect(screen.getAllByText('Diff')[0]).toBeVisible()
    // Duration, cost, tokens.
    expect(screen.getByText('2.0s · $0.0200 · 10 tokens')).toBeVisible()
    // Execution identity comes from the frozen Worker snapshot, not only the
    // editor's current disk copy (REQ-UI-18/19).
    expect(
      screen.getByText('Reviews a diff for correctness.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Model used')).toBeInTheDocument()
    expect(screen.getByText('openai')).toBeInTheDocument()
    expect(screen.getAllByText('gpt-4o-mini').length).toBeGreaterThan(0)
    // Artifact viewer presents the review semantically, not as raw JSON.
    expect(screen.getByText('approve')).toBeInTheDocument()
    expect(screen.getByText('95/100')).toBeInTheDocument()
    expect(screen.getByText('No actionable findings.')).toBeInTheDocument()
    expect(screen.queryByText('verdict:')).not.toBeInTheDocument()
    // The node's own event history.
    expect(screen.getByText('WorkerFinished')).toBeInTheDocument()
    // This node has no policy of its own, so it shows the Worker's default.
    expect(screen.getByLabelText('What this step can read')).toHaveValue('diff-only')
  })

  it('auto-saves a selected model and pins its version in the saved workflow (REQ-UI-34)', async () => {
    useWorkspace.setState({ documents: [], activeDocumentId: null, nodes: [], edges: [], fileName: null })
    useWorkspace.getState().importText(JSON.stringify(workflow), 'json', 'workflows/demo/workflow.yaml', { id: 'demo', name: 'Demo' })
    useWorkspace.getState().selectNode('review')
    const original = audit.workers!['reviewer@1.0.0']
    vi.mocked(liveClient.fetchWorkerVersions).mockResolvedValue([original])
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    vi.spyOn(liveClient, 'fetchLocalModels').mockResolvedValue([])
    vi.spyOn(liveClient, 'fetchConnectionModels').mockResolvedValue(['gpt-4o-mini', 'gpt-4.1'])
    const saved = { ...original, version: '1.0.1', model: { ...original.model, model: 'gpt-4.1' } }
    const writeWorker = vi.spyOn(liveClient, 'saveWorker').mockResolvedValue(saved)
    const writeWorkflow = vi.spyOn(liveClient, 'saveLibraryWorkflow').mockResolvedValue({
      id: 'demo', name: 'Demo', path: 'workflows/demo/workflow.yaml', workflowId: 'demo', version: '1.0.0',
      hash: 'hash', createdAt: '', updatedAt: '',
    })

    render(<Inspector />)
    // The list arrives from the provider; until then the field is a typed id.
    await screen.findByRole('option', { name: 'gpt-4.1' })
    const model = screen.getByRole('combobox', { name: 'Model' })
    fireEvent.change(model, { target: { value: 'gpt-4.1' } })
    expect(await screen.findByText('Model saved')).toBeInTheDocument()
    expect(writeWorker).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ model: saved.model }), 'workflows/demo')
    expect(writeWorkflow).toHaveBeenCalledWith(expect.any(String), 'demo', expect.objectContaining({
      nodes: [expect.objectContaining({ id: 'review', worker: 'reviewer@1.0.1' })],
    }), undefined)
    expect(useWorkspace.getState().workflow().nodes[0].worker).toBe('reviewer@1.0.1')
  })

  it('prefers the frozen resolved model over a later authored model (REQ-UI-19)', async () => {
    selectReviewNode()
    vi.mocked(liveClient.fetchWorkerVersions).mockResolvedValue([
      {
        ...audit.workers!['reviewer@1.0.0'],
        description: 'Later authored copy',
        model: { provider: 'openai', model: 'gpt-4.1' },
      },
    ])
    useLive.setState({
      audit: {
        ...audit,
        workers: {
          'reviewer@1.0.0': {
            ...audit.workers!['reviewer@1.0.0'],
            description: 'Frozen Kimi reviewer',
            model: { provider: 'kimi-prod', model: 'kimi-k2.6' },
          },
        },
        connectionRefs: {
          'kimi-prod': {
            id: 'kimi-prod',
            label: 'Kimi production',
            kind: 'model-provider',
            type: 'openai-compatible',
            baseUrl: 'https://api.moonshot.ai/v1',
          },
        },
      },
    })

    render(<Inspector />)
    expect(screen.getByText('Frozen Kimi reviewer')).toBeInTheDocument()
    expect(screen.getByText('kimi-prod')).toBeInTheDocument()
    expect(
      screen.getByText('Kimi production · openai-compatible'),
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(
        screen.getByDisplayValue('Later authored copy'),
      ).toBeInTheDocument(),
    )
    const resolvedModelField = screen.getByText('Model', { selector: 'dt' }).parentElement
    expect(resolvedModelField).toHaveTextContent('kimi-k2.6')
    expect(resolvedModelField).not.toHaveTextContent('gpt-4.1')
  })

  it('shows deterministic tool identity with explicit no-model and recorded version', () => {
    const toolWorkflow = {
      ...workflow,
      nodes: [{ id: 'test', tool: { toolName: 'terminal', input: {} } }],
    }
    useWorkspace.setState({
      meta: { id: 'demo', version: '1.0.0', budget: workflow.budget },
      nodes: [
        {
          id: 'test',
          position: { x: 0, y: 0 },
          data: { node: toolWorkflow.nodes[0] },
        },
      ],
      edges: [],
      selectedNodeId: 'test',
      fileName: 'demo.yaml',
    })
    useLive.setState({
      audit: {
        ...audit,
        workflow: toolWorkflow,
        events: [
          {
            type: 'ToolCalled',
            timestamp: 't',
            executionId: audit.executionId,
            nodeId: 'test',
            prevHash: 'x',
            payload: { tool: 'terminal', version: '1.0.0' },
          },
        ],
      },
    })

    render(<Inspector />)
    expect(screen.getByText('terminal 1.0.0 · No model used')).toBeInTheDocument()
    expect(screen.queryByText(/\$0\.0000|0 tokens/)).not.toBeInTheDocument()
    expect(screen.getByText('Terminal')).toBeInTheDocument()
  })

  it('shows a contract-violation summary when the node retried', () => {
    selectReviewNode()
    useLive.setState((s) => ({
      live: {
        ...s.live,
        nodes: {
          review: {
            id: 'review',
            status: 'succeeded',
            costUsd: 0.02,
            tokens: 10,
            cached: false,
            retries: 1,
            turns: [],
          },
        },
      },
      audit: {
        ...audit,
        events: [
          {
            type: 'ContractViolation',
            timestamp: 't',
            executionId: 'x',
            nodeId: 'review',
            prevHash: '',
            payload: { error: 'missing field verdict' },
          },
          ...audit.events,
        ],
      },
    }))

    render(<Inspector />)
    expect(
      screen.getByText(/One answer did not have the right fields, so wee asked again/),
    ).toBeInTheDocument()
  })

  it('says on the setup of a failed step that it failed, and opens the reason', () => {
    selectReviewNode()
    useLive.setState((s) => ({
      live: {
        ...s.live,
        nodes: {
          review: {
            id: 'review', status: 'failed', error: 'the model did not answer',
            costUsd: 0, tokens: 0, cached: false, retries: 0, turns: [],
          },
        },
      },
    }))
    render(<Inspector />)
    fireEvent.click(screen.getByRole('button', { name: /This step failed in the run/ }))
    expect(screen.getByText('Failed')).toBeVisible()
    expect(screen.getByText('the model did not answer', { selector: 'pre' })).toBeVisible()
  })
})

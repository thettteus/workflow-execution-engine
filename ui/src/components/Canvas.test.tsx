import { Position } from '@xyflow/react'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAssistant } from '../assistantStore'
import { openingViewport, showsAStep, viewWithStep } from '../core/canvas'
import * as liveClient from '../liveClient'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { Canvas } from './Canvas'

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
    nodes: [
      {
        id: 'a',
        position: { x: 0, y: 0 },
        data: { node: { id: 'a', worker: 'a@1.0.0' } },
      },
    ],
    edges: [],
    selectedNodeId: null,
    fileName: null,
    error: null,
    activeDocumentId: 'untitled',
    history: [],
    documents: [
      {
        id: 'untitled',
        label: 'untitled',
        meta,
        nodes: [],
        edges: [],
        fileName: null,
        dirty: false,
      },
    ],
  })
}

describe('Canvas', () => {
  beforeEach(resetWorkspace)

  it('shows the model each Worker node declares (REQ-UI-33)', async () => {
    useLive.setState({ serverUrl: 'http://models-a' })
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      {
        id: 'a',
        version: '1.0.0',
        objective: '',
        constraints: [],
        tools: [],
        contextPolicy: { mode: 'full' },
        contract: {
          goal: '',
          rules: [],
          outputSchema: {},
          successCriteria: [],
          maxRetries: 0,
        },
        model: { provider: 'local', model: 'mlx-community/Qwen3-4B-4bit' },
      },
    ])
    render(<Canvas />)

    expect(
      await screen.findByText('mlx-community/Qwen3-4B-4bit'),
    ).toBeInTheDocument()
    const model = within(screen.getByLabelText('Model for step a'))
    expect(
      model.getByTitle('Model: local · mlx-community/Qwen3-4B-4bit'),
    ).toBeInTheDocument()
    expect(screen.getByTitle('Small model. Use shorter inputs with it.')).toHaveTextContent('small model')
    expect(
      screen.queryByLabelText('Execution of step a'),
    ).not.toBeInTheDocument()
  })

  it('says that Run chooses the model of a step that names none (REQ-UI-33)', async () => {
    useLive.setState({ serverUrl: 'http://models-b' })
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([])
    render(<Canvas />)

    expect(
      await screen.findByText('Model chosen in Run'),
    ).toBeInTheDocument()
  })

  it('keeps the canvas tools together and maps only larger graphs', () => {
    const { container, unmount } = render(<Canvas />)

    expect(container.querySelector('.wee-flow')).toBeInTheDocument()
    expect(
      screen.getByRole('group', { name: 'Canvas tools' }),
    ).toBeInTheDocument()
    expect(container.querySelector('.wee-flow-minimap')).not.toBeInTheDocument()
    unmount()

    useWorkspace.setState({
      nodes: Array.from({ length: 9 }, (_, i) => ({
        id: `n${i}`,
        position: { x: i * 300, y: 0 },
        data: { node: { id: `n${i}`, worker: `n${i}@1.0.0` } },
      })),
    })
    const larger = render(<Canvas />)
    expect(
      larger.container.querySelector('.wee-flow-minimap'),
    ).toBeInTheDocument()
  })

  it('says each condition and which connections a finished run followed (REQ-UI-52)', async () => {
    const at = (id: string, x: number, y: number) => ({
      id,
      position: { x, y },
      width: 224,
      height: 120,
      measured: { width: 224, height: 120 },
      handles: [
        { type: 'target' as const, position: Position.Left, x: 0, y: 28 },
        { type: 'source' as const, position: Position.Right, x: 224, y: 28 },
      ],
      data: { node: { id, tool: { toolName: 'filesystem', input: {} } } },
    })
    useWorkspace.setState({
      nodes: [at('check', 0, 80), at('ship', 340, 0), at('fix', 340, 160)],
      edges: [
        {
          id: 'yes',
          source: 'check',
          target: 'ship',
          data: { condition: { path: 'approved', op: 'truthy' } },
        },
        {
          id: 'no',
          source: 'check',
          target: 'fix',
          data: { condition: { path: 'approved', op: 'eq', value: false } },
        },
      ],
    })
    const before = useLive.getState().live
    const ran = (id: string) => ({
      id, status: 'succeeded' as const, turns: [], costUsd: 0, tokens: 0, cached: false, retries: 0,
    })
    useLive.setState({
      live: {
        ...before,
        workflow: 'untitled',
        state: 'succeeded',
        nodes: { check: ran('check'), ship: ran('ship') },
      },
    })
    render(<Canvas />)

    expect(await screen.findByText('if approved')).toBeInTheDocument()
    expect(screen.getByText('if not approved')).toBeInTheDocument()
    expect(
      screen.getByLabelText('check to ship, if approved, followed'),
    ).toBeInTheDocument()
    expect(
      screen.getByLabelText('check to fix, if not approved, not followed'),
    ).toBeInTheDocument()
    expect(
      within(screen.getByLabelText('Execution of step fix')).getByText('not run'),
    ).toBeInTheDocument()
    act(() => useLive.setState({ live: before }))
  })

  it('offers a model-free first step before asking for a model connection', async () => {
    useWorkspace.setState({ nodes: [] })
    vi.spyOn(liveClient, 'fetchLocalModels').mockResolvedValue([])
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({
      OPENAI_API_KEY: false,
      ANTHROPIC_API_KEY: false,
    })
    const settings = vi
      .spyOn(liveClient, 'fetchSettings')
      .mockResolvedValue({ connections: [] })
    const onOpenSettings = vi.fn()

    useLive.setState({ serverUrl: 'http://setup-none' })
    const first = render(<Canvas onOpenSettings={onOpenSettings} />)
    expect(screen.getByRole('button', { name: /^List a folder/ })).toBeEnabled()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Set up a model' }),
    )
    expect(onOpenSettings).toHaveBeenCalled()
    first.unmount()

    // A connection with no key env is keyless, so it counts as ready.
    settings.mockResolvedValue({
      connections: [
        {
          id: 'lab',
          label: 'Lab server',
          kind: 'model-provider',
          type: 'openai-compatible',
          baseUrl: 'http://127.0.0.1:8080/v1',
        },
      ],
    })
    useLive.setState({ serverUrl: 'http://setup-keyless' })
    render(<Canvas onOpenSettings={onOpenSettings} />)
    expect(await screen.findByRole('button', { name: /^AI step/ })).toBeEnabled()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Set up a model' })).not.toBeInTheDocument())
  })

  it('adds a step from the dock and undoes a delete from its notice', () => {
    render(<Canvas />)
    fireEvent.click(screen.getByRole('button', { name: /Add step/ }))
    fireEvent.click(screen.getByRole('option', { name: /Get from a URL/ }))
    expect(useWorkspace.getState().nodes.map((n) => n.id)).toEqual([
      'a',
      'get-url',
    ])

    // React Flow hides unmeasured nodes in jsdom, so find by label, not role.
    fireEvent.click(screen.getByLabelText('Actions for step get-url'))
    fireEvent.click(screen.getByText('Delete step'))
    expect(useWorkspace.getState().nodes.map((n) => n.id)).toEqual(['a'])
    expect(screen.getByRole('status')).toHaveTextContent('Deleted Get URL')
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(useWorkspace.getState().nodes.map((n) => n.id)).toEqual([
      'a',
      'get-url',
    ])
    expect(screen.queryByText('Deleted Get URL')).not.toBeInTheDocument()
  })

  it('finds a step by what it does and adds it from the card (REQ-UI-50)', () => {
    render(<Canvas />)
    fireEvent.click(screen.getByLabelText('Add a step after a'))
    const list = screen.getByRole('dialog', { name: 'Add a step' })
    expect(within(list).getAllByRole('option')).toHaveLength(14)
    fireEvent.change(within(list).getByRole('combobox'), { target: { value: 'npm' } })
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual([
      expect.stringContaining('Run a command'),
    ])
    fireEvent.keyDown(within(list).getByRole('combobox'), { key: 'Enter' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(useWorkspace.getState().edges.map((e) => [e.source, e.target])).toEqual([['a', 'run-command']])
    expect(screen.getByText('Type the command')).toBeInTheDocument()
  })

  it('saves a model picked on the step as a new step version', async () => {
    useLive.setState({ serverUrl: 'http://models-pick' })
    const worker = {
      id: 'a',
      version: '1.0.0',
      objective: '',
      constraints: [],
      tools: [],
      contextPolicy: { mode: 'full' },
      contract: {
        goal: '',
        rules: [],
        outputSchema: {},
        successCriteria: [],
        maxRetries: 0,
      },
      model: { provider: 'openai', model: 'gpt-4o-mini' },
    }
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([worker])
    vi.spyOn(liveClient, 'fetchConnectionModels').mockResolvedValue([
      'gpt-4o-mini',
      'gpt-4.1',
    ])
    const save = vi
      .spyOn(liveClient, 'saveWorker')
      .mockImplementation(async (_server, w) => ({ ...w, version: '1.0.1' }))
    // The open document holds the same step the canvas shows, as in the app.
    useWorkspace.setState((s) => ({
      documents: s.documents.map((d) => ({ ...d, nodes: s.nodes })),
    }))
    render(<Canvas />)

    // React Flow hides unmeasured nodes in jsdom, so find by label, not role.
    const picker = await screen.findByLabelText('Change model of step a')
    await within(picker).findByText('gpt-4.1', { selector: 'option' })
    fireEvent.change(picker, { target: { value: 'gpt-4.1' } })

    await waitFor(() =>
      expect(useWorkspace.getState().nodes[0].data.node.worker).toBe('a@1.0.1'),
    )
    expect(save).toHaveBeenCalledWith(
      'http://models-pick',
      expect.objectContaining({
        model: { provider: 'openai', model: 'gpt-4.1' },
      }),
      '',
    )
  })

  it('opens a workflow whole when readable, or at its first steps', () => {
    const node = useWorkspace.getState().nodes[0]
    const row = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        ...node,
        id: String(i),
        position: { x: i * 320, y: 0 },
      }))
    const small = openingViewport(row(2), 1400, 800)
    expect(small.zoom).toBe(1)
    expect(small.x).toBeGreaterThan(92)

    const whole = openingViewport(row(5), 1500, 800)
    expect(whole.zoom).toBeLessThan(1)
    expect(whole.x + (4 * 320 + 240) * whole.zoom).toBeLessThan(1500)

    expect(openingViewport(row(30), 1400, 800)).toMatchObject({ x: 92, zoom: 0.8 })

    // A kept place is only used while there is a step to see there.
    expect(showsAStep(row(2), { x: 100, y: 100, zoom: 1 }, 1400, 800)).toBe(true)
    expect(showsAStep(row(2), { x: -900, y: 100, zoom: 1 }, 1400, 800)).toBe(false)

    // A step in clear view moves nothing. Under a panel or the dock, it comes out.
    const view = { x: 100, y: 200, zoom: 1 }
    expect(viewWithStep(row(3)[1], view, 1400, 800)).toBe(view)
    // No further than it takes: the step stands next to the panel, after the ones before it.
    expect(viewWithStep(row(3)[2], view, 900, 800)).toEqual({ x: 900 - 96 - 880, y: 200, zoom: 1 })
    for (const [width, height] of [[500, 800], [1400, 240], [390, 740]]) {
      const moved = viewWithStep(row(3)[2], view, width, height)
      expect(moved.x + 640).toBeGreaterThanOrEqual(20)
      expect(moved.x + 640).toBeLessThan(width)
      expect(moved.y).toBeGreaterThanOrEqual(64)
      expect(moved.y).toBeLessThan(height)
    }
  })

  it('goes back to where it was when a panel closes or another workflow was open (REQ-UI-64)', async () => {
    const [node] = useWorkspace.getState().nodes
    const row = Array.from({ length: 4 }, (_, i) => ({ ...node, id: `s${i}`, position: { x: i * 320, y: 0 }, data: { node: { id: `s${i}`, worker: 'a@1.0.0' } } }))
    useWorkspace.setState({ nodes: row })
    let width = 1400
    const size = (name: string, value: () => number) =>
      Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: value })
    size('offsetWidth', () => width)
    size('clientWidth', () => width)
    size('offsetHeight', () => 800)
    try {
      const place = () => document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform
      const { rerender, unmount } = render(<Canvas />)
      await waitFor(() => expect(place()).toContain('scale(1)'))
      const home = place()
      // A narrow canvas beside a panel hides the last step.
      width = 700
      act(() => void window.dispatchEvent(new Event('resize')))
      rerender(<Canvas focus="s3" />)
      await waitFor(() => expect(place()).not.toBe(home))
      width = 1400
      act(() => void window.dispatchEvent(new Event('resize')))
      rerender(<Canvas />)
      await waitFor(() => expect(place()).toBe(home))

      unmount()
      width = 700
      render(<Canvas />)
      await waitFor(() => expect(place()).toBe(home))
    } finally {
      for (const name of ['offsetWidth', 'offsetHeight', 'clientWidth'])
        Reflect.deleteProperty(HTMLElement.prototype, name)
    }
  })

  it('counts the dock where it is now, not where it was when the page loaded', () => {
    const steps = useWorkspace.getState().nodes.slice(0, 1)
    vi.stubGlobal('innerWidth', 1400)
    const wide = openingViewport(steps, 300, 740)
    vi.stubGlobal('innerWidth', 390)
    expect(openingViewport(steps, 300, 740).x).toBeLessThan(wide.x)
    vi.unstubAllGlobals()
  })

  it('says that a command failed though the run went on, and shows its line as text (REQ-UI-63)', () => {
    const { nodes } = useWorkspace.getState()
    const tool = { toolName: 'terminal', input: { command: 'npm', args: ['test'] } }
    useWorkspace.setState({ nodes: [{ ...nodes[0], data: { node: { id: 'a', tool } } }] })
    const before = useLive.getState()
    const output = { command: 'npm', exitCode: 1, passed: false, stdout: 'FAIL a.test', stderr: '', durationMs: 1 }
    useLive.setState({
      live: {
        ...before.live,
        workflow: 'untitled',
        state: 'succeeded',
        nodes: { a: { id: 'a', status: 'succeeded', turns: [], costUsd: 0, tokens: 0, cached: false, retries: 0 } },
      },
      audit: {
        workflow: { nodes: [{ id: 'a', tool }] },
        nodes: { a: { state: 'succeeded', type: 'test-result', hash: 'h', content: btoa(JSON.stringify(output)) } },
      } as never,
    })
    render(<Canvas />)
    expect(screen.getByText('Run a command')).toBeInTheDocument()
    expect(screen.getByText('npm test')).toBeInTheDocument()
    const line = within(screen.getByLabelText('Execution of step a'))
    expect(line.getByText(/exit code 1/)).toBeInTheDocument()
    expect(line.queryByText(/done/)).not.toBeInTheDocument()
    expect(screen.getByText('FAIL a.test')).toBeInTheDocument()
    useLive.setState({ live: before.live, audit: before.audit })
  })

  it('names the model that took over when the first one gave the wrong format (REQ-ROUTE-03)', () => {
    const before = useLive.getState().live
    useLive.setState({
      live: {
        ...before,
        workflow: 'untitled',
        state: 'succeeded',
        nodes: {
          a: { id: 'a', status: 'succeeded', turns: [], costUsd: 0.0125, tokens: 11403, cached: false, retries: 1, escalations: 1, model: 'gpt-4.1' },
        },
      },
    })
    render(<Canvas />)
    const line = within(screen.getByLabelText('Execution of step a'))
    expect(line.getByTitle(/did not have the format this step asks for, so gpt-4.1 answered instead/)).toHaveTextContent('gpt-4.1')
    expect(line.getByTitle('11,403 tokens')).toHaveTextContent('$0.0125')
    expect(line.queryByText(/tok$/)).toBeNull()
    act(() => useLive.setState({ live: before }))
  })

  it('says on the step what AI does to it', () => {
    const server = useLive.getState().serverUrl
    useWorkspace.setState((s) => ({
      documents: s.documents.map((doc) => ({ ...doc, libraryId: 'lib' })),
    }))
    const turn = { id: 't', state: 'working', step: 'a' }
    useAssistant.setState({
      conversations: [
        { id: 'c', server, libraryId: 'lib', text: '', without: [], at: 0, turns: [turn] },
      ] as never,
    })
    render(<Canvas />)
    expect(screen.getByText('AI is writing')).toBeInTheDocument()
    act(() =>
      useAssistant.setState({
        conversations: [],
        landed: { libraryId: 'lib', steps: ['a'] },
      }),
    )
    expect(screen.getByText('Changed by AI')).toBeInTheDocument()
    act(() => useAssistant.setState({ landed: undefined }))
    expect(screen.queryByText('Changed by AI')).not.toBeInTheDocument()
  })

  it('brings a connection that only hands over data forward with its step (REQ-UI-52)', async () => {
    const at = (id: string, x: number) => ({
      id,
      position: { x, y: 0 },
      width: 240,
      height: 120,
      measured: { width: 240, height: 120 },
      handles: [
        { type: 'target' as const, position: Position.Left, x: 0, y: 28 },
        { type: 'source' as const, position: Position.Right, x: 240, y: 28 },
      ],
      data: { node: { id, tool: { toolName: 'filesystem', input: {} } } },
    })
    const edge = (source: string, target: string) => ({
      id: `${source}-${target}`, source, target,
    })
    useWorkspace.setState({
      nodes: [at('a', 0), at('b', 320), at('c', 640)],
      edges: [edge('a', 'b'), edge('b', 'c'), edge('a', 'c')],
    })
    render(<Canvas />)
    const line = async (label: string) =>
      (await screen.findByLabelText(label)).querySelector('.step-edge')
    expect(await line('a to c')).toHaveAttribute('data-quiet', 'true')
    expect(await line('a to b')).toHaveAttribute('data-quiet', 'false')

    act(() => useWorkspace.getState().selectNode('c'))
    expect(await line('a to c')).toHaveAttribute('data-quiet', 'false')
    expect(await line('a to c')).toHaveAttribute('data-focus', 'on')
    expect(await line('a to b')).toHaveAttribute('data-focus', 'off')
  })

  it('arranges the active workflow when requested from the canvas', () => {
    useWorkspace
      .getState()
      .onNodesChange([
        { type: 'position', id: 'a', position: { x: 640, y: 300 } },
      ])
    render(<Canvas />)
    fireEvent.click(screen.getByRole('button', { name: 'Arrange steps' }))

    expect(useWorkspace.getState().nodes[0].position).toEqual({ x: 0, y: 0 })
  })
})

describe('A draft on the canvas (REQ-UI-70)', () => {
  const workflow = (...ids: string[]) =>
    ({ id: 'w', version: '1', budget: {}, edges: [], nodes: ids.map((id) => ({ id, tool: { toolName: 'git', input: { op: 'status' } } })) }) as never
  const wait = (more = {}) => {
    const { serverUrl } = useLive.getState()
    const turn = {
      id: 't1', text: 'Change it.', target: 'All', with: [], model: 'm', startedAt: 1, state: 'done', attempts: [],
      result: {
        draft: { workflow: workflow('a', 'n'), workers: [] },
        base: { workflow: workflow('a', 'b'), workers: [] },
        changes: [{ op: 'changed', target: 'node a' }],
        provenance: {},
      },
      ...more,
    }
    useWorkspace.setState((s) => ({ documents: s.documents.map((d) => ({ ...d, libraryId: 'lib' })) }))
    useAssistant.setState({
      aside: undefined,
      conversations: [{ id: 'c1', server: serverUrl, libraryId: 'lib', text: '', without: [], turns: [turn], at: 1 }] as never,
      current: { [JSON.stringify([serverUrl, 'lib'])]: 'c1' },
    })
  }
  beforeEach(() => {
    resetWorkspace()
    wait()
  })
  afterEach(() => useAssistant.setState({ conversations: [], current: {}, aside: undefined }))

  it('says what the draft does, and goes back to the saved version', () => {
    render(<Canvas drafts />)
    expect(screen.getByRole('status')).toHaveTextContent('AI draft' + 'not saved · 1 new · 1 changed · 1 removed')
    for (const mark of ['New', 'Changed', 'Removed']) expect(screen.getByText(mark)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add step' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('N'))
    expect(useAssistant.getState().conversations[0].step).toBe('n')
    fireEvent.click(screen.getByText('B'))
    expect(useAssistant.getState().conversations[0].step).toBe('n')

    fireEvent.click(screen.getByRole('button', { name: 'Saved' }))
    expect(screen.queryByText('Removed')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add step' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Draft' }))
    expect(screen.getByText('Removed')).toBeInTheDocument()

    // Decided on, or with the assistant away, the canvas is the workflow.
    act(() => wait({ outcome: 'saved' }))
    expect(screen.queryByText('Removed')).not.toBeInTheDocument()
  })

  it('does not show while the assistant is closed', () => {
    render(<Canvas />)
    expect(screen.queryByText('Removed')).not.toBeInTheDocument()
  })
})

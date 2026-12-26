import { beforeEach, describe, expect, it } from 'vitest'

import { STEP_WIDTH } from './core/layout'
import { parseWorkflow } from './core/serialize'
import { useWorkspace } from './store'

const yaml = `id: demo
version: 1.0.0
nodes:
  - id: a
    worker: wa@1.0.0
  - id: b
    tool:
      toolName: terminal
      input:
        command: echo
edges:
  - from: a
    to: b
budget:
  maxCostUsd: 1
  maxTokens: 100
  maxDurationMs: 1000
  maxRetriesPerNode: 0
`

function reset() {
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

describe('workspace store', () => {
  beforeEach(reset)

  it('import then export preserves the workflow semantically', () => {
    const s = useWorkspace.getState()
    s.importText(yaml, 'yaml', 'demo.yaml')
    const exported = useWorkspace.getState().exportText('yaml')
    expect(parseWorkflow(exported, 'yaml')).toEqual(parseWorkflow(yaml, 'yaml'))
  })

  it('import populates the canvas graph', () => {
    useWorkspace.getState().importText(yaml, 'yaml')
    const st = useWorkspace.getState()
    expect(st.nodes.map((n) => n.id)).toEqual(['a', 'b'])
    expect(st.edges).toHaveLength(1)
    expect(st.fileName).toBe(null)
  })

  it('reports a parse error instead of throwing', () => {
    useWorkspace.getState().importText(': not: valid: yaml:', 'yaml')
    expect(useWorkspace.getState().error).not.toBe(null)
  })

  it('addNode and onConnect mutate the graph', () => {
    const s = useWorkspace.getState()
    s.addNode({ id: 'x', worker: 'wx@1.0.0' })
    s.addNode({ id: 'y', tool: { toolName: 't', input: {} } })
    useWorkspace
      .getState()
      .onConnect({
        source: 'x',
        target: 'y',
        sourceHandle: null,
        targetHandle: null,
      })
    const st = useWorkspace.getState()
    expect(st.nodes.map((n) => n.id)).toEqual(['x', 'y'])
    expect(st.edges).toHaveLength(1)
    expect(st.edges[0].source).toBe('x')
  })

  it('renames a node body and rewrites connected edges', () => {
    const s = useWorkspace.getState()
    s.addNode({ id: 'x', worker: 'wx@1.0.0' })
    s.addNode({ id: 'y', tool: { toolName: 't', input: {} } })
    useWorkspace
      .getState()
      .onConnect({
        source: 'x',
        target: 'y',
        sourceHandle: null,
        targetHandle: null,
      })
    useWorkspace.getState().selectNode('x')

    useWorkspace
      .getState()
      .updateNodeBody('x', { id: 'renamed', worker: 'wx@1.0.1' })

    const st = useWorkspace.getState()
    expect(st.nodes.map((n) => n.id)).toEqual(['renamed', 'y'])
    expect(st.edges[0].source).toBe('renamed')
    expect(st.selectedNodeId).toBe('renamed')
  })

  it('undo restores the previous authoring state', () => {
    const s = useWorkspace.getState()
    s.addNode({ id: 'x', worker: 'wx@1.0.0' })
    s.addNode({ id: 'y', tool: { toolName: 't', input: {} } })
    expect(useWorkspace.getState().nodes.map((n) => n.id)).toEqual(['x', 'y'])

    useWorkspace.getState().undo()

    expect(useWorkspace.getState().nodes.map((n) => n.id)).toEqual(['x'])
  })

  it('undoes only in the open workflow, and keeps the edits of the others', () => {
    const s = useWorkspace.getState()
    s.addNode({ id: 'first', worker: 'w@1.0.0' })
    s.addNode({ id: 'second', worker: 'w@1.0.0' })
    const a = useWorkspace.getState().activeDocumentId!
    s.newDocument()
    const b = useWorkspace.getState().activeDocumentId!
    s.addNode({ id: 'other', worker: 'w@1.0.0' })
    s.switchDocument(a)
    const ids = () => useWorkspace.getState().nodes.map((n) => n.id)

    s.undo()
    expect(useWorkspace.getState().activeDocumentId).toBe(a)
    expect(ids()).toEqual(['first'])
    s.undo()
    expect(ids()).toEqual([])
    s.undo()
    expect(useWorkspace.getState().activeDocumentId).toBe(a)

    s.switchDocument(b)
    expect(ids()).toEqual(['other'])
    s.undo()
    expect(ids()).toEqual([])
    expect(useWorkspace.getState().documents).toHaveLength(2)

    // Closing one leaves the other its history.
    s.addNode({ id: 'again', worker: 'w@1.0.0' })
    s.closeDocument(a)
    s.undo()
    expect(ids()).toEqual([])
  })

  it('undoes a whole drag at once', () => {
    const s = useWorkspace.getState()
    s.addNode({ id: 'x', worker: 'w@1.0.0' }, { x: 0, y: 0 })
    for (const x of [10, 20, 30])
      s.onNodesChange([{ type: 'position', id: 'x', position: { x, y: 0 }, dragging: true }])
    s.onNodesChange([{ type: 'position', id: 'x', position: { x: 30, y: 0 }, dragging: false }])
    s.undo()
    expect(useWorkspace.getState().nodes[0].position.x).toBe(0)
  })

  it('deletes a step with its connections and restores both in one undo', () => {
    useWorkspace.getState().importText(yaml, 'yaml')
    useWorkspace.getState().selectNode('a')

    useWorkspace.getState().removeNodes(['a'])
    const after = useWorkspace.getState()
    expect(after.nodes.map((n) => n.id)).toEqual(['b'])
    expect(after.edges).toEqual([])
    expect(after.selectedNodeId).toBeNull()
    expect(after.removedSteps?.ids).toEqual(['a'])

    useWorkspace.getState().undo()
    const restored = useWorkspace.getState()
    expect(restored.nodes.map((n) => n.id)).toEqual(['a', 'b'])
    expect(restored.edges.map((e) => [e.source, e.target])).toEqual([['a', 'b']])
  })

  it('names a new step after what it does', () => {
    useWorkspace.getState().addStep({ name: 'get-url', tool: { toolName: 'http', input: {} } })
    useWorkspace.getState().addStep({ name: 'get-url', tool: { toolName: 'http', input: {} } })
    useWorkspace.getState().addStep({ name: 'ai-step' })
    expect(useWorkspace.getState().nodes.map((n) => n.id)).toEqual([
      'get-url',
      'get-url-2',
      'ai-step',
    ])
    expect(useWorkspace.getState().selectedNodeId).toBe('ai-step')
  })

  it('connects a new step after the selected step, or the last one', () => {
    useWorkspace.getState().importText(yaml, 'yaml')
    useWorkspace.getState().selectNode(null)
    useWorkspace.getState().addStep({ name: 'git-diff', tool: { toolName: 'git', input: {} } })
    useWorkspace.getState().selectNode('a')
    useWorkspace.getState().addStep({ name: 'ai-step' })

    expect(
      useWorkspace.getState().edges.map((e) => [e.source, e.target]),
    ).toEqual([
      ['a', 'b'],
      ['b', 'git-diff'],
      ['a', 'ai-step'],
    ])
    expect(
      useWorkspace.getState().workflow().nodes.map((n) => n.id),
    ).toEqual(['a', 'b', 'git-diff', 'ai-step'])
  })

  it('puts a step into a connection, keeping its condition, and undoes it as one edit', () => {
    useWorkspace.getState().importText(yaml, 'yaml')
    useWorkspace.setState((s) => ({
      edges: s.edges.map((e) => ({ ...e, data: { condition: { path: 'ok', op: 'truthy' } } })),
    }))
    useWorkspace.getState().addStep({ name: 'ai-step' }, { after: 'a', before: 'b' })
    expect(useWorkspace.getState().workflow().edges).toEqual([
      { from: 'a', to: 'ai-step', condition: { path: 'ok', op: 'truthy' } },
      { from: 'ai-step', to: 'b' },
    ])
    useWorkspace.getState().undo()
    expect(useWorkspace.getState().workflow().edges).toHaveLength(1)
    expect(useWorkspace.getState().nodes).toHaveLength(2)
  })

  it('keeps references to a step that gets a new name', () => {
    useWorkspace.getState().importText(yaml, 'yaml')
    const s = useWorkspace.getState()
    s.updateNodeBody('b', { id: 'b', tool: { toolName: 'filesystem', input: { op: 'read', path: '${a.path}' } } })
    s.updateNodeBody('a', { ...s.nodes[0].data.node, id: 'pick' })
    expect(useWorkspace.getState().workflow().nodes[1].tool?.input.path).toBe('${pick.path}')
    expect(useWorkspace.getState().workflow().edges[0].from).toBe('pick')
  })

  it('places added nodes without overlap and can re-layout them', () => {
    const s = useWorkspace.getState()
    s.addNode({ id: 'x', worker: 'wx@1.0.0' })
    s.addNode({ id: 'y', tool: { toolName: 't', input: {} } })
    const positions = useWorkspace.getState().nodes.map((n) => n.position)
    expect(new Set(positions.map((p) => `${p.x}:${p.y}`)).size).toBe(2)

    useWorkspace.getState().relayout()
    expect(useWorkspace.getState().nodes[0].position).toEqual({ x: 0, y: 0 })
    expect(useWorkspace.getState().nodes[1].position).toEqual({ x: STEP_WIDTH + 56, y: 0 })
  })

  it('arranges by dependency and undoes the move without dirtying the definition', () => {
    const s = useWorkspace.getState()
    s.importText(yaml, 'yaml', 'demo.yaml')
    s.onNodesChange([
      { type: 'position', id: 'a', position: { x: 500, y: 230 } },
    ])
    const before = useWorkspace.getState().nodes
    s.relayout()
    const [source, target] = useWorkspace.getState().nodes
    expect(source.position.x).toBeLessThan(target.position.x)
    expect(useWorkspace.getState().documents[0].dirty).toBe(false)
    s.onNodesChange([
      { type: 'dimensions', id: 'a', dimensions: { width: 256, height: 84 } },
    ])
    s.undo()
    expect(useWorkspace.getState().nodes).toEqual(before)
    expect(useWorkspace.getState().workflow()).toEqual(
      parseWorkflow(yaml, 'yaml'),
    )
  })

  it('keeps a 200-node canvas layout non-overlapping', () => {
    const s = useWorkspace.getState()
    for (let i = 0; i < 200; i += 1) {
      s.addNode({ id: `n-${i}`, worker: 'wx@1.0.0' })
    }

    useWorkspace.getState().relayout()
    const positions = useWorkspace.getState().nodes.map((n) => n.position)
    expect(new Set(positions.map((p) => `${p.x}:${p.y}`)).size).toBe(200)
  })

  it('tracks workflow documents with dirty indicators', () => {
    const s = useWorkspace.getState()
    s.addNode({ id: 'x', worker: 'wx@1.0.0' })
    expect(useWorkspace.getState().documents[0].dirty).toBe(true)
    useWorkspace.getState().markSaved()
    expect(useWorkspace.getState().documents[0].dirty).toBe(false)

    useWorkspace.getState().newDocument()
    expect(useWorkspace.getState().documents).toHaveLength(2)
    expect(useWorkspace.getState().activeDocumentId).toBe('untitled-2')

    useWorkspace.getState().switchDocument('untitled')
    expect(useWorkspace.getState().meta.id).toBe('untitled')
  })
})

import { describe, expect, it, vi } from 'vitest'

import type { Audit } from './core/audit'
import type { WFEvent } from './core/live'
import type { StepWords } from './liveClient'
import { createLiveStore, defaultServerUrl, type LiveDeps } from './liveStore'

function fakeAudit(executionId: string): Audit {
  return {
    executionId,
    workflow: {
      id: 'wf',
      version: '1.0.0',
      nodes: [],
      edges: [],
      budget: {
        maxCostUsd: 0,
        maxTokens: 0,
        maxDurationMs: 0,
        maxRetriesPerNode: 0,
      },
    },
    budget: {
      maxCostUsd: 0,
      maxTokens: 0,
      maxDurationMs: 0,
      maxRetriesPerNode: 0,
    },
    events: [],
    nodes: {},
    spentCostUsd: 0,
    spentTokens: 0,
    state: 'succeeded',
  }
}

function fakeDeps() {
  const stops: Array<() => void> = []
  let capturedOnEvent: ((ev: WFEvent) => void) | null = null
  let capturedOnWords: ((words: StepWords) => void) | null = null
  let capturedOnDone: (() => void) | null = null

  const watchExecution = vi.fn(
    (
      _execId: string,
      handlers: {
        onEvent: (ev: WFEvent) => void
        onWords: (words: StepWords) => void
        onDone: () => void
      },
    ) => {
      capturedOnEvent = handlers.onEvent
      capturedOnWords = handlers.onWords
      capturedOnDone = handlers.onDone
      const stop = vi.fn()
      stops.push(stop)
      return stop
    },
  ) as unknown as LiveDeps['watchExecution']

  const startRun = vi.fn(
    async () => 'exec-1',
  ) as unknown as LiveDeps['startRun']
  const fetchAudit = vi.fn(async (_url: string, execId: string) =>
    fakeAudit(execId),
  ) as unknown as LiveDeps['fetchAudit']
  const fetchExecutions = vi.fn(
    async () => [],
  ) as unknown as LiveDeps['fetchExecutions']
  const fetchTemplates = vi.fn(
    async () => [],
  ) as unknown as LiveDeps['fetchTemplates']
  const cancelExecution = vi.fn(
    async () => undefined,
  ) as unknown as LiveDeps['cancelExecution']
  const approveExecution = vi.fn(
    async () => undefined,
  ) as unknown as LiveDeps['approveExecution']
  const rejectExecution = vi.fn(
    async () => undefined,
  ) as unknown as LiveDeps['rejectExecution']
  const requestChanges = vi.fn(
    async () => undefined,
  ) as unknown as LiveDeps['requestChanges']
  const retryExecution = vi.fn(
    async (_url: string, id: string) => id,
  ) as unknown as LiveDeps['retryExecution']
  const reexecuteExecution = vi.fn(
    async () => 'exec-2',
  ) as unknown as LiveDeps['reexecuteExecution']
  const clearCache = vi.fn(async () => 1) as unknown as LiveDeps['clearCache']

  return {
    deps: {
      watchExecution,
      startRun,
      fetchAudit,
      fetchExecutions,
      fetchTemplates,
      cancelExecution,
      approveExecution,
      rejectExecution,
      requestChanges,
      retryExecution,
      reexecuteExecution,
      clearCache,
    },
    stops,
    emit: (ev: WFEvent) => capturedOnEvent?.(ev),
    write: (words: StepWords) => capturedOnWords?.(words),
    done: () => capturedOnDone?.(),
  }
}

describe('defaultServerUrl', () => {
  it('uses the hosting wee serve for a built UI and the local default otherwise', () => {
    expect(defaultServerUrl(false, 'http://localhost:8080')).toBe('http://localhost:8080')
    expect(defaultServerUrl(true, 'http://localhost:5173')).toBe('http://127.0.0.1:7676')
    expect(defaultServerUrl(false, 'null')).toBe('http://127.0.0.1:7676')
  })
})

describe('liveStore', () => {
  it('does not attach an audit that resolves after the run tab is closed', async () => {
    const { deps } = fakeDeps()
    const store = createLiveStore(deps)
    store.getState().watch('exec-1', ['a'])
    const audit = store.getState().loadAudit('exec-1')
    store.getState().closeTab('exec-1')
    await audit
    expect(store.getState().audit).toBeNull()
    expect(store.getState().activeTabId).toBeNull()
  })

  it('plays a recording at its pace, and gives each output when its step ends (REQ-UI-27)', () => {
    vi.useFakeTimers()
    try {
      const { deps } = fakeDeps()
      const store = createLiveStore(deps)
      const now = Date.now()
      const event = (type: WFEvent['type'], s: number, nodeId?: string): WFEvent => ({
        type,
        nodeId,
        executionId: 'old',
        prevHash: '',
        timestamp: `2026-12-01T10:00:0${s}.000Z`,
        payload: type === 'WorkerFinished' ? { provider: 'p', model: 'm' } : {},
      })
      const recording: Audit = {
        ...fakeAudit('old'),
        events: [
          event('ExecutionStarted', 0),
          event('WorkerStarted', 0, 'a'),
          event('WorkerFinished', 4, 'a'),
          event('ExecutionFinished', 5),
        ],
        nodes: { a: { state: 'succeeded', content: 'e30=' } },
      }
      recording.workflow.nodes = [{ id: 'a', worker: 'a@1.0.0' }]
      recording.events[3].payload = { state: 'succeeded' }

      const id = store.getState().play(recording, 'demo.yaml')
      const shown = () => store.getState()
      expect(id).not.toBe('old')
      expect(shown().live.startedAt).toBe(now)
      vi.advanceTimersByTime(3999)
      expect(shown().live.nodes.a.status).toBe('running')
      expect(shown().audit?.nodes).toEqual({})
      vi.advanceTimersByTime(1)
      expect(shown().live.nodes.a.status).toBe('succeeded')
      expect(shown().audit?.nodes.a).toBeDefined()
      expect(shown().connected).toBe(true)
      vi.advanceTimersByTime(1000)
      expect(shown().live.state).toBe('succeeded')
      expect(shown().connected).toBe(false)
      expect(shown().recorded).toEqual({ at: '2026-12-01T10:00:00.000Z' })

      store.getState().play(recording, 'demo.yaml')
      expect(shown().tabs).toHaveLength(1)
      shown().recorded?.skip?.()
      expect(shown().live.state).toBe('succeeded')

      store.getState().play(recording, 'demo.yaml')
      store.getState().closeTab(id)
      expect(vi.getTimerCount()).toBe(0)
      expect(deps.watchExecution).not.toHaveBeenCalled()
      expect(deps.fetchAudit).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('requestChanges sends the feedback and watches the revision', async () => {
    const { deps } = fakeDeps()
    const store = createLiveStore(deps)
    await store.getState().loadHistorical('exec-1')
    await store.getState().requestChanges('cp1', 'Use the helper.')
    expect(deps.requestChanges).toHaveBeenCalledWith('http://127.0.0.1:7676', 'exec-1', 'cp1', 'Use the helper.')
    expect(deps.watchExecution).toHaveBeenCalled()
    expect(store.getState().error).toBeNull()
  })

  it('raises a limit and watches the run go on (REQ-BUDGET-06)', async () => {
    const { deps } = fakeDeps()
    const store = createLiveStore(deps)
    await store.getState().loadHistorical('exec-1')
    await store.getState().retry(undefined, { maxTokens: 60000 })
    expect(deps.retryExecution).toHaveBeenCalledWith('http://127.0.0.1:7676', 'exec-1', undefined, { maxTokens: 60000 })
    expect(deps.watchExecution).toHaveBeenCalled()
  })

  it('keeps what each step is writing, apart from the events (REQ-UI-66)', () => {
    const { deps, write } = fakeDeps()
    const store = createLiveStore(deps)
    store.getState().watch('exec-1', ['a', 'b'])
    const words = (nodeId: string, text: string): StepWords => ({ type: 'StepWriting', nodeId, text, thinking: '', chars: text.length })
    write(words('a', 'one'))
    write(words('b', 'two'))
    write(words('a', 'one more'))
    expect(store.getState().writing).toEqual({ a: words('a', 'one more'), b: words('b', 'two') })
    expect(store.getState().live.events).toEqual([])
    // Another run on screen has its own words.
    store.getState().watch('exec-2', ['a'])
    expect(store.getState().writing).toEqual({})
  })

  it('watch resets state seeded with the given node ids and marks connected', () => {
    const { deps } = fakeDeps()
    const store = createLiveStore(deps)
    store.getState().watch('exec-1', ['a', 'b'])

    const s = store.getState()
    expect(s.connected).toBe(true)
    expect(s.live.executionId).toBe(null) // reset to emptyLive until ExecutionStarted arrives
    expect(s.live.nodes.a.status).toBe('pending')
    expect(s.live.nodes.b.status).toBe('pending')
    expect(deps.watchExecution).toHaveBeenCalledWith(
      'exec-1',
      expect.objectContaining({
        onEvent: expect.any(Function),
        onDone: expect.any(Function),
      }),
      { baseUrl: 'http://127.0.0.1:7676' },
    )
  })

  it('folds events arriving from the transport into live state', () => {
    const { deps, emit } = fakeDeps()
    const store = createLiveStore(deps)
    store.getState().watch('exec-1', ['a'])

    emit({
      type: 'ExecutionStarted',
      timestamp: 't',
      executionId: 'exec-1',
      prevHash: 'x',
      payload: { workflow: 'wf', version: '1.0.0' },
    })
    emit({
      type: 'WorkerStarted',
      timestamp: 't',
      executionId: 'exec-1',
      nodeId: 'a',
      prevHash: 'y',
    })

    const s = store.getState()
    expect(s.live.executionId).toBe('exec-1')
    expect(s.live.nodes.a.status).toBe('running')
  })

  it('marks disconnected once the transport signals done', () => {
    const { deps, done } = fakeDeps()
    const store = createLiveStore(deps)
    store.getState().watch('exec-1', ['a'])
    expect(store.getState().connected).toBe(true)

    done()
    expect(store.getState().connected).toBe(false)
  })

  it('watching another execution keeps the previous stream open in its own tab', () => {
    const { deps, stops } = fakeDeps()
    const store = createLiveStore(deps)
    store.getState().watch('exec-1', ['a'])
    store.getState().watch('exec-2', ['a'])

    expect(stops[0]).not.toHaveBeenCalled()
    expect(store.getState().tabs.map((t) => t.id)).toEqual(['exec-1', 'exec-2'])
    expect(store.getState().activeTabId).toBe('exec-2')
  })

  const event = (id: string, type: string, more: object = {}) =>
    ({ type, timestamp: '2026-01-01T00:00:00Z', executionId: id, prevHash: 'x', ...more }) as WFEvent

  it('watches a run again without a blank, and without coming back on screen', async () => {
    const { deps, emit } = fakeDeps()
    const store = createLiveStore(deps)
    await store.getState().run('a.yaml', ['a'])
    emit(event('exec-1', 'ExecutionStarted', { payload: { workflow: 'a' } }))
    emit(event('exec-1', 'WorkerStarted', { nodeId: 'a' }))
    store.getState().watch('exec-9', ['z'])

    store.getState().watch('exec-1', ['a'])
    const own = () => store.getState().tabs.find((t) => t.id === 'exec-1')!
    expect(store.getState().activeTabId).toBe('exec-9')
    expect(own().workflowRef).toBe('a.yaml')
    expect(own().live.nodes.a.status).toBe('running')
    // The replay counts once it has more to say than what is on screen.
    emit(event('exec-1', 'ExecutionStarted', { payload: { workflow: 'a' } }))
    expect(own().live.events).toHaveLength(2)
    emit(event('exec-1', 'WorkerStarted', { nodeId: 'a' }))
    emit(event('exec-1', 'WorkerFinished', { nodeId: 'a', payload: {} }))
    expect(own().live.events).toHaveLength(3)
    expect(own().live.nodes.a.status).toBe('succeeded')
  })

  it('goes back to a run whose connection dropped before it ended', () => {
    vi.useFakeTimers()
    try {
      const { deps, emit, done } = fakeDeps()
      const store = createLiveStore(deps)
      store.getState().watch('exec-1', ['a'])
      emit(event('exec-1', 'WorkerStarted', { nodeId: 'a' }))
      done()
      expect(store.getState()).toMatchObject({ connected: false, lost: true })
      done() // a socket says it closed once more
      vi.advanceTimersByTime(1000)
      expect(deps.watchExecution).toHaveBeenCalledTimes(2)
      expect(store.getState().live.nodes.a.status).toBe('running')
      emit(event('exec-1', 'WorkerStarted', { nodeId: 'a' }))
      expect(store.getState()).toMatchObject({ connected: true, lost: false })

      emit(event('exec-1', 'ExecutionFinished', { payload: { state: 'succeeded' } }))
      done()
      vi.advanceTimersByTime(60_000)
      expect(store.getState()).toMatchObject({ connected: false, lost: false })
      expect(deps.watchExecution).toHaveBeenCalledTimes(2)

      // Closed by the person: it stays closed.
      store.getState().watch('exec-2', [])
      done()
      store.getState().closeTab('exec-2')
      vi.advanceTimersByTime(60_000)
      expect(deps.watchExecution).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps an error with the run it is about', async () => {
    const { deps, emit } = fakeDeps()
    const store = createLiveStore({ ...deps, approveExecution: vi.fn(async () => { throw new Error('already decided') }) })
    store.getState().watch('exec-1', ['a'])
    store.getState().watch('exec-2', ['a'])
    store.getState().switchTab('exec-1')
    await store.getState().approve('c1')
    expect(store.getState().error).toBe('already decided')
    store.getState().switchTab('exec-2')
    expect(store.getState().error).toBeNull()
    emit(event('exec-2', 'WorkerStarted', { nodeId: 'a' }))
    store.getState().switchTab('exec-1')
    expect(store.getState().error).toBe('already decided')
  })

  it('opens a recorded run in the background when asked to', async () => {
    const { deps } = fakeDeps()
    const store = createLiveStore(deps)
    store.getState().watch('exec-1', ['a'])
    await store.getState().loadHistorical('exec-7', true)
    expect(store.getState().tabs.map((t) => t.id)).toEqual(['exec-1', 'exec-7'])
    expect(store.getState().activeTabId).toBe('exec-1')
  })

  it('disconnect stops the stream and clears connected', () => {
    const { deps, stops } = fakeDeps()
    const store = createLiveStore(deps)
    store.getState().watch('exec-1', ['a'])
    store.getState().disconnect()

    expect(stops[0]).toHaveBeenCalledTimes(1)
    expect(store.getState().connected).toBe(false)
    expect(store.getState().stop).toBe(null)
  })

  it('run posts via startRun then watches the returned execution id', async () => {
    const { deps } = fakeDeps()
    const store = createLiveStore(deps)
    expect(await store.getState().run('check.yaml', ['a'])).toBe('exec-1')

    expect(deps.startRun).toHaveBeenCalledWith(
      'http://127.0.0.1:7676',
      'check.yaml',
      undefined,
    )
    expect(deps.watchExecution).toHaveBeenCalledWith(
      'exec-1',
      expect.anything(),
      expect.anything(),
    )
    expect(store.getState().connected).toBe(true)
  })

  it('run forwards supplied inputs to startRun', async () => {
    const { deps } = fakeDeps()
    const store = createLiveStore(deps)
    await store
      .getState()
      .run('check.yaml', ['a'], { prUrl: 'https://example.com/42' })

    expect(deps.startRun).toHaveBeenCalledWith(
      'http://127.0.0.1:7676',
      'check.yaml',
      { prUrl: 'https://example.com/42' },
    )
  })

  it('run forwards a chosen model to startRun (REQ-MODEL-07)', async () => {
    const { deps } = fakeDeps()
    const store = createLiveStore(deps)
    await store.getState().run('check.yaml', ['a'], {}, { provider: 'local', model: 'qwen3:4b' })

    expect(deps.startRun).toHaveBeenCalledWith('http://127.0.0.1:7676', 'check.yaml', {}, {
      provider: 'local',
      model: 'qwen3:4b',
    })
  })

  it('run records the error and never calls watch when startRun rejects', async () => {
    const deps: LiveDeps = {
      watchExecution: vi.fn() as unknown as LiveDeps['watchExecution'],
      startRun: vi.fn(async () => {
        throw new Error('workflow not found')
      }) as unknown as LiveDeps['startRun'],
      fetchAudit: vi.fn() as unknown as LiveDeps['fetchAudit'],
      fetchExecutions: vi.fn() as unknown as LiveDeps['fetchExecutions'],
      fetchTemplates: vi.fn() as unknown as LiveDeps['fetchTemplates'],
      cancelExecution: vi.fn() as unknown as LiveDeps['cancelExecution'],
      retryExecution: vi.fn() as unknown as LiveDeps['retryExecution'],
      reexecuteExecution: vi.fn() as unknown as LiveDeps['reexecuteExecution'],
      approveExecution: vi.fn() as unknown as LiveDeps['approveExecution'],
      rejectExecution: vi.fn() as unknown as LiveDeps['rejectExecution'],
      requestChanges: vi.fn() as unknown as LiveDeps['requestChanges'],
      clearCache: vi.fn() as unknown as LiveDeps['clearCache'],
    }
    const store = createLiveStore(deps)
    await store.getState().run('missing.yaml', [])

    expect(store.getState().error).toBe('workflow not found')
    expect(store.getState().connected).toBe(false)
    expect(deps.watchExecution).not.toHaveBeenCalled()
  })

  it('watch fetches the audit immediately and again once the stream closes', async () => {
    const { deps, done } = fakeDeps()
    const store = createLiveStore(deps)
    store.getState().watch('exec-1', ['a'])
    await vi.waitFor(() =>
      expect(store.getState().audit?.executionId).toBe('exec-1'),
    )
    expect(deps.fetchAudit).toHaveBeenCalledTimes(1)

    done()
    await vi.waitFor(() => expect(deps.fetchAudit).toHaveBeenCalledTimes(2))
  })

  it('watching a new execution clears the previous audit until the new one loads', () => {
    const { deps } = fakeDeps()
    const store = createLiveStore(deps)
    store.getState().watch('exec-1', ['a'])
    store.getState().watch('exec-2', ['a'])

    // Synchronous assertion, before the fake fetchAudit's microtask resolves.
    expect(store.getState().audit).toBe(null)
  })

  it('loadExecutions populates the history list', async () => {
    const { deps } = fakeDeps()
    deps.fetchExecutions = vi.fn(async () => [
      {
        id: 'exec-1',
        workflow: 'wf',
        version: '1.0.0',
        state: 'succeeded',
        spentCostUsd: 0.01,
        spentTokens: 5,
        durationMs: 100,
      },
    ]) as unknown as LiveDeps['fetchExecutions']
    const store = createLiveStore(deps)

    await store.getState().loadExecutions()
    expect(store.getState().executions).toHaveLength(1)
    expect(store.getState().executions[0].id).toBe('exec-1')
    expect(store.getState().executionsError).toBe(null)
  })

  it('loadExecutions records the error and leaves the list untouched on failure', async () => {
    const { deps } = fakeDeps()
    deps.fetchExecutions = vi.fn(async () => {
      throw new Error('server unreachable')
    }) as unknown as LiveDeps['fetchExecutions']
    const store = createLiveStore(deps)

    await store.getState().loadExecutions()
    expect(store.getState().executionsError).toBe('server unreachable')
    expect(store.getState().executions).toEqual([])
  })

  it("loadHistorical opens a tab and folds the past run's own events into `live`", async () => {
    const { deps, stops } = fakeDeps()
    deps.fetchAudit = vi.fn(async (_url: string, execId: string) => ({
      ...fakeAudit(execId),
      workflow: {
        id: 'wf',
        version: '1.0.0',
        nodes: [{ id: 'a' }],
        edges: [],
        budget: {
          maxCostUsd: 0,
          maxTokens: 0,
          maxDurationMs: 0,
          maxRetriesPerNode: 0,
        },
      },
      events: [
        {
          type: 'ExecutionStarted' as const,
          timestamp: 't',
          executionId: execId,
          prevHash: '',
          payload: { workflow: 'wf', version: '1.0.0' },
        },
        {
          type: 'WorkerFinished' as const,
          timestamp: 't',
          executionId: execId,
          nodeId: 'a',
          prevHash: '',
          payload: { costUsd: 0.01, tokens: 5 },
        },
      ],
    })) as unknown as LiveDeps['fetchAudit']
    const store = createLiveStore(deps)
    store.getState().watch('exec-live', ['a'])
    expect(store.getState().connected).toBe(true)

    await store.getState().loadHistorical('exec-old')

    expect(stops[0]).not.toHaveBeenCalled()
    expect(store.getState().connected).toBe(false)
    expect(store.getState().audit?.executionId).toBe('exec-old')
    expect(store.getState().live.nodes.a.status).toBe('succeeded')
    expect(store.getState().live.nodes.a.costUsd).toBe(0.01)
    store.getState().switchTab('exec-live')
    expect(store.getState().connected).toBe(true)
  })

  it('loadHistorical records the error when the fetch fails', async () => {
    const { deps } = fakeDeps()
    deps.fetchAudit = vi.fn(async () => {
      throw new Error('unknown execution')
    }) as unknown as LiveDeps['fetchAudit']
    const store = createLiveStore(deps)

    await store.getState().loadHistorical('exec-missing')
    expect(store.getState().error).toBe('unknown execution')
  })

  it('switchTab swaps the active live view without stopping streams', () => {
    const { deps, stops, emit } = fakeDeps()
    const store = createLiveStore(deps)
    store.getState().watch('exec-1', ['a'])
    emit({
      type: 'ExecutionStarted',
      timestamp: 't',
      executionId: 'exec-1',
      prevHash: 'x',
      payload: { workflow: 'wf', version: '1.0.0' },
    })
    store.getState().watch('exec-2', ['b'])

    store.getState().switchTab('exec-1')

    expect(stops[0]).not.toHaveBeenCalled()
    expect(store.getState().live.executionId).toBe('exec-1')
    expect(store.getState().live.nodes.a.status).toBe('pending')
  })

  it('loadTemplates populates the gallery list', async () => {
    const { deps } = fakeDeps()
    deps.fetchTemplates = vi.fn(async () => [
      {
        name: 'pr-review-autofix',
        workflowId: 'pr-review-autofix',
        version: '1.0.0',
        nodeCount: 8,
      },
    ]) as unknown as LiveDeps['fetchTemplates']
    const store = createLiveStore(deps)

    await store.getState().loadTemplates()
    expect(store.getState().templates).toHaveLength(1)
    expect(store.getState().templates[0].name).toBe('pr-review-autofix')
    expect(store.getState().templatesError).toBe(null)
  })

  it('loadTemplates records the error and leaves the list untouched on failure', async () => {
    const { deps } = fakeDeps()
    deps.fetchTemplates = vi.fn(async () => {
      throw new Error('server unreachable')
    }) as unknown as LiveDeps['fetchTemplates']
    const store = createLiveStore(deps)

    await store.getState().loadTemplates()
    expect(store.getState().templatesError).toBe('server unreachable')
    expect(store.getState().templates).toEqual([])
  })

  it('setServerUrl changes the base url subsequent calls use', () => {
    const { deps } = fakeDeps()
    const store = createLiveStore(deps)
    store.getState().setServerUrl('http://example.test:9000')
    store.getState().watch('exec-1', [])

    expect(deps.watchExecution).toHaveBeenCalledWith(
      'exec-1',
      expect.anything(),
      { baseUrl: 'http://example.test:9000' },
    )
  })
})

describe('liveStore run controls', () => {
  it('cancel calls the transport for the current execution', async () => {
    const { deps } = fakeDeps()
    const store = createLiveStore(deps)
    await store.getState().loadHistorical('exec-1')
    await store.getState().cancel()
    expect(deps.cancelExecution).toHaveBeenCalledWith(
      'http://127.0.0.1:7676',
      'exec-1',
    )
  })

  it('retry resumes the current execution then re-watches it', async () => {
    const { deps } = fakeDeps()
    const store = createLiveStore(deps)
    await store.getState().loadHistorical('exec-1')
    await store.getState().retry('nodeB')
    expect(deps.retryExecution).toHaveBeenCalledWith(
      'http://127.0.0.1:7676',
      'exec-1',
      'nodeB',
      undefined,
    )
    expect(deps.watchExecution).toHaveBeenCalled()
    expect(store.getState().connected).toBe(true)
  })

  it('reexecute starts a new execution and watches the new id', async () => {
    const { deps } = fakeDeps()
    const store = createLiveStore(deps)
    await store.getState().loadHistorical('exec-1')
    await store.getState().reexecute()
    expect(deps.reexecuteExecution).toHaveBeenCalledWith(
      'http://127.0.0.1:7676',
      'exec-1',
    )
    // watch() reset the fold seeded for the new run
    expect(store.getState().connected).toBe(true)
  })

  it('clearNodeCache clears the current execution node then reloads the audit', async () => {
    const { deps } = fakeDeps()
    const store = createLiveStore(deps)
    await store.getState().loadHistorical('exec-1')
    await store.getState().clearNodeCache('a')
    expect(deps.clearCache).toHaveBeenCalledWith('http://127.0.0.1:7676', {
      executionId: 'exec-1',
      nodeId: 'a',
    })
  })

  it('control actions are no-ops with no current execution', async () => {
    const { deps } = fakeDeps()
    const store = createLiveStore(deps)
    await store.getState().cancel()
    await store.getState().retry()
    expect(deps.cancelExecution).not.toHaveBeenCalled()
    expect(deps.retryExecution).not.toHaveBeenCalled()
  })
})

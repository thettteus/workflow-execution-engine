// The live-execution store: wires liveClient's transport into core/live's pure
// reducer and exposes it to components. Kept separate from the workspace store
// (store.ts) on purpose — that store is the workflow *definition* being edited;
// this one is a *view* of an execution happening elsewhere, driven solely by
// the wee serve event stream (REQ-UI-02, PRIN-02). Neither reads the other.

import { create, type StoreApi, type UseBoundStore } from 'zustand'

import type { Audit, ExecutionSummary, Template } from './core/audit'
import type { RaisedLimits } from './core/budget'
import { emptyLive, reduce, reduceAll, type LiveState } from './core/live'
import {
  cancelExecution as defaultCancelExecution,
  approveExecution as defaultApproveExecution,
  clearCache as defaultClearCache,
  fetchAudit as defaultFetchAudit,
  fetchExecutions as defaultFetchExecutions,
  fetchTemplates as defaultFetchTemplates,
  reexecuteExecution as defaultReexecuteExecution,
  rejectExecution as defaultRejectExecution,
  requestChanges as defaultRequestChanges,
  retryExecution as defaultRetryExecution,
  startRun as defaultStartRun,
  type RunModel,
  type StepWords,
  watchExecution as defaultWatchExecution,
} from './liveClient'

export interface LiveDeps {
  watchExecution: typeof defaultWatchExecution
  startRun: typeof defaultStartRun
  fetchAudit: typeof defaultFetchAudit
  fetchExecutions: typeof defaultFetchExecutions
  fetchTemplates: typeof defaultFetchTemplates
  cancelExecution: typeof defaultCancelExecution
  approveExecution: typeof defaultApproveExecution
  rejectExecution: typeof defaultRejectExecution
  requestChanges: typeof defaultRequestChanges
  retryExecution: typeof defaultRetryExecution
  reexecuteExecution: typeof defaultReexecuteExecution
  clearCache: typeof defaultClearCache
}

const defaultDeps: LiveDeps = {
  watchExecution: defaultWatchExecution,
  startRun: defaultStartRun,
  fetchAudit: defaultFetchAudit,
  fetchExecutions: defaultFetchExecutions,
  fetchTemplates: defaultFetchTemplates,
  cancelExecution: defaultCancelExecution,
  approveExecution: defaultApproveExecution,
  rejectExecution: defaultRejectExecution,
  requestChanges: defaultRequestChanges,
  retryExecution: defaultRetryExecution,
  reexecuteExecution: defaultReexecuteExecution,
  clearCache: defaultClearCache,
}

export interface LiveStoreState {
  serverUrl: string
  /** Bumped when Settings are saved, so views reading connections reload. */
  settingsRevision: number
  settingsSaved: () => void
  tabs: RunTab[]
  activeTabId: string | null
  live: LiveState
  /** What the steps that run are writing right now, by step. */
  writing: Record<string, StepWords>
  connected: boolean
  /** Set when the run on screen is a recording. */
  recorded?: Recorded
  /** The connection dropped before the run ended. It is being tried again. */
  lost?: boolean
  error: string | null
  stop: (() => void) | null
  /** The Inspector's source for Contract/resolved-context/artifact-content
   *  (REQ-UI-03/04) — null until the first successful fetch. */
  audit: Audit | null
  /** M1.14's history table source (GET /api/executions), newest first. */
  executions: ExecutionSummary[]
  executionsError: string | null
  /** M1.14's template gallery source (GET /api/templates). */
  templates: Template[]
  templatesError: string | null
  /** Wall-clock ms of the last event folded from the live stream — the liveness
   *  signal RunControls uses to show "still working (idle Ns)" for a long node
   *  that has not emitted an event yet (REQ-CTRL-06). null when nothing is
   *  being watched. */
  lastEventAt: number | null

  setServerUrl: (url: string) => void
  /** Open the WebSocket stream for execId, resetting the fold seeded with
   *  nodeIds so every node starts `pending` until its own WorkerStarted
   *  arrives. Also loads the audit response — once immediately (the frozen
   *  Workflow/Workers are available as soon as the run starts) and again once
   *  the stream closes (to pick up final artifact content/cost). A run that is
   *  already open stays where it is: only a new one comes on screen. */
  watch: (execId: string, nodeIds: string[]) => void
  /** POST /api/run, then watch() the execution id it returns, and return it.
   *  inputs supplies values for the workflow's declared Inputs (REQ-INPUT-01),
   *  collected by RunInputsModal before this is called; omit for a workflow
   *  with none. */
  run: (
    workflowRef: string,
    nodeIds: string[],
    inputs?: Record<string, string>,
    model?: RunModel,
  ) => Promise<string | undefined>
  /** GET /api/executions/{execId} on demand — watch() already calls this at
   *  the right moments; exposed for a manual refresh or inspecting an
   *  execution outside the current live stream. */
  loadAudit: (execId: string) => Promise<void>
  /** GET /api/executions for the history table. */
  loadExecutions: () => Promise<void>
  /** GET /api/templates for the template gallery. */
  loadTemplates: () => Promise<void>
  /** Load a past execution (from the History tab) into the same view the live
   *  stream feeds — the Timeline/Inspector/Metrics panels don't know or care
   *  whether `live` came from a WebSocket fold or a one-shot reduceAll over a
   *  finished run's own recorded events. In the background it stays off screen. */
  loadHistorical: (execId: string, background?: boolean) => Promise<void>
  /** Plays a recorded run as if it started now, at the pace it had, and returns
   *  the id of its tab. The server has no such run (REQ-UI-27). */
  play: (recording: Audit, workflowRef: string) => string
  /** Cancel the current execution (REQ-CTRL-03). The server cancels the run;
   *  the live stream closes on the resulting terminal event. */
  cancel: () => Promise<void>
  /** With a text, approves what a person made of the proposal. With `remember`,
   *  later runs do the same without asking. */
  approve: (checkpoint: string, edit?: string, remember?: boolean) => Promise<void>
  reject: (checkpoint: string, reason?: string) => Promise<void>
  /** Ask for a revised proposal; the server re-runs the producing Worker. */
  requestChanges: (checkpoint: string, feedback: string) => Promise<void>
  /** Resume/retry the current execution in place (REQ-CTRL-03/04): completed
   *  nodes are reused, the rest re-run. With `from`, that node and its
   *  downstream re-run too. `budget` raises the limit the run stopped at.
   *  Re-watches the same id so the new work streams in. */
  retry: (from?: string, budget?: RaisedLimits) => Promise<void>
  /** Re-execute the current execution's frozen workflow as a NEW execution
   *  (cache reuses unchanged nodes), watch it (REQ-CTRL-03) and return its id. */
  reexecute: () => Promise<string | undefined>
  /** Clear the current execution's cache — all its nodes, or one (REQ-CTRL-03).
   *  Refreshes the audit so the next retry/re-exec recomputes the cleared node. */
  clearNodeCache: (nodeId?: string) => Promise<void>
  switchTab: (id: string | null) => void
  closeTab: (id: string) => void
  disconnect: () => void
}

export interface Recorded {
  /** When it ran, as the event log says it. */
  at: string
  /** Shows the rest of it at once. Unset when it is all on screen. */
  skip?: () => void
}

export interface RunTab {
  id: string
  workflowRef?: string
  requestedModel?: RunModel
  label: string
  live: LiveState
  writing?: Record<string, StepWords>
  connected: boolean
  lost?: boolean
  recorded?: Recorded
  error: string | null
  stop: (() => void) | null
  audit: Audit | null
  lastEventAt: number | null
}

const nothing: Record<string, StepWords> = {}

const emptyActive = {
  live: emptyLive(),
  writing: nothing,
  connected: false,
  lost: false,
  recorded: undefined,
  error: null,
  stop: null,
  audit: null,
  lastEventAt: null,
}

function activeFields(tabs: RunTab[], activeTabId: string | null) {
  const tab = tabs.find((t) => t.id === activeTabId)
  if (!tab) return emptyActive
  return {
    live: tab.live,
    writing: tab.writing ?? nothing,
    connected: tab.connected,
    lost: tab.lost ?? false,
    recorded: tab.recorded,
    error: tab.error,
    stop: tab.stop,
    audit: tab.audit,
    lastEventAt: tab.lastEventAt,
  }
}

/** Changes one run, on screen or not. A run closed meanwhile stays closed. */
function onTab(
  s: LiveStoreState,
  id: string,
  change: (tab: RunTab) => Partial<RunTab>,
) {
  if (!s.tabs.some((t) => t.id === id)) return {}
  const tabs = s.tabs.map((t) => (t.id === id ? { ...t, ...change(t) } : t))
  return { tabs, ...activeFields(tabs, s.activeTabId) }
}

/** Does something to the run on screen. Why it could not is shown with that run,
 *  wherever the person has gone meanwhile. */
async function act<T>(
  { getState: get, setState: set }: StoreApi<LiveStoreState>,
  does: (server: string, id: string, watch: () => void) => Promise<T>,
) {
  const { serverUrl, activeTabId: id, live, audit } = get()
  if (!id) return undefined
  const nodeIds = audit?.workflow.nodes.map((n) => n.id) ?? Object.keys(live.nodes)
  set((s) => onTab(s, id, () => ({ error: null })))
  try {
    return await does(serverUrl, id, () => {
      if (get().tabs.some((t) => t.id === id)) get().watch(id, nodeIds)
    })
  } catch (e) {
    set((s) => onTab(s, id, () => ({ error: message(e) })))
    return undefined
  }
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

// The server is on this machine: it is back soon, or it was stopped.
const RETRY_MS = 1000
const MOST_RETRY_MS = 15_000

function makeTab(execId: string, nodeIds: string[], stop: () => void): RunTab {
  return {
    id: execId,
    label: execId.length > 12 ? `${execId.slice(0, 8)}…` : execId,
    live: emptyLive(nodeIds),
    connected: true,
    error: null,
    stop,
    audit: null,
    lastEventAt: Date.now(),
  }
}

/** defaultServerUrl is the `wee serve` the UI talks to: the one hosting it for
 *  a built UI (`wee serve --ui-dir`, on whatever port it was given), or the
 *  default local address under the Vite dev server and in tests. */
export function defaultServerUrl(
  dev: boolean = import.meta.env.DEV,
  origin: string | undefined = globalThis.location?.origin,
): string {
  return !dev && origin && /^https?:/.test(origin) ? origin : 'http://127.0.0.1:7676'
}

/** createLiveStore takes injectable transport deps so the store's own logic —
 *  resetting state, folding events, tearing down the prior stream — is unit
 *  tested without a real WebSocket or network call. useLive below is the one
 *  instance components use. */
export function createLiveStore(
  deps: LiveDeps = defaultDeps,
  initialServerUrl = defaultServerUrl(),
): UseBoundStore<StoreApi<LiveStoreState>> {
  return create<LiveStoreState>((set, get, store) => ({
    serverUrl: initialServerUrl,
    settingsRevision: 0,
    settingsSaved: () => set((s) => ({ settingsRevision: s.settingsRevision + 1 })),
    tabs: [],
    activeTabId: null,
    live: emptyLive(),
    writing: nothing,
    connected: false,
    error: null,
    stop: null,
    audit: null,
    executions: [],
    executionsError: null,
    templates: [],
    templatesError: null,
    lastEventAt: null,

    setServerUrl: (url) => {
      if (url === get().serverUrl) return
      for (const tab of get().tabs) tab.stop?.()
      set({
        serverUrl: url,
        tabs: [],
        activeTabId: null,
        ...activeFields([], null),
        executions: [],
        executionsError: null,
        templates: [],
        templatesError: null,
      })
    },

    watch: (execId, nodeIds) => {
      const baseUrl = get().serverUrl
      let close = () => {}
      let retry: ReturnType<typeof setTimeout> | undefined
      let stopped = false
      let tries = 0

      function connect() {
        // The server tells the whole run again. What is on screen stays until
        // this telling has more to say.
        let told = emptyLive(nodeIds)
        let over = false
        close = deps.watchExecution(
          execId,
          {
            onEvent: (ev) => {
              if (stopped) return
              tries = 0
              told = reduce(told, ev)
              set((s) =>
                onTab(s, execId, (t) => ({
                  live: told.events.length < t.live.events.length ? t.live : told,
                  connected: true,
                  lost: false,
                  lastEventAt: Date.now(),
                })),
              )
            },
            onWords: (words) => {
              if (stopped) return
              set((s) =>
                onTab(s, execId, (t) => ({
                  writing: { ...t.writing, [words.nodeId]: words },
                  lastEventAt: Date.now(),
                })),
              )
            },
            onDone: () => {
              if (stopped || over) return
              over = true
              // The server closes only after a run's last event.
              const ended = told.events.at(-1)?.type === 'ExecutionFinished'
              set((s) =>
                onTab(s, execId, (t) => ({
                  connected: false,
                  lost: !ended,
                  stop: ended ? null : t.stop,
                })),
              )
              if (!ended)
                retry = setTimeout(
                  connect,
                  Math.min(RETRY_MS * 2 ** tries++, MOST_RETRY_MS),
                )
              void get().loadAudit(execId)
            },
          },
          { baseUrl },
        )
      }

      get().tabs.find((t) => t.id === execId)?.stop?.()
      connect()
      const stop = () => {
        stopped = true
        clearTimeout(retry)
        close()
      }
      set((s) => {
        if (s.tabs.some((t) => t.id === execId))
          return onTab(s, execId, () => ({
            connected: true,
            lost: false,
            error: null,
            stop,
            lastEventAt: Date.now(),
          }))
        const tabs = [...s.tabs, makeTab(execId, nodeIds, stop)]
        return { tabs, activeTabId: execId, ...activeFields(tabs, execId) }
      })
      void get().loadAudit(execId)
    },

    loadAudit: async (execId) => {
      try {
        const audit = await deps.fetchAudit(get().serverUrl, execId)
        set((s) => onTab(s, execId, () => ({ audit })))
      } catch {
        // Best-effort: the WS stream (or a retry via onDone) already surfaces
        // failures for a run in progress — a transient audit-fetch error
        // (e.g. snapshot not yet flushed) is not fatal to watching it live.
      }
    },

    loadExecutions: async () => {
      const server = get().serverUrl
      try {
        const executions = await deps.fetchExecutions(server)
        if (get().serverUrl === server) set({ executions, executionsError: null })
      } catch (e) {
        if (get().serverUrl === server) set({ executionsError: message(e) })
      }
    },

    loadHistorical: async (execId, background = false) => {
      const server = get().serverUrl
      try {
        const audit = await deps.fetchAudit(server, execId)
        if (get().serverUrl !== server) return
        const nodeIds = audit.workflow.nodes.map((n) => n.id)
        const tab: RunTab = {
          id: execId,
          workflowRef: get().executions.find((e) => e.id === execId)?.workflowPath,
          label: execId.length > 12 ? `${execId.slice(0, 8)}…` : execId,
          live: reduceAll(audit.events, nodeIds),
          connected: false,
          error: null,
          stop: null,
          audit,
          lastEventAt: null,
        }
        set((s) => {
          const tabs = s.tabs.some((t) => t.id === execId)
            ? s.tabs.map((t) => (t.id === execId ? tab : t))
            : [...s.tabs, tab]
          const activeTabId = background ? s.activeTabId : execId
          return { tabs, activeTabId, ...activeFields(tabs, activeTabId) }
        })
      } catch (e) {
        if (background) throw e
        if (get().serverUrl === server) set({ error: message(e) })
      }
    },

    play: (recording, workflowRef) => {
      const id = `recorded-${recording.executionId}`
      const nodeIds = recording.workflow.nodes.map((n) => n.id)
      const at = recording.events[0].timestamp
      const shift = Date.now() - Date.parse(at)
      const events = recording.events.map((ev) => ({
        ...ev,
        executionId: id,
        timestamp: new Date(Date.parse(ev.timestamp) + shift).toISOString(),
      }))
      const answered = recording.events.find((ev) => ev.payload?.model)?.payload

      const show = (count: number) => {
        const told = events.slice(0, count)
        const live = reduceAll(told, nodeIds)
        const playing = count < events.length
        set((s) =>
          onTab(s, id, () => ({
            live,
            connected: playing,
            recorded: { at, skip: playing ? skip : undefined },
            stop: playing ? stop : null,
            audit: {
              ...recording,
              executionId: id,
              events: told,
              state: live.state,
              // A step has its output when it has finished, as in a run.
              nodes: Object.fromEntries(
                Object.entries(recording.nodes).filter(([node]) =>
                  told.some((ev) => ev.type === 'WorkerFinished' && ev.nodeId === node),
                ),
              ),
            },
          })),
        )
      }
      const timers: ReturnType<typeof setTimeout>[] = []
      const stop = () => timers.forEach(clearTimeout)
      const skip = () => {
        stop()
        show(events.length)
      }

      get().tabs.find((t) => t.id === id)?.stop?.()
      set((s) => {
        const tab: RunTab = {
          ...makeTab(id, nodeIds, stop),
          workflowRef,
          requestedModel: answered && {
            provider: String(answered.provider),
            model: String(answered.model),
          },
          lastEventAt: null,
        }
        const tabs = [...s.tabs.filter((t) => t.id !== id), tab]
        return { tabs, activeTabId: id, ...activeFields(tabs, id) }
      })
      show(1)
      events.slice(1).forEach((ev, i) =>
        timers.push(setTimeout(() => show(i + 2), Date.parse(ev.timestamp) - Date.now())),
      )
      return id
    },

    loadTemplates: async () => {
      try {
        const templates = await deps.fetchTemplates(get().serverUrl)
        set({ templates, templatesError: null })
      } catch (e) {
        set({ templatesError: message(e) })
      }
    },

    run: async (workflowRef, nodeIds, inputs, model) => {
      const server = get().serverUrl
      set({ error: null })
      try {
        const execId = model
          ? await deps.startRun(server, workflowRef, inputs, model)
          : await deps.startRun(server, workflowRef, inputs)
        if (get().serverUrl !== server) return undefined
        get().watch(execId, nodeIds)
        set((s) => onTab(s, execId, () => ({ workflowRef, requestedModel: model })))
        return execId
      } catch (e) {
        if (get().serverUrl === server) set({ error: message(e) })
        return undefined
      }
    },

    cancel: () => act(store, (server, id) => deps.cancelExecution(server, id)),

    approve: (checkpoint, edit, remember) =>
      act(store, async (server, id, watch) => {
        await deps.approveExecution(server, id, checkpoint, edit, remember)
        watch()
      }),

    reject: (checkpoint, reason) =>
      act(store, async (server, id, watch) => {
        await deps.rejectExecution(server, id, checkpoint, reason)
        watch()
      }),

    requestChanges: (checkpoint, feedback) =>
      act(store, async (server, id, watch) => {
        await deps.requestChanges(server, id, checkpoint, feedback)
        watch()
      }),

    retry: (from, budget) =>
      act(store, async (server, id, watch) => {
        await deps.retryExecution(server, id, from, budget)
        watch()
      }),

    reexecute: () =>
      act(store, async (server, id) => {
        const nodeIds = get().audit?.workflow.nodes.map((n) => n.id) ?? []
        const newId = await deps.reexecuteExecution(server, id)
        if (get().serverUrl !== server) return undefined
        get().watch(newId, nodeIds)
        return newId
      }),

    clearNodeCache: async (nodeId) => {
      await act(store, async (server, id) => {
        await deps.clearCache(server, { executionId: id, nodeId })
        await get().loadAudit(id)
      })
    },

    switchTab: (id) =>
      set((s) => ({ activeTabId: id, ...activeFields(s.tabs, id) })),

    closeTab: (id) => {
      set((s) => {
        const closing = s.tabs.find((t) => t.id === id)
        closing?.stop?.()
        const tabs = s.tabs.filter((t) => t.id !== id)
        const activeTabId =
          s.activeTabId === id
            ? (tabs[tabs.length - 1]?.id ?? null)
            : s.activeTabId
        return { tabs, activeTabId, ...activeFields(tabs, activeTabId) }
      })
    },

    disconnect: () => {
      const id = get().activeTabId
      if (!id) return
      set((s) => {
        const tabs = s.tabs.map((t) => {
          if (t.id !== id) return t
          t.stop?.()
          return { ...t, stop: null, connected: false }
        })
        return { tabs, ...activeFields(tabs, s.activeTabId) }
      })
    },
  }))
}

const addressKey = 'wee.serverAddress'

function savedServerUrl() {
  try {
    return localStorage.getItem(addressKey) || defaultServerUrl()
  } catch {
    return defaultServerUrl()
  }
}

export const useLive = createLiveStore(defaultDeps, savedServerUrl())
useLive.subscribe((state, previous) => {
  if (state.serverUrl === previous.serverUrl) return
  try {
    localStorage.setItem(addressKey, state.serverUrl)
  } catch {
    // The selected server remains usable when browser storage is unavailable.
  }
})

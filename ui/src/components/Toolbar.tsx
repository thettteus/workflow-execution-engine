import { useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'

import { downloadText } from '../download'
import type { Connection } from '../core/audit'
import type { RunState } from '../core/live'
import { signal } from '../core/status'
import { fetchSettings, type RunModel } from '../liveClient'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { RunInputsModal } from './RunInputsModal'

// Toolbar is the top bar: the workflow's id@version, import/export controls,
// and the Live control group — start/watch a `wee serve` execution and see its
// connection state (REQ-UI-02). Import reads a Core YAML/JSON file into the
// canvas; Export writes the canvas back out as a Core definition — the
// round-trip REQ-UI-01 requires.
export function Toolbar({
  onOpenPalette,
  onOpenTemplates,
  onOpenSettings,
  onOpenHelp = () => {},
  theme = 'light',
  onToggleTheme = () => {},
  notificationsSlot,
  importInputRef,
  onToggleWorkflowDetails,
  workflowDetailsOpen = false,
  detailsButtonRef,
  workspaceView = 'workflow',
  onWorkspaceViewChange,
}: {
  onOpenPalette: () => void
  onOpenTemplates: () => void
  onOpenSettings: () => void
  onOpenHelp?: () => void
  theme?: 'light' | 'dark'
  onToggleTheme?: () => void
  notificationsSlot?: ReactNode
  importInputRef?: RefObject<HTMLInputElement | null>
  onToggleWorkflowDetails?: () => void
  workflowDetailsOpen?: boolean
  detailsButtonRef?: RefObject<HTMLButtonElement | null>
  workspaceView?: 'workflow' | 'evaluations'
  onWorkspaceViewChange?: (view: 'workflow' | 'evaluations') => void
}) {
  const localFileRef = useRef<HTMLInputElement>(null)
  const fileRef = importInputRef ?? localFileRef
  const meta = useWorkspace((s) => s.meta)
  const fileName = useWorkspace((s) => s.fileName)
  const nodes = useWorkspace((s) => s.nodes)
  const error = useWorkspace((s) => s.error)
  const importFromPath = useWorkspace((s) => s.importFromPath)
  const exportText = useWorkspace((s) => s.exportText)
  const markSaved = useWorkspace((s) => s.markSaved)

  const serverUrl = useLive((s) => s.serverUrl)
  const connected = useLive((s) => s.connected)
  const liveError = useLive((s) => s.error)
  const live = useLive((s) => s.live)
  const run = useLive((s) => s.run)
  const disconnect = useLive((s) => s.disconnect)
  // The OpenAI-compatible model connections offered in the open run dialog;
  // null while the dialog is closed.
  const [prepare, setPrepare] = useState<Connection[] | null>(null)
  const [starting, setStarting] = useState(false)

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    importFromPath(await file.text(), file.name)
    e.target.value = '' // allow re-importing the same file
  }

  function onExport() {
    const format = fileName?.endsWith('.json') ? 'json' : 'yaml'
    downloadText(
      exportText(format),
      `${meta.id}.${format === 'json' ? 'json' : 'yaml'}`,
    )
    markSaved()
  }

  // fileName is the imported file's basename (browser file inputs never expose
  // a directory). Run posts it as-is to `wee serve --dir`'s workflow resolver —
  // this only resolves when the server's --dir is the folder the file came
  // from. A mismatch surfaces as liveError from the server's 400, not a crash.
  //
  // A workflow with declared Inputs (REQ-INPUT-01), or a person with an
  // OpenAI-compatible model connection (REQ-UI-32), pauses here for the dialog;
  // anything else runs immediately, unchanged.
  async function onRun() {
    if (!fileName) return
    setStarting(true)
    const models = await modelConnections(serverUrl)
    setStarting(false)
    if ((meta.inputs?.length ?? 0) > 0 || models.length > 0) {
      setPrepare(models)
      return
    }
    void startRun(fileName)
  }

  function onRunPrepared(values: Record<string, string>, model?: RunModel) {
    setPrepare(null)
    if (!fileName) return
    void startRun(fileName, values, model)
  }

  async function startRun(path: string, values?: Record<string, string>, model?: RunModel) {
    setStarting(true)
    try {
      const nodeIds = nodes.map((n) => n.id)
      if (model) await run(path, nodeIds, values, model)
      else if (values) await run(path, nodeIds, values)
      else await run(path, nodeIds)
    } finally {
      setStarting(false)
    }
  }

  const hasWorkflow = nodes.length > 0
  const requiresInputs = (meta.inputs?.length ?? 0) > 0
  const hasServerAddress = serverUrl.trim().length > 0
  const runSignal = signal(live.state)
  const issueText = error ?? liveError
  const issue = error
    ? { label: 'Workflow needs attention', detail: error }
    : liveError
      ? classifyIssue(liveError, live.state)
      : null

  return (
    <header className="app-toolbar">
      <div className="workspace-masthead">
        <div className="workspace-brand">
          <span className="workspace-mark" aria-hidden="true">
            <svg viewBox="0 0 20 20" fill="none">
              <path
                d="M5 6h10M5 6v8h10"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <path
                d="M3 4h4v4H3zm10 0h4v4h-4zm0 8h4v4h-4z"
                fill="currentColor"
              />
            </svg>
          </span>
          <span>WEE</span>
          {onWorkspaceViewChange && (
            <nav className="workspace-nav" aria-label="Workspace views">
              <button
                type="button"
                aria-pressed={workspaceView === 'workflow'}
                onClick={() => onWorkspaceViewChange('workflow')}
              >
                Workflows
              </button>
              <button
                type="button"
                aria-pressed={workspaceView === 'evaluations'}
                onClick={() => onWorkspaceViewChange('evaluations')}
              >
                Evaluations
              </button>
            </nav>
          )}
        </div>
        <div
          className="workspace-utilities"
          aria-label="Workspace utilities"
          role="group"
        >
          <button
            type="button"
            className="btn"
            onClick={onOpenSettings}
            title="Connections and runtime defaults"
          >
            Settings
          </button>
          {notificationsSlot}
          <button
            type="button"
            className="btn toolbar-icon-button"
            onClick={onOpenHelp}
            title="Help"
            aria-label="Help"
          >
            <InfoIcon />
          </button>
          <button
            type="button"
            className="btn toolbar-icon-button"
            onClick={onToggleTheme}
            title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          >
            <ThemeIcon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
          <button
            type="button"
            className="btn"
            onClick={onOpenPalette}
            title="Command palette (⌘K)"
            aria-label="Commands"
          >
            <span className="command-label">Commands</span>
            <kbd>⌘K</kbd>
          </button>
        </div>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".yaml,.yml,.json"
        className="hidden"
        onChange={onFile}
        data-testid="import-input"
      />
      {workspaceView === 'workflow' &&
        (hasWorkflow || fileName || connected) && (
          <div className="workflow-toolbar">
            <div className="min-w-0">
              <h1 className="workflow-title" title={fileName ?? meta.id}>
                {meta.id}
              </h1>
              <div className="workflow-summary">
                <span>v{meta.version}</span>
                <span>
                  {nodes.length} {nodes.length === 1 ? 'step' : 'steps'}
                </span>
                {requiresInputs && <span>{meta.inputs?.length} inputs</span>}
                {live.state !== 'idle' && (
                  <span>
                    <span aria-hidden="true">{runSignal.icon} </span>
                    {runSignal.label[0].toUpperCase() +
                      runSignal.label.slice(1)}
                  </span>
                )}
              </div>
            </div>
            <div
              className="workflow-actions"
              role="group"
              aria-label="Workflow actions"
            >
              <button type="button" className="btn" onClick={onOpenTemplates}>
                Templates
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => fileRef.current?.click()}
              >
                Import
              </button>
              <button
                type="button"
                className="btn"
                onClick={onExport}
                disabled={!hasWorkflow}
              >
                Export
              </button>
              {onToggleWorkflowDetails && (
                <button
                  ref={detailsButtonRef}
                  type="button"
                  className="btn"
                  aria-expanded={workflowDetailsOpen}
                  aria-controls="workflow-details"
                  onClick={onToggleWorkflowDetails}
                >
                  Details
                </button>
              )}
              {connected ? (
                <button
                  type="button"
                  className="btn"
                  onClick={disconnect}
                  title="Stop watching this run"
                >
                  Stop watching
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void onRun()}
                  disabled={!fileName || !hasServerAddress || starting}
                >
                  {starting ? 'Starting…' : 'Run'}
                </button>
              )}
            </div>
            {!connected && (!fileName || !hasServerAddress) && (
              <p className="workflow-run-hint">
                {!fileName
                  ? 'To run this draft, export it into the server’s workflow folder and import that file.'
                  : 'Set the server address in Settings before starting a run.'}
              </p>
            )}
          </div>
        )}
      {issue && (
        <div className="workspace-issue" role="alert">
          <strong>{issue.label}</strong>
          <span title={issueText ?? undefined}>{issue.detail}</span>
          {issue.label === 'Provider setup needed' && (
            <button className="btn" type="button" onClick={onOpenSettings}>
              Open Settings
            </button>
          )}
        </div>
      )}
      {prepare && (
        <RunInputsModal
          inputs={meta.inputs ?? []}
          modelConnections={prepare}
          onCancel={() => setPrepare(null)}
          onSubmit={onRunPrepared}
        />
      )}
    </header>
  )
}

function ThemeIcon({ name }: { name: 'sun' | 'moon' }) {
  if (name === 'sun') {
    return (
      <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true">
        <circle
          cx="8"
          cy="8"
          r="2.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <path
          d="M8 1.75v1.5M8 12.75v1.5M1.75 8h1.5M12.75 8h1.5M3.58 3.58l1.06 1.06M11.36 11.36l1.06 1.06M12.42 3.58l-1.06 1.06M4.64 11.36l-1.06 1.06"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.4"
        />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true">
      <path
        d="M12.3 10.4A5.1 5.1 0 0 1 5.6 3.7a5.6 5.6 0 1 0 6.7 6.7Z"
        fill="none"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.5"
      />
    </svg>
  )
}

function InfoIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true">
      <circle
        cx="8"
        cy="8"
        r="5.75"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M8 7.25v4M8 4.6h.01"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.6"
      />
    </svg>
  )
}

function classifyIssue(text: string, state: RunState) {
  const lower = text.toLowerCase()
  const isRateLimit =
    lower.includes('429') ||
    lower.includes('rate limit') ||
    lower.includes('retry-after')
  const isBudget = lower.includes('budget') || lower.includes('cost limit')
  const isProvider =
    lower.includes('api key') ||
    lower.includes('provider') ||
    lower.includes('unauthorized') ||
    lower.includes('401')
  if (isRateLimit) {
    return {
      label: 'Rate limited',
      detail: text,
    }
  }
  if (isBudget) {
    return {
      label: 'Budget stopped the run',
      detail: text,
    }
  }
  if (isProvider) {
    return {
      label: 'Provider setup needed',
      detail: text,
    }
  }
  if (state === 'cancelled') {
    return {
      label: 'Run cancelled',
      detail: text,
    }
  }
  return {
    label: 'Could not complete the run',
    detail: text,
  }
}

// modelConnections lists the saved OpenAI-compatible model connections (local
// model servers, Kimi) a run can choose from; none when settings are out of
// reach, so Run still works.
async function modelConnections(serverUrl: string): Promise<Connection[]> {
  try {
    const set = await fetchSettings(serverUrl)
    return (set.connections ?? []).filter(
      (c) => c.kind === 'model-provider' && c.type === 'openai-compatible',
    )
  } catch {
    return []
  }
}

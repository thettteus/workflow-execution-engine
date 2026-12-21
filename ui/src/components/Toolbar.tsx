import { useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'

import { downloadText } from '../download'
import { nodeKind } from '../core/model'
import type { RunState } from '../core/live'
import type { RunModel } from '../liveClient'
import {
  modelPreferenceKey,
  useLocalModels,
  useModelPreferences,
  useWorkflowModel,
} from '../modelSelection'
import {
  checkStepSaves,
  openLibraryDocument,
  persistDocument,
  persistRunSetup,
  queueDocumentEdit,
  useSaveFeedback,
} from '../workspacePersistence'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { useDeclaredModelNames, useDeclaredProviders } from '../workerModels'
import { useProviderKeys } from '../setupStatus'
import { DraftDialog } from './DraftDialog'
import { RunInputsModal } from './RunInputsModal'
import { inputLabel, workflowLabel } from '../core/labels'

export type WorkspaceView =
  'orchestrator' | 'workflow' | 'evaluations' | 'datasets' | 'docs'

// Toolbar is the top bar: the workflow's id@version, import/export controls,
// and the Live control group — start/watch a `wee serve` execution and see its
// connection state (REQ-UI-02). Import reads a Core YAML/JSON file into the
// canvas; Export writes the canvas back out as a Core definition — the
// round-trip REQ-UI-01 requires.
export function Toolbar({
  onOpenPalette,
  onOpenTemplates,
  onOpenSettings,
  onOpenSourceSettings,
  onOpenHelp = () => {},
  theme = 'light',
  onToggleTheme = () => {},
  notificationsSlot,
  importInputRef,
  onToggleWorkflowDetails,
  workflowDetailsOpen = false,
  detailsButtonRef,
  runButtonRef,
  workspaceView = 'workflow',
  onWorkspaceViewChange,
  requestedRunFor,
  onCloseRequestedRun,
}: {
  onOpenPalette: () => void
  onOpenTemplates: () => void
  onOpenSettings: () => void
  onOpenSourceSettings?: () => void
  onOpenHelp?: () => void
  theme?: 'light' | 'dark'
  onToggleTheme?: () => void
  notificationsSlot?: ReactNode
  importInputRef?: RefObject<HTMLInputElement | null>
  onToggleWorkflowDetails?: () => void
  workflowDetailsOpen?: boolean
  detailsButtonRef?: RefObject<HTMLButtonElement | null>
  runButtonRef?: RefObject<HTMLButtonElement | null>
  workspaceView?: WorkspaceView
  onWorkspaceViewChange?: (view: WorkspaceView) => void
  requestedRunFor?: string | null
  onCloseRequestedRun?: () => void
}) {
  const localFileRef = useRef<HTMLInputElement>(null)
  const fileRef = importInputRef ?? localFileRef
  const meta = useWorkspace((s) => s.meta)
  const fileName = useWorkspace((s) => s.fileName)
  const nodes = useWorkspace((s) => s.nodes)
  const error = useWorkspace((s) => s.error)
  const importFromPath = useWorkspace((s) => s.importFromPath)
  const exportText = useWorkspace((s) => s.exportText)
  const activeId = useWorkspace((s) => s.activeDocumentId)
  const document = useWorkspace((s) =>
    s.documents.find((doc) => doc.id === s.activeDocumentId),
  )
  const saveError = useSaveFeedback((s) =>
    activeId ? s.errors[activeId] : undefined,
  )
  const storageError = useSaveFeedback((s) => s.storageError)
  const aiNodes = nodes.filter((n) => nodeKind(n.data.node) === 'worker')
  const aiSteps = aiNodes.map((n) => n.id)
  const workerRefs = aiNodes.flatMap((n) => n.data.node.worker ?? [])
  const declaredModels = useDeclaredModelNames(workerRefs)
  const declaredProviders = useDeclaredProviders(workerRefs)

  const serverUrl = useLive((s) => s.serverUrl)
  const liveError = useLive((s) => s.error)
  const live = useLive((s) => s.live)
  const run = useLive((s) => s.run)
  const [prepareFor, setPrepareFor] = useState<{
    server: string
    documentId: string
  } | null>(null)
  const [starting, setStarting] = useState(false)
  const [drafting, setDrafting] = useState(false)
  const [runError, setRunError] = useState<string | null>(null)
  const discovery = useLocalModels(serverUrl)
  const selectedModel = useWorkflowModel()
  const chooseModel = useModelPreferences((s) => s.choose)
  const providerKeys = useProviderKeys(serverUrl)

  // What Run will need, said before the press instead of after a failure.
  const runModel = selectedModel?.model ?? declaredModels.join(', ')
  const asksFor = (meta.inputs ?? []).filter(
    (d) => d.required && !d.default && !document?.runSetup?.inputs?.[d.name],
  )
  const missingKeys =
    aiSteps.length > 0 && providerKeys
      ? Array.from(
          new Set(
            (selectedModel ? [selectedModel.provider] : declaredProviders)
              .map((p) => providerKeys[p])
              .filter((k) => k && !k.set)
              .map((k) => k.env),
          ),
        )
      : []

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
  }

  async function onRun() {
    if (!fileName || !activeId) return
    setRunError(null)
    if ((meta.inputs?.length ?? 0) > 0 || aiSteps.length > 0) {
      if (document?.libraryId) {
        try {
          await openLibraryDocument(serverUrl, document.libraryId)
        } catch (error) {
          useLive.setState({
            error: error instanceof Error ? error.message : String(error),
          })
          return
        }
      }
      setPrepareFor({ server: serverUrl, documentId: activeId })
    } else {
      void startRun(fileName, activeId)
    }
  }

  function closeRunSetup() {
    setPrepareFor(null)
    setRunError(null)
    onCloseRequestedRun?.()
  }

  async function saveRunSetup(
    id: string,
    path: string,
    choice: RunModel | null,
    inputs?: Record<string, string>,
  ) {
    if (document?.libraryId) {
      await persistRunSetup(serverUrl, id, document.libraryId, {
        model: choice,
        inputs,
      })
    } else {
      chooseModel(modelPreferenceKey(serverUrl, path), choice)
    }
  }

  async function startRun(
    path: string,
    id: string,
    values?: Record<string, string>,
    model?: RunModel,
  ) {
    setStarting(true)
    setRunError(null)
    try {
      if (values && document?.libraryId) {
        await saveRunSetup(id, path, model ?? null, values)
      } else {
        await queueDocumentEdit(serverUrl, id, () =>
          persistDocument(serverUrl, id),
        )
      }
      if (useLive.getState().serverUrl !== serverUrl)
        throw new Error('The workspace server changed. Reopen run setup.')
      const doc = useWorkspace
        .getState()
        .documents.find((item) => item.id === id)
      if (!doc) return
      checkStepSaves(serverUrl, doc)
      if (!doc.libraryId && doc.dirty) {
        throw new Error(
          'Export this edited workflow to its original file and import it again before running.',
        )
      }
      const nodeIds = doc.nodes.map((node) => node.id)
      if (model) await run(path, nodeIds, values, model)
      else if (values) await run(path, nodeIds, values)
      else await run(path, nodeIds)
      if (useLive.getState().error)
        throw new Error(useLive.getState().error ?? 'Could not start the run.')
      closeRunSetup()
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      setRunError(message)
      if (!preparing) useLive.setState({ error: message })
    } finally {
      setStarting(false)
    }
  }

  const hasWorkflow = nodes.length > 0
  const hasServerAddress = serverUrl.trim().length > 0
  const preparing = Boolean(
    activeId &&
    ((prepareFor?.documentId === activeId && prepareFor.server === serverUrl) ||
      requestedRunFor === activeId) &&
    fileName,
  )
  const title =
    document?.customLabel && document.customLabel !== meta.id
      ? document.customLabel
      : workflowLabel(meta.id)
  const issueText = error ?? liveError
  const issue = error
    ? { label: 'Workflow needs attention', detail: error }
    : liveError && !preparing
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
                Editor
              </button>
              <button
                type="button"
                aria-pressed={workspaceView === 'orchestrator'}
                onClick={() => onWorkspaceViewChange('orchestrator')}
              >
                Orchestrator
              </button>
              <button
                type="button"
                aria-pressed={workspaceView === 'evaluations'}
                onClick={() => onWorkspaceViewChange('evaluations')}
              >
                Evaluations
              </button>
              <button
                type="button"
                aria-pressed={workspaceView === 'datasets'}
                onClick={() => onWorkspaceViewChange('datasets')}
              >
                Datasets
              </button>
              <button
                type="button"
                aria-pressed={workspaceView === 'docs'}
                onClick={() => onWorkspaceViewChange('docs')}
              >
                Docs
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
      {workspaceView === 'workflow' && (hasWorkflow || fileName) && (
        <div className="workflow-toolbar">
          <div className="min-w-0">
            <h1 className="workflow-title" title={fileName ?? meta.id}>
              {title}
            </h1>
            <div className="workflow-summary">
              <span>v{meta.version}</span>
              <span>
                {nodes.length} {nodes.length === 1 ? 'step' : 'steps'}
              </span>
              {document?.libraryId && (
                <span
                  className="workflow-save-state"
                  data-state={
                    saveError ? 'error' : document.dirty ? 'pending' : 'saved'
                  }
                >
                  {saveError
                    ? 'Save failed'
                    : document.dirty
                      ? 'Saving changes…'
                      : 'Saved to workspace'}
                </span>
              )}
            </div>
          </div>
          <div
            className="workflow-actions"
            role="group"
            aria-label="Workflow actions"
          >
            <div
              className="action-cluster"
              role="group"
              aria-label="Workflow files"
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
                onClick={() => setDrafting(true)}
                disabled={!hasServerAddress}
              >
                Draft with AI
              </button>
              <button
                type="button"
                className="btn"
                onClick={onExport}
                disabled={!hasWorkflow}
              >
                Export
              </button>
            </div>
            <div
              className="action-cluster"
              role="group"
              aria-label="Workflow details and run"
            >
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
              <button
                type="button"
                className="btn btn-primary"
                onClick={onRun}
                ref={runButtonRef}
                disabled={!fileName || !hasServerAddress || starting}
              >
                {starting ? 'Starting…' : 'Run'}
              </button>
            </div>
          </div>
          {fileName &&
            hasServerAddress &&
            (aiSteps.length > 0 || asksFor.length > 0) && (
              <div className="workflow-run-summary" aria-label="Before you run">
                {aiSteps.length > 0 && (
                  <span
                    className="workflow-model-summary"
                    title={runModel || undefined}
                  >
                    <span className="token-muted">Next run model</span>{' '}
                    {runModel || 'you choose one when you press Run'}
                  </span>
                )}
                {asksFor.length > 0 && (
                  <span>
                    <span className="token-muted">Run asks for</span>{' '}
                    {asksFor.map((d) => inputLabel(d.name)).join(', ')}
                  </span>
                )}
                {missingKeys.length > 0 && (
                  <span className="workflow-run-warning" role="status">
                    <mark>
                      {missingKeys.join(' and ')}{' '}
                      {missingKeys.length === 1 ? 'is' : 'are'} not set
                    </mark>
                    , so AI steps will fail.
                    <button type="button" onClick={onOpenSettings}>
                      Add key in Settings
                    </button>
                  </span>
                )}
              </div>
            )}
          {hasWorkflow && (!fileName || !hasServerAddress) && (
            <p className="workflow-run-hint">
              {!fileName
                ? 'To run this draft, export it into the server’s workflow folder and import that file.'
                : 'Set the server address in Settings before starting a run.'}
            </p>
          )}
        </div>
      )}
      {workspaceView === 'workflow' && saveError && activeId && (
        <div className="workspace-issue" role="alert">
          <strong>Workflow save failed</strong>
          <span>{saveError}</span>
          <button
            type="button"
            className="btn"
            onClick={() =>
              void queueDocumentEdit(serverUrl, activeId, () =>
                persistDocument(serverUrl, activeId),
              ).catch(() => {})
            }
          >
            Retry save
          </button>
        </div>
      )}
      {storageError && (
        <div className="workspace-issue" role="alert">
          <strong>Browser storage unavailable</strong>
          <span>Open tabs and drafts may be lost when you reload.</span>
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
      {drafting && (
        <DraftDialog
          libraryId={document?.libraryId}
          workflowName={title}
          localServers={discovery.servers}
          onSaved={(id) => openLibraryDocument(serverUrl, id)}
          onClose={() => setDrafting(false)}
        />
      )}
      {preparing && fileName && activeId && (
        <RunInputsModal
          key={activeId}
          workflowId={meta.id}
          workflowName={title}
          inputs={meta.inputs ?? []}
          aiSteps={aiSteps}
          defaultModels={declaredModels}
          discovery={discovery}
          savedModel={selectedModel}
          savedInputs={document?.runSetup?.inputs}
          onModelChange={(choice) => saveRunSetup(activeId, fileName, choice)}
          onSaveSetup={
            document?.libraryId
              ? (values, choice) =>
                  saveRunSetup(activeId, fileName, choice, values)
              : undefined
          }
          onSettings={onOpenSettings}
          onSourceSettings={onOpenSourceSettings}
          onCancel={closeRunSetup}
          onSubmit={(values, model) =>
            void startRun(fileName, activeId, values, model)
          }
          busy={starting}
          error={runError}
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

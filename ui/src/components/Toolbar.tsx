import { useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'

import { useShallow } from 'zustand/react/shallow'
import { downloadText } from '../download'
import { nodeKind } from '../core/model'
import type { RunState } from '../core/live'
import { fetchCommand, type RunModel } from '../liveClient'
import {
  modelPreferenceKey,
  refOf,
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
import { placeRun } from '../sessions'
import { useWorkspace } from '../store'
import {
  unsavedKeyOf,
  useKnownWorkers,
  useUnsavedSteps,
} from '../workerModels'
import { useInputValues } from '../runInputs'
import { useNeeds } from '../setupStatus'
import { describeStep, notAllowed } from '../core/steps'
import { searchModelsOf } from '../core/searchModels'
import { useToolAccess } from '../toolAccess'
import { Menu } from './Menu'
import { RunInputsModal } from './RunInputsModal'
import { VersionHistory } from './VersionHistory'
import { workflowLabel, documentName, inputLabel } from '../core/labels'
import { Icon } from './Icon'

// Toolbar is the Editor's single header row: what is open on the left, what you
// can do with it on the right (REQ-UI-45). It also owns starting a run
// (REQ-UI-02), import and export (REQ-UI-01), and workspace-wide problems.
export function Toolbar({
  tabs,
  runShown = false,
  onOpenTemplates,
  onOpenSettings,
  onOpenSourceSettings,
  importInputRef,
  onToggleWorkflowDetails,
  workflowDetailsOpen = false,
  detailsButtonRef,
  runButtonRef,
  requestedRunFor,
  onCloseRequestedRun,
}: {
  /** The open workflows and runs. Only the Editor shows them. */
  tabs?: ReactNode
  /** A run fills the Editor, so the workflow's own actions step aside. */
  runShown?: boolean
  onOpenTemplates: () => void
  onOpenSettings: () => void
  onOpenSourceSettings?: () => void
  importInputRef?: RefObject<HTMLInputElement | null>
  onToggleWorkflowDetails?: () => void
  workflowDetailsOpen?: boolean
  detailsButtonRef?: RefObject<HTMLButtonElement | null>
  runButtonRef?: RefObject<HTMLButtonElement | null>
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
  const definitions = useKnownWorkers(aiNodes.map((n) => n.data.node.worker ?? ''))
  const aiSteps = aiNodes.map(({ id }, i) => ({
    id,
    model: refOf(definitions[i]?.model) || undefined,
  }))

  const serverUrl = useLive((s) => s.serverUrl)
  const liveError = useLive((s) => s.error)
  const live = useLive((s) => s.live)
  const run = useLive((s) => s.run)
  const [prepareFor, setPrepareFor] = useState<{
    server: string
    documentId: string
  } | null>(null)
  const [starting, setStarting] = useState(false)
  const [runError, setRunError] = useState<string | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const discovery = useLocalModels(serverUrl)
  const selectedModel = useWorkflowModel()
  const chooseModel = useModelPreferences((s) => s.choose)
  const needs = useNeeds(selectedModel, useInputValues())
  const unsavedKeys = useUnsavedSteps(
    useShallow((s) => Object.keys(s).filter((key) => s[key])),
  )

  // What Run will need, said before the press instead of after a failure.
  const asksForModel = !selectedModel && aiSteps.some((step, i) => definitions[i] && !step.model)
  const asksFor = (meta.inputs ?? []).filter(
    (d) => d.required && !d.default && !document?.runSetup?.inputs?.[d.name],
  )
  const noKey = needs.filter((need) => need.env && need.state === 'missing')
  const missingKeys = [...new Set(noKey.map((need) => need.env))]
  // The AI steps are said together: one key may serve all of them.
  const failing = [
    ...new Set(
      noKey.flatMap(({ kind, steps }) =>
        kind === 'model' ? ['AI steps'] : steps.map(workflowLabel),
      ),
    ),
  ]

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
    if (
      (meta.inputs?.length ?? 0) > 0 ||
      aiSteps.length > 0 ||
      missingKeys.length > 0
    ) {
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

  /** The document as saved on the server, or why it is not saved there. */
  function savedDocument(id: string) {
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
    return doc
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
      const doc = savedDocument(id)
      if (!doc) return
      const nodeIds = doc.nodes.map((node) => node.id)
      const started = await run(path, nodeIds, values, model)
      if (!started)
        throw new Error(useLive.getState().error ?? 'Could not start the run.')
      placeRun(started, id)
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
  const { access } = useToolAccess()
  const hasServerAddress = serverUrl.trim().length > 0
  const preparing = Boolean(
    activeId &&
    ((prepareFor?.documentId === activeId && prepareFor.server === serverUrl) ||
      requestedRunFor === activeId) &&
    fileName,
  )
  const title = documentName(document?.customLabel, meta.id)
  const issueText = error ?? liveError
  const issue = error
    ? { label: 'Workflow needs attention', detail: error }
    : liveError && !preparing
      ? classifyIssue(liveError, live.state)
      : null

  const showWorkflow = !runShown && (hasWorkflow || Boolean(fileName))
  // Floats over the canvas, so what Run needs never costs another bar.
  const blocked = nodes
    .map(({ data: { node } }) => {
      const refused = notAllowed(node, access)
      return {
        id: node.id,
        why: refused
          ? `this workflow may not ${refused.list === 'http' ? 'reach' : 'run'} ${refused.name} yet.`
          : node.tool && describeStep(node).needs?.toLowerCase().concat('.'),
      }
    })
    .find(({ why }) => why)
  const unwritten = aiNodes.find((_, i) => definitions[i] === null)?.data.node
  const unsaved = aiNodes.find(({ data: { node } }) =>
    unsavedKeys.includes(
      unsavedKeyOf(serverUrl, { fileName, activeDocumentId: activeId }, node),
    ),
  )
  const beforeRun =
    hasWorkflow && !fileName ? (
      'To run this draft, export it into the server’s workflow folder and import that file.'
    ) : hasWorkflow && !hasServerAddress ? (
      'Set the server address in Settings before starting a run.'
    ) : unwritten ? (
      <span className="workflow-run-warning" role="status">
        <mark>{workflowLabel(unwritten.id)} is not saved yet</mark>, so the
        workflow cannot run.
        <button
          type="button"
          onClick={() => useWorkspace.getState().selectNode(unwritten.id)}
        >
          Open step
        </button>
      </span>
    ) : unsaved ? (
      <span className="workflow-run-warning" role="status">
        <mark>{workflowLabel(unsaved.id)} has unsaved changes</mark>. A run uses
        its last saved version.
        <button
          type="button"
          onClick={() => useWorkspace.getState().selectNode(unsaved.id)}
        >
          Open step
        </button>
      </span>
    ) : missingKeys.length > 0 ? (
      <span className="workflow-run-warning" role="status">
        <mark>
          {missingKeys.join(' and ')} {missingKeys.length === 1 ? 'is' : 'are'}{' '}
          not set
        </mark>
        , so {failing.join(' and ')} will fail.
        <button type="button" onClick={() => void onRun()}>
          Add key
        </button>
      </span>
    ) : blocked ? (
      <span className="workflow-run-warning" role="status">
        <mark>{workflowLabel(blocked.id)} is not ready</mark>: {blocked.why}
        <button
          type="button"
          onClick={() => useWorkspace.getState().selectNode(blocked.id)}
        >
          Open step
        </button>
      </span>
    ) : asksForModel ? (
      'You choose a model when you press Run.'
    ) : asksFor.length > 0 ? (
      <span>
        <span className="token-muted">Run asks for</span>{' '}
        {asksFor.map((d) => inputLabel(d.name)).join(', ')}
      </span>
    ) : null

  return (
    <header className="app-toolbar">
      <input
        ref={fileRef}
        type="file"
        accept=".yaml,.yml,.json"
        className="hidden"
        onChange={onFile}
        data-testid="import-input"
      />
      {tabs && (
        <div className="editor-header">
          {tabs}
          {showWorkflow && (
            <div
              className="workflow-actions"
              role="group"
              aria-label="Workflow actions"
            >
              <h1 className="sr-only">{title}</h1>
              {document?.libraryId && (
                <button
                  type="button"
                  className="workflow-save-state"
                  onClick={() => setHistoryOpen(true)}
                  data-state={
                    saveError ? 'error' : document.dirty ? 'pending' : 'saved'
                  }
                  title={`Version history. Version ${meta.version}, ${nodes.length} ${nodes.length === 1 ? 'step' : 'steps'}`}
                >
                  <Icon name="history" />
                  {saveError
                    ? 'Save failed'
                    : document.dirty
                      ? 'Saving…'
                      : 'Saved'}
                </button>
              )}
              {onToggleWorkflowDetails && (
                <button
                  ref={detailsButtonRef}
                  type="button"
                  className="btn"
                  aria-expanded={workflowDetailsOpen}
                  aria-controls="workflow-details"
                  title="Details"
                  onClick={onToggleWorkflowDetails}
                >
                  <Icon name="panel" />
                  Details
                </button>
              )}
              <Menu
                label="More workflow actions"
                items={[
                  {
                    label: 'Version history',
                    icon: 'history',
                    onSelect: () => setHistoryOpen(true),
                    disabled: !document?.libraryId,
                  },
                  {
                    label: 'Browse templates',
                    icon: 'templates',
                    onSelect: onOpenTemplates,
                  },
                  {
                    label: 'Import workflow',
                    icon: 'folder',
                    onSelect: () => fileRef.current?.click(),
                  },
                  {
                    label: 'Export workflow',
                    icon: 'download',
                    onSelect: onExport,
                    disabled: !hasWorkflow,
                  },
                ]}
              />
              <button
                type="button"
                className="btn btn-primary"
                onClick={onRun}
                ref={runButtonRef}
                disabled={!fileName || !hasServerAddress || starting}
              >
                <Icon name="play" />
                {starting ? 'Starting…' : 'Run'}
              </button>
            </div>
          )}
          {showWorkflow && beforeRun && (
            <div className="workflow-run-summary" aria-label="Before you run">
              {beforeRun}
            </div>
          )}
        </div>
      )}
      {tabs && saveError && activeId && (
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
            <Icon name="refresh" />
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
              <Icon name="settings" />
              Open Settings
            </button>
          )}
        </div>
      )}
      {historyOpen && document?.libraryId && (
        <VersionHistory
          libraryId={document.libraryId}
          name={title}
          onClose={() => setHistoryOpen(false)}
        />
      )}
      {preparing && fileName && activeId && (
        <RunInputsModal
          key={activeId}
          workflowId={meta.id}
          workflowName={title}
          inputs={meta.inputs ?? []}
          aiSteps={aiSteps}
          searches={searchModelsOf(nodes.map((n) => n.data.node))}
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
          onCommand={async (values, model) => {
            await queueDocumentEdit(serverUrl, activeId, () =>
              persistDocument(serverUrl, activeId),
            )
            savedDocument(activeId)
            return fetchCommand(serverUrl, fileName, values, model)
          }}
          busy={starting}
          error={runError}
        />
      )}
    </header>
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

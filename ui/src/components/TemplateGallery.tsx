import { useEffect, useState } from 'react'

import {
  fetchLibrary,
  fetchLibraryWorkflow,
  importTemplate,
} from '../liveClient'
import type { LibraryEntry } from '../core/audit'
import { workflowLabel } from '../core/labels'
import { useLive } from '../liveStore'
import { useWorkspace } from '../store'
import { WorkspaceDialog } from './WorkspaceDialog'

const templateDescriptions: Record<string, string> = {
  'pr-review':
    'Review a public GitHub pull request and get a verdict with prioritized findings.',
  'test-generator':
    'Generate a test file from the raw URL of a public GitHub source file.',
  'change-risk':
    'Turn a GitHub compare API URL into a scored risk report and suggested actions.',
  'refactor-plan':
    'Turn uncommitted changes into a refactor plan. Requires Git and a local checkout in the server workspace.',
  'release-notes':
    'Draft release notes from a patch or diff URL on a host allowed by the workflow.',
  'dependency-audit':
    'Review a dependency manifest such as go.mod or package.json in the server workspace.',
  'pr-review-autofix':
    'Review a pull request and propose a fix. Any repository changes require approval.',
}

function formatDuration(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(ms % 1000 === 0 ? 0 : 1)}s`
  return `${ms}ms`
}

// TemplateGallery is the one-click-import surface M1.14/REQ-UI-05 asks for —
// every template is a real `wee export` bundle (no UI-only format), listed
// via GET /api/templates and materialized via POST /api/templates/{name}/
// import, which unpacks real YAML files under the server's workspace state dir
// and hands back the workflow — importing it here goes through the exact same
// importText path a file picked from disk would (PRIN-02, no second import
// mechanism). An overlay, same family as the ⌘K CommandPalette (M1.11) — a
// transient picker, not a panel someone lives in, so it isn't the "no modal"
// rule M1.13 set for the Inspector/Artifact viewer.
export function TemplateGallery({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const templates = useLive((s) => s.templates)
  const templatesError = useLive((s) => s.templatesError)
  const loadTemplates = useLive((s) => s.loadTemplates)
  const serverUrl = useLive((s) => s.serverUrl)
  const importText = useWorkspace((s) => s.importText)
  const [savedWorkflows, setSavedWorkflows] = useState<LibraryEntry[]>([])
  const [importingName, setImportingName] = useState<string | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [loadedAddress, setLoadedAddress] = useState<string | null>(null)
  const loading = loadedAddress !== serverUrl

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void fetchLibrary(serverUrl)
      .then((entries) => {
        if (!cancelled) setSavedWorkflows(entries)
      })
      .catch(() => {
        if (!cancelled) setSavedWorkflows([])
      })
    void loadTemplates().finally(() => {
      if (!cancelled) setLoadedAddress(serverUrl)
    })
    return () => {
      cancelled = true
    }
  }, [open, loadTemplates, serverUrl])

  if (!open) return null
  function close() {
    setLoadedAddress(null)
    setImportError(null)
    onOpenChange(false)
  }

  async function pick(name: string) {
    setImportingName(name)
    setImportError(null)
    try {
      const { workflowPath, workflow, libraryId } = await importTemplate(
        serverUrl,
        name,
      )
      if (libraryId)
        importText(JSON.stringify(workflow), 'json', workflowPath, {
          id: libraryId,
          name,
        })
      else importText(JSON.stringify(workflow), 'json', workflowPath)
      close()
    } catch (e) {
      setImportError(e instanceof Error ? e.message : String(e))
    } finally {
      setImportingName(null)
    }
  }

  async function openSaved(item: LibraryEntry) {
    const workspace = useWorkspace.getState()
    const opened = workspace.documents.find((doc) => doc.libraryId === item.id)
    if (opened) {
      workspace.switchDocument(opened.id)
      close()
      return
    }
    setImportingName(item.id)
    setImportError(null)
    try {
      const { entry, workflow } = await fetchLibraryWorkflow(serverUrl, item.id)
      importText(JSON.stringify(workflow), 'json', entry.path, entry)
      close()
    } catch (e) {
      setImportError(e instanceof Error ? e.message : String(e))
    } finally {
      setImportingName(null)
    }
  }

  return (
    <WorkspaceDialog
      title="Workflow templates"
      description="Start with a template or reopen a saved workflow."
      onClose={close}
    >
      <div className="dialog-content">
        {savedWorkflows.length > 0 && (
          <section className="saved-workflows">
            <h3>Saved workflows</h3>
            {savedWorkflows.map((entry) => (
              <button
                type="button"
                className="btn"
                key={entry.id}
                onClick={() => void openSaved(entry)}
                disabled={importingName !== null}
              >
                <span>{workflowLabel(entry.name)}</span>
                <small>
                  {entry.id === entry.workflowId
                    ? `v${entry.version}`
                    : entry.id}
                </small>
              </button>
            ))}
          </section>
        )}
        {loading && (
          <div className="dialog-message" role="status">
            Loading templates…
          </div>
        )}
        {!loading && templatesError && (
          <div className="dialog-message dialog-error" role="alert">
            <div className="font-medium">Could not load templates</div>
            <div>{templatesError}</div>
            <p>
              Check that wee serve is running and that the address in Settings
              is correct.
            </p>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setLoadedAddress(null)
                void loadTemplates().finally(() => setLoadedAddress(serverUrl))
              }}
            >
              Try again
            </button>
          </div>
        )}
        {importError && (
          <div className="dialog-message dialog-error" role="alert">
            <div className="font-medium">Import failed</div>
            <div>{importError}</div>
          </div>
        )}
        {templates.length === 0 && !templatesError && !loading && (
          <div className="dialog-message">
            <strong>No templates configured</strong>
            <p>
              Import a workflow file from the canvas, or start{' '}
              <code>wee serve --templates</code> with a directory of exported
              bundles.
            </p>
          </div>
        )}
        <div className="template-list">
          {!loading &&
            !templatesError &&
            [...templates]
              .sort((a, b) => Number(a.writeCapable) - Number(b.writeCapable))
              .map((t) => {
                // Defensive: tools/inputs are server-guaranteed non-null arrays
                // (core/registry.DeriveTemplateFacts), but a client shouldn't
                // crash on .length if that guarantee ever drifts.
                const tools = t.tools ?? []
                const inputs = t.inputs ?? []
                return (
                  <button
                    key={t.name}
                    type="button"
                    disabled={importingName !== null}
                    onClick={() => void pick(t.name)}
                    className="template-option"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="template-name">
                        {workflowLabel(t.name)}
                      </div>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          t.writeCapable
                            ? 'bg-amber-50 text-amber-700'
                            : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {t.writeCapable ? 'write-capable' : 'read-only'}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-xs text-neutral-500">
                      v{t.version}
                    </div>
                    {templateDescriptions[t.workflowId] && (
                      <p className="mt-2 text-sm token-muted">
                        {templateDescriptions[t.workflowId]}
                      </p>
                    )}
                    <div className="template-facts">
                      <span>
                        {t.nodeCount} step{t.nodeCount === 1 ? '' : 's'}
                      </span>
                      <span title="Cost limit">
                        {t.expectedCostUsd > 0
                          ? `≤ $${t.expectedCostUsd.toFixed(2)}`
                          : 'No cost limit'}
                      </span>
                      <span title="Time limit">
                        {t.expectedDurationMs > 0
                          ? `≤ ${formatDuration(t.expectedDurationMs)}`
                          : 'No time limit'}
                      </span>
                      <span>
                        {tools.length > 0 ? tools.join(', ') : 'no tools'}
                      </span>
                    </div>
                    {inputs.length > 0 && (
                      <div className="template-inputs">
                        <div className="template-inputs-label">
                          What you’ll need
                        </div>
                        <ul className="space-y-0.5">
                          {inputs.map((input) => (
                            <li
                              key={input.name}
                              className="text-xs text-neutral-500"
                            >
                              <span className="font-mono text-neutral-700">
                                {input.name}
                              </span>
                              {input.required && (
                                <span className="ml-1 text-[10px] text-red-600">
                                  required
                                </span>
                              )}
                              {input.description && (
                                <span> — {input.description}</span>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <div className="template-open">
                      {importingName === t.name
                        ? 'Opening template…'
                        : 'Open workflow →'}
                    </div>
                  </button>
                )
              })}
        </div>
      </div>
    </WorkspaceDialog>
  )
}

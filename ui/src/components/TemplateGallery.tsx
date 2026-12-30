import { useEffect, useId, useState } from 'react'

import { fetchLibrary } from '../liveClient'
import type { LibraryEntry, Template } from '../core/audit'
import { inputLabel, workflowLabel } from '../core/labels'
import { useLive } from '../liveStore'
import { openLibraryDocument, openTemplate } from '../workspacePersistence'
import { toolIcon, type StepIconName } from '../core/steps'
import { StepIcon } from './StepIcon'
import { WorkspaceDialog } from './WorkspaceDialog'
import { Icon } from './Icon'

// The templates shown first. One of them saves a file, after an approval,
// and its card says so.
const featured = ['ask-your-docs', 'deep-research', 'api-security-review', 'three-ways']

const starterOrder: Record<string, number> = {
  'first-review': 0,
  'pr-review': 1,
  'change-risk': 2,
  'issue-triage': 3,
}

const templateDescriptions: Record<string, string> = {
  'ask-your-docs':
    'Ask a folder of documents a question. The answer names the file and its lines, and another step checks each one.',
  'deep-research':
    'Answer a question from published papers, for and against. A reviewer takes out what the sources do not support.',
  'api-security-review':
    'Look for access and data flaws in the description of your API and in recorded requests. Another step checks each one.',
  'three-ways':
    'Get three solutions that did not see each other, compared by your criteria, and save the decision you approve.',
  'first-review':
    'Review a small change that comes with the example. It needs nothing but a model.',
  'pr-review':
    'Review a public GitHub pull request and get prioritized findings.',
  'test-generator': 'Draft a test file for a public GitHub source file.',
  'change-risk':
    'Turn a GitHub comparison into a risk report with suggested actions.',
  'issue-triage':
    'Classify a public GitHub issue as a bug, feature, docs, or other.',
  'refactor-plan':
    'Turn uncommitted changes in a local checkout into a refactor plan.',
  'release-notes': 'Draft release notes from a public patch or diff.',
  'dependency-audit': 'Review a dependency manifest from the server workspace.',
  'pr-review-autofix':
    'Review a public GitHub PR and propose a fix for one Go file. The run asks for approval before changing the checkout or publishing to GitHub.',
}

function formatDuration(ms: number): string {
  if (ms >= 60_000 && ms % 60_000 === 0) return `${ms / 60_000} min`
  if (ms >= 1000) return `${(ms / 1000).toFixed(ms % 1000 === 0 ? 0 : 1)}s`
  return `${ms}ms`
}

export function TemplateGallery({
  open,
  onOpenChange,
  onWorkflowOpened,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onWorkflowOpened?: () => void
}) {
  const templates = useLive((s) => s.templates)
  const templatesError = useLive((s) => s.templatesError)
  const loadTemplates = useLive((s) => s.loadTemplates)
  const serverUrl = useLive((s) => s.serverUrl)
  const [view, setView] = useState<'templates' | 'advanced' | 'saved'>(
    'templates',
  )
  const [saved, setSaved] = useState<{
    entries: LibraryEntry[]
    error?: string
  } | null>(null)
  const [action, setAction] = useState<string | null>(null)
  const [openError, setOpenError] = useState<string | null>(null)
  const [loadedAddress, setLoadedAddress] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [query, setQuery] = useState('')
  const loading = loadedAddress !== serverUrl

  useEffect(() => {
    if (!open) return
    let active = true
    void fetchLibrary(serverUrl).then(
      (entries) => {
        if (active) setSaved({ entries })
      },
      (error: unknown) => {
        if (active)
          setSaved({
            entries: [],
            error: error instanceof Error ? error.message : String(error),
          })
      },
    )
    void loadTemplates().finally(() => {
      if (active) setLoadedAddress(serverUrl)
    })
    return () => {
      active = false
    }
  }, [open, loadTemplates, reload, serverUrl])

  if (!open) return null
  const first = featured.flatMap((name) =>
    templates.filter((template) => template.name === name),
  )
  const starters = templates
    .filter((template) => !template.writeCapable && !first.includes(template))
    .sort((a, b) => (starterOrder[a.name] ?? 4) - (starterOrder[b.name] ?? 4))

  const advanced = templates.filter(
    (template) => template.writeCapable && !first.includes(template),
  )
  const savedMatches =
    saved?.entries.filter((entry) =>
      `${workflowLabel(entry.name)} ${entry.id}`
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    ) ?? []
  const listError = view === 'saved' ? saved?.error : templatesError
  const showAdvanced =
    view === 'advanced' ||
    (first.length + starters.length === 0 && advanced.length > 0)

  function retry() {
    setLoadedAddress(null)
    setSaved(null)
    setReload((current) => current + 1)
  }

  function close() {
    setLoadedAddress(null)
    setSaved(null)
    setView('templates')
    setQuery('')
    setOpenError(null)
    onOpenChange(false)
  }

  async function openWorkflow(key: string, load: () => Promise<void>) {
    setAction(key)
    setOpenError(null)
    try {
      await load()
      onWorkflowOpened?.()
      close()
    } catch (error) {
      setOpenError(error instanceof Error ? error.message : String(error))
    } finally {
      setAction(null)
    }
  }

  function pick(template: Template) {
    void openWorkflow(`template:${template.name}`, () =>
      openTemplate(serverUrl, template.name),
    )
  }

  function openSaved(item: LibraryEntry) {
    void openWorkflow(`saved:${item.id}`, async () => {
      await openLibraryDocument(serverUrl, item.id)
    })
  }

  return (
    <WorkspaceDialog
      title={view === 'saved' ? 'Saved workflows' : 'Workflow templates'}
      onClose={close}
    >
      <div className="dialog-content workflow-picker">
        <div
          className="segmented"
          role="group"
          aria-label="Workflow library"
        >
          <button
            type="button"
            aria-pressed={view === 'templates' && !showAdvanced}
            onClick={() => setView('templates')}
          >
            Templates
          </button>
          {advanced.length > 0 && (
            <button
              type="button"
              aria-pressed={view !== 'saved' && showAdvanced}
              onClick={() => setView('advanced')}
            >
              Advanced
            </button>
          )}
          <button
            type="button"
            aria-pressed={view === 'saved'}
            onClick={() => setView('saved')}
          >
            Saved workflows
          </button>
        </div>

        {openError && (
          <div className="dialog-message dialog-error" role="alert">
            <strong>Could not open the workflow</strong>
            <div>{openError}</div>
          </div>
        )}
        {listError ? (
          <div className="dialog-message dialog-error" role="alert">
            <strong>
              {view === 'saved'
                ? 'Could not load saved workflows'
                : 'Could not load templates'}
            </strong>
            <div>{listError}</div>
            <button type="button" className="btn" onClick={retry}>
              <Icon name="refresh" />
              Try again
            </button>
          </div>
        ) : view === 'saved' ? (
          <section className="saved-workflows" aria-label="Saved workflows">
            {saved === null ? (
              <p role="status" className="token-muted">
                Loading saved workflows…
              </p>
            ) : saved.entries.length === 0 ? (
              <div className="dialog-message">
                <p>Open a template and it will appear here.</p>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setView('templates')}
                >
                  <Icon name="templates" />
                  Browse templates
                </button>
              </div>
            ) : (
              <>
                <input
                  type="search"
                  aria-label="Filter saved workflows"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Filter by name"
                  className="workspace-input"
                />
                {savedMatches.length === 0 && (
                  <p className="token-muted">No workflows match this name.</p>
                )}
                {savedMatches.length > 0 && (
                  <div className="rows" data-arrows="y">
                    {savedMatches.map((entry) => (
                      <button
                        type="button"
                        className="row-link"
                        key={entry.id}
                        onClick={() => openSaved(entry)}
                        disabled={action !== null}
                      >
                        <span className="row-text">
                          <strong>{workflowLabel(entry.name)}</strong>
                          {entry.id !== entry.workflowId && (
                            <small>{entry.id}</small>
                          )}
                        </span>
                        <small>
                          {action === `saved:${entry.id}`
                            ? 'Opening…'
                            : `v${entry.version}`}
                        </small>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </section>
        ) : loading ? (
          <p className="dialog-message" role="status">
            Loading templates…
          </p>
        ) : templates.length === 0 ? (
          <div className="dialog-message">
            <strong>No templates configured</strong>
            <p>
              Import a workflow file, or start{' '}
              <code>wee serve --templates</code> with a directory of exported
              bundles.
            </p>
          </div>
        ) : (
          <>
            {!showAdvanced && first.length > 0 && (
              <section
                className="workflow-picker-section"
                aria-label="Complete workflows"
              >
                <h3>Complete workflows</h3>
                <p>
                  Several steps that check each other. They come with an example,
                  so you can run them as they are.
                </p>
                <div className="template-list">
                  {first.map((template) => (
                    <TemplateCard
                      key={template.name}
                      template={template}
                      onOpen={() => pick(template)}
                      action={action}
                    />
                  ))}
                </div>
              </section>
            )}
            {!showAdvanced && starters.length > 0 && (
              <section
                className="workflow-picker-section"
                aria-label="Read-only starters"
              >
                <h3>Read-only starters</h3>
                <p>They read, then report. Nothing is changed.</p>
                <div className="template-list">
                  {starters.map((template) => (
                    <TemplateCard
                      key={template.name}
                      template={template}
                      onOpen={() => pick(template)}
                      action={action}
                    />
                  ))}
                </div>
              </section>
            )}
            {showAdvanced && advanced.length > 0 && (
              <section
                className="workflow-picker-section"
                aria-label="Advanced workflows"
              >
                <h3>Advanced workflows</h3>
                <p>They can write changes, after you approve them.</p>
                <div className="template-list">
                  {advanced.map((template) => (
                    <TemplateCard
                      key={template.name}
                      template={template}
                      onOpen={() => pick(template)}
                      action={action}
                    />
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </WorkspaceDialog>
  )
}

function TemplateCard({
  template,
  onOpen,
  action,
}: {
  template: Template
  onOpen: () => void
  action: string | null
}) {
  const id = useId()
  const { name, writeCapable } = template
  const inputs = template.inputs ?? []
  const tools = template.tools ?? []
  // What it works with: a model, then one mark for each kind of tool.
  const marks = new Set<StepIconName>(['ai', ...tools.map(toolIcon)])
  return (
    <article className="template-option">
      <span className="template-marks">
        {[...marks].map((icon) => (
          <StepIcon key={icon} name={icon} />
        ))}
        {writeCapable && (
          <span className="template-approval-badge">Approval required</span>
        )}
      </span>
      <h4 id={id} className="template-name">
        {workflowLabel(name)}
      </h4>
      {templateDescriptions[template.workflowId] && (
        <p className="template-description">
          {templateDescriptions[template.workflowId]}
        </p>
      )}
      {inputs.length > 0 && (
        <ul className="template-requirements" aria-label="Template inputs">
          {inputs.map((input) => (
            <li key={input.name}>
              <strong>{inputLabel(input.name)}</strong>{' '}
              <span className="token-muted">
                {input.required ? 'Required' : 'Optional'}
              </span>
            </li>
          ))}
        </ul>
      )}
      {writeCapable && tools.length > 0 && (
        <details className="template-details">
          <summary>Tools and version</summary>
          <p>
            v{template.version} · {tools.join(', ')}
          </p>
        </details>
      )}
      <div className="template-card-footer">
        <p className="template-facts">
          <span>
            {template.nodeCount} {template.nodeCount === 1 ? 'step' : 'steps'}
          </span>
          {template.expectedCostUsd > 0 && (
            <span>Cost cap ${template.expectedCostUsd.toFixed(2)}</span>
          )}
          {template.expectedDurationMs > 0 && (
            <span>
              Time limit {formatDuration(template.expectedDurationMs)}
            </span>
          )}
        </p>
        <button
          type="button"
          className="btn"
          disabled={action !== null}
          onClick={onOpen}
          aria-labelledby={`${id}-action ${id}`}
        >
          <Icon name="open" />
          <span id={`${id}-action`}>
            {action === `template:${name}` ? 'Opening…' : 'Open'}
          </span>
        </button>
      </div>
    </article>
  )
}

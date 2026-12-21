import { useEffect, useId, useState } from 'react'

import {
  acceptDraft,
  type AuthorDraft,
  draftWorkflow,
  fetchSettings,
  type LocalModelServer,
} from '../liveClient'
import { useLive } from '../liveStore'
import { WorkspaceDialog } from './WorkspaceDialog'

const builtIn = [
  { id: 'openai', label: 'OpenAI' },
  { id: 'anthropic', label: 'Anthropic' },
]

// DraftDialog is AI authoring in the Editor (REQ-AUTHOR-01..05, ADR 0024): a
// model drafts a workflow or revises the saved one, the person reviews the
// problems and changes, and only Save writes anything. Nothing runs.
export function DraftDialog({
  libraryId,
  workflowName,
  localServers,
  onSaved,
  onClose,
}: {
  libraryId?: string
  workflowName?: string
  localServers: LocalModelServer[]
  onSaved: (libraryId: string) => Promise<unknown>
  onClose: () => void
}) {
  const formId = useId()
  const serverUrl = useLive((s) => s.serverUrl)
  const [connections, setConnections] = useState(builtIn)
  const [description, setDescription] = useState('')
  const [provider, setProvider] = useState('openai')
  const [model, setModel] = useState('gpt-4.1')
  const [maxTokens, setMaxTokens] = useState(30000)
  const [revise, setRevise] = useState(Boolean(libraryId))
  const [busy, setBusy] = useState<'drafting' | 'saving' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<AuthorDraft | null>(null)

  useEffect(() => {
    let active = true
    void fetchSettings(serverUrl)
      .then((settings) => {
        const saved = (settings.connections ?? [])
          .filter((c) => c.kind === 'model-provider')
          .map((c) => ({ id: c.id, label: c.label || c.id }))
        if (active) setConnections([...builtIn, ...saved])
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [serverUrl])

  const providers = [
    ...connections,
    ...localServers.map((s) => ({ id: s.id, label: s.label })),
  ]
  const models = localServers.find((s) => s.id === provider)?.models ?? []
  const base = revise ? libraryId : undefined
  const valid = Boolean(result?.draft) && (result?.problems ?? []).length === 0

  async function draft() {
    setBusy('drafting')
    setError(null)
    setResult(null)
    try {
      setResult(
        await draftWorkflow(serverUrl, {
          description,
          provider,
          model: model.trim(),
          maxTokens,
          libraryId: base,
        }),
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  async function save() {
    if (!result) return
    setBusy('saving')
    setError(null)
    try {
      const entry = await acceptDraft(serverUrl, result, base)
      await onSaved(entry.id)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(null)
    }
  }

  const p = result?.provenance
  return (
    <WorkspaceDialog
      title="Draft with AI"
      description="A model proposes a workflow. Nothing runs, and nothing is saved until you choose Save."
      onClose={onClose}
    >
      <form
        id={formId}
        className="dialog-content run-inputs"
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy && description.trim() && model.trim()) void draft()
        }}
      >
        <label htmlFor={`${formId}-description`}>Describe the process or the change</label>
        <textarea
          id={`${formId}-description`}
          className="workspace-input"
          rows={4}
          required
          autoFocus
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        {libraryId && (
          <label>
            <input
              type="checkbox"
              checked={revise}
              onChange={(e) => setRevise(e.target.checked)}
            />{' '}
            Revise the saved version of {workflowName ?? 'this workflow'}
          </label>
        )}
        <div className="draft-model">
          <label>
            Drafting connection
            <select
              className="workspace-input"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
            >
              {providers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Drafting model
            <input
              className="workspace-input"
              list={`${formId}-models`}
              required
              value={model}
              onChange={(e) => setModel(e.target.value)}
            />
            <datalist id={`${formId}-models`}>
              {models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>
          <label>
            Token budget
            <input
              className="workspace-input"
              type="number"
              min={1000}
              step={1000}
              value={maxTokens}
              onChange={(e) => setMaxTokens(Number(e.target.value))}
            />
          </label>
        </div>
        <p className="token-muted">
          A capable hosted model drafts reliably. Small local models work, but
          review their drafts carefully.
        </p>
        <button type="submit" className="btn" disabled={busy !== null}>
          {busy === 'drafting' ? 'Drafting…' : result ? 'Draft again' : 'Draft'}
        </button>

        {error && (
          <p role="alert" className="dialog-message dialog-error">
            {error}
          </p>
        )}
        {p && (
          <p className="token-muted">
            Drafted by {p.provider}:{p.model} in {p.attempts}{' '}
            {p.attempts === 1 ? 'attempt' : 'attempts'},{' '}
            {p.inputTokens + p.outputTokens} tokens, ${p.costUsd.toFixed(4)}.
          </p>
        )}
        {(result?.problems ?? []).length > 0 && (
          <section aria-label="Problems">
            <h3>Problems to fix before saving</h3>
            <ul>
              {result?.problems?.map((problem) => <li key={problem}>{problem}</li>)}
            </ul>
          </section>
        )}
        {(result?.changes ?? []).length > 0 && (
          <section aria-label="Changes">
            <h3>Changes</h3>
            <ul>
              {result?.changes?.map((c, i) => (
                <li key={i}>
                  {c.concern && <strong>{c.concern}: </strong>}
                  {c.op} {c.target}
                  {c.detail ? ` — ${c.detail}` : ''}
                </li>
              ))}
            </ul>
          </section>
        )}
        {result && (
          <div className="draft-actions">
            <button type="button" className="btn" onClick={onClose}>
              Discard
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!valid || busy !== null}
              onClick={() => void save()}
            >
              {busy === 'saving' ? 'Saving…' : 'Save to workspace'}
            </button>
          </div>
        )}
      </form>
    </WorkspaceDialog>
  )
}

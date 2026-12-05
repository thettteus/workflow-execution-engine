import { useId, useState } from 'react'

import type { Connection } from '../core/audit'
import type { InputDecl } from '../core/model'
import { fetchConnectionModels, type RunModel } from '../liveClient'
import { useLive } from '../liveStore'
import { WorkspaceDialog } from './WorkspaceDialog'

// RunInputsModal prepares a run: it collects values for a Workflow's declared
// Inputs (REQ-INPUT-01) and, when the person has OpenAI-compatible model
// connections, lets them run every Worker on one of those models instead of
// the models the Workers declare (REQ-UI-32, REQ-MODEL-07). Same overlay shell
// as TemplateGallery/CommandPalette: a transient picker, not a panel someone
// lives in. Toolbar renders it only when there is something to choose; a
// workflow with no inputs and no such connection runs straight from Run.
export function RunInputsModal({
  inputs,
  modelConnections = [],
  onCancel,
  onSubmit,
}: {
  inputs: InputDecl[]
  modelConnections?: Connection[]
  onCancel: () => void
  onSubmit: (values: Record<string, string>, model?: RunModel) => void
}) {
  const formId = useId()
  const serverUrl = useLive((s) => s.serverUrl)
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(inputs.map((d) => [d.name, d.default ?? ''])),
  )
  const [provider, setProvider] = useState('')
  const [modelId, setModelId] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [modelHint, setModelHint] = useState('')

  const missing = inputs.filter((d) => d.required && !values[d.name]?.trim())
  const canRun = missing.length === 0 && (!provider || modelId.trim() !== '')

  function chooseProvider(id: string) {
    setProvider(id)
    setModels([])
    setModelId('')
    setModelHint(id ? 'Asking the server for its models…' : '')
    if (!id) return
    fetchConnectionModels(serverUrl, id)
      .then((list) => {
        setModels(list)
        setModelId((current) => current || list[0] || '')
        setModelHint(list.length ? `${list.length} model${list.length === 1 ? '' : 's'} on this server.` : 'The server lists no models; type the model id.')
      })
      .catch((e: unknown) => {
        setModelHint(`${e instanceof Error ? e.message : String(e)} Type the model id to run anyway.`)
      })
  }

  function submit() {
    if (!canRun) return
    if (provider) onSubmit(values, { provider, model: modelId.trim() })
    else onSubmit(values)
  }

  return (
    <WorkspaceDialog
      title={inputs.length > 0 ? 'Run inputs' : 'Prepare run'}
      description={inputs.length > 0 ? 'Choose the data this execution will use.' : 'Choose the model this execution will use.'}
      onClose={onCancel}
      compact
    >
      <form
        id={formId}
        className="dialog-content run-inputs"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        {inputs.map((d, index) => {
          const fieldId = `${formId}-${index}`
          return (
            <div key={d.name}>
              <div className="mb-1 flex items-baseline gap-1.5">
                <label htmlFor={fieldId} className="font-medium">
                  {d.name}
                </label>
                <span className="token-muted text-xs">
                  {d.required ? 'Required' : 'Optional'}
                </span>
              </div>
              {d.description && (
                <p id={`${fieldId}-hint`} className="mb-2 token-muted text-xs">
                  {d.description}
                </p>
              )}
              <input
                id={fieldId}
                type="text"
                required={d.required}
                aria-describedby={d.description ? `${fieldId}-hint` : undefined}
                value={values[d.name] ?? ''}
                onChange={(e) =>
                  setValues((v) => ({ ...v, [d.name]: e.target.value }))
                }
                placeholder={d.default}
                className="workspace-input"
              />
            </div>
          )
        })}
        {modelConnections.length > 0 && (
          <div>
            <div className="mb-1 flex items-baseline gap-1.5">
              <label htmlFor={`${formId}-model-source`} className="font-medium">
                Model
              </label>
              <span className="token-muted text-xs">For every Worker</span>
            </div>
            <select
              id={`${formId}-model-source`}
              value={provider}
              onChange={(e) => chooseProvider(e.target.value)}
              className="workspace-input"
            >
              <option value="">As each Worker declares</option>
              {modelConnections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label || c.id}
                </option>
              ))}
            </select>
            {provider && (
              <>
                <input
                  aria-label="Model id"
                  list={`${formId}-models`}
                  required
                  value={modelId}
                  onChange={(e) => setModelId(e.target.value)}
                  placeholder="model id, e.g. mlx-community/Qwen3-4B-4bit"
                  className="workspace-input mt-2 font-mono"
                />
                <datalist id={`${formId}-models`}>
                  {models.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
                {modelHint && <p className="mt-1 token-muted text-xs" role="status">{modelHint}</p>}
              </>
            )}
          </div>
        )}
      </form>
      <div className="dialog-footer">
        <p className="token-muted text-xs">
          {canRun
            ? 'Follow the run in Timeline.'
            : missing.length > 0
              ? 'Fill in all required fields to run.'
              : 'Choose a model id to run.'}
        </p>
        <button
          type="submit"
          form={formId}
          className="btn btn-primary"
          disabled={!canRun}
        >
          Run
        </button>
      </div>
    </WorkspaceDialog>
  )
}

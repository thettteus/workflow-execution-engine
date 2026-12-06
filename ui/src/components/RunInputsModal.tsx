import { useEffect, useId, useState } from 'react'

import type { Connection } from '../core/audit'
import type { InputDecl } from '../core/model'
import {
  fetchConnectionModels,
  fetchSettings,
  type LocalModelServer,
  type RunModel,
} from '../liveClient'
import { useLive } from '../liveStore'
import {
  isSmallModel,
  modelQualityNote,
  refreshLocalModels,
} from '../modelSelection'
import { WorkspaceDialog } from './WorkspaceDialog'

const stepModels = 'steps'
const manualModel = 'manual'

export function RunInputsModal({
  inputs,
  workflowName,
  aiSteps,
  defaultModels = [],
  discovery,
  savedModel,
  onModelChange,
  onSettings,
  onCancel,
  onSubmit,
  busy = false,
  error,
}: {
  inputs: InputDecl[]
  workflowName: string
  aiSteps: string[]
  defaultModels?: string[]
  discovery: {
    servers: LocalModelServer[]
    status: 'searching' | 'ready' | 'error'
  }
  savedModel?: RunModel | null
  onModelChange: (model: RunModel | null) => void
  onSettings: () => void
  onCancel: () => void
  onSubmit: (values: Record<string, string>, model?: RunModel) => void
  busy?: boolean
  error?: string | null
}) {
  const formId = useId()
  const serverUrl = useLive((s) => s.serverUrl)
  const settingsRevision = useLive((s) => s.settingsRevision)
  const [values, setValues] = useState(() =>
    Object.fromEntries(inputs.map((d) => [d.name, d.default ?? ''])),
  )
  const [model, setModel] = useState<RunModel | null>(savedModel ?? null)
  const [manual, setManual] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [saved, setSaved] = useState<
    { connection: Connection; models: string[] }[]
  >([])

  useEffect(() => {
    if (aiSteps.length === 0) return
    let active = true
    void fetchSettings(serverUrl)
      .then((settings) => {
        const connections = (settings.connections ?? []).filter(
          (c) =>
            c.kind === 'model-provider' &&
            (c.type === 'openai-compatible' ||
              c.type === 'openai' ||
              c.type === 'anthropic'),
        )
        if (active)
          setSaved(
            connections.map((connection) => ({ connection, models: [] })),
          )
        for (const connection of connections) {
          if (!connection.baseUrl || connection.type === 'anthropic') continue
          void fetchConnectionModels(serverUrl, connection.id)
            .then((models) => {
              if (active)
                setSaved((current) =>
                  current.map((item) =>
                    item.connection.id === connection.id
                      ? { connection, models }
                      : item,
                  ),
                )
            })
            .catch(() => {})
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [serverUrl, aiSteps.length, settingsRevision])

  const keyFor = (value: RunModel) =>
    JSON.stringify([value.provider, value.model])
  const groups = [
    ...discovery.servers.map((server) => ({
      id: server.id,
      label: server.label,
      models: server.models,
      local: true,
    })),
    ...saved.map(({ connection, models }) => ({
      id: connection.id,
      label: connection.label || connection.id,
      models,
      local: false,
    })),
  ]
  const known =
    model &&
    groups.some(
      (group) =>
        group.id === model.provider && group.models.includes(model.model),
    )
  const knownLocal =
    model &&
    ['local-mlx', 'local-ollama', 'local-studio'].includes(model.provider) &&
    !saved.some(({ connection }) => connection.id === model.provider)
  const unavailable = Boolean(
    knownLocal && !known && discovery.status === 'ready',
  )
  const selected = manual ? manualModel : model ? keyFor(model) : stepModels
  const missing = inputs.filter((d) => d.required && !values[d.name]?.trim())
  const canRun =
    missing.length === 0 &&
    (!model || Boolean(model.model.trim() && model.provider.trim())) &&
    !unavailable
  const smallModels = (model ? [model.model] : defaultModels).filter(
    isSmallModel,
  )
  const qualityNote = smallModels[0] ? modelQualityNote(smallModels[0]) : null
  const localCount = discovery.servers.reduce(
    (count, server) => count + server.models.length,
    0,
  )

  function choose(value: RunModel | null, persist = true) {
    setModel(value)
    if (persist) onModelChange(value)
  }

  function changeSelection(value: string) {
    setManual(value === manualModel)
    if (value === manualModel) {
      if (!model)
        choose(
          { provider: saved[0]?.connection.id ?? 'openai', model: '' },
          false,
        )
    } else if (value === stepModels) {
      choose(null)
    } else {
      const [provider, id] = JSON.parse(value) as [string, string]
      choose({ provider, model: id })
    }
  }

  return (
    <WorkspaceDialog
      title="Prepare run"
      description={workflowName}
      onClose={onCancel}
      compact
    >
      <form
        id={formId}
        className="dialog-content run-inputs prepare-run"
        onSubmit={(event) => {
          event.preventDefault()
          if (!canRun || busy) return
          const selection = model
            ? { provider: model.provider.trim(), model: model.model.trim() }
            : null
          if (manual) onModelChange(selection)
          onSubmit(values, selection ?? undefined)
        }}
      >
        {inputs.length > 0 && (
          <fieldset className="prepare-inputs">
            <legend>Workflow inputs</legend>
            {inputs.map((d, index) => {
              const fieldId = `${formId}-${index}`
              const label = d.name
                .replace(/([a-z])([A-Z])/g, '$1 $2')
                .replace(/[_-]/g, ' ')
                .replace(/^./, (letter) => letter.toUpperCase())
                .replace(/\b(Pr|Url|url|pr)\b/g, (word) => word.toUpperCase())
              return (
                <div className="prepare-field" key={d.name}>
                  <div className="prepare-field-heading">
                    <label htmlFor={fieldId}>{label}</label>
                    {d.required && (
                      <span className="token-muted">Required</span>
                    )}
                  </div>
                  {d.description && (
                    <p id={`${fieldId}-hint`} className="token-muted">
                      {d.description}
                    </p>
                  )}
                  <input
                    id={fieldId}
                    type={/url$/i.test(d.name) ? 'url' : 'text'}
                    required={d.required}
                    aria-describedby={
                      d.description ? `${fieldId}-hint` : undefined
                    }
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
          </fieldset>
        )}
        {aiSteps.length > 0 && (
          <div className="prepare-model">
            <div className="prepare-model-heading">
              <label htmlFor={`${formId}-model`}>Model</label>
              <div className="prepare-discovery">
                <span
                  className="model-online"
                  data-online={localCount > 0}
                  role="status"
                >
                  {discovery.status === 'searching'
                    ? 'Detecting local servers…'
                    : discovery.status === 'error'
                      ? 'Model discovery unavailable'
                      : localCount
                        ? `${localCount} local ${localCount === 1 ? 'model' : 'models'} available`
                        : discovery.servers.length
                          ? 'Server found · load a model'
                          : 'No local servers detected'}
                </span>
                <button
                  type="button"
                  className="btn"
                  disabled={refreshing}
                  onClick={async () => {
                    setRefreshing(true)
                    try {
                      await refreshLocalModels(serverUrl)
                    } finally {
                      setRefreshing(false)
                    }
                  }}
                >
                  {refreshing ? 'Checking…' : 'Refresh'}
                </button>
              </div>
            </div>
            <select
              id={`${formId}-model`}
              className="workspace-input"
              value={selected}
              onChange={(event) => changeSelection(event.target.value)}
            >
              <option value={stepModels}>
                Use the models set on each AI step
              </option>
              {model && !manual && !known && (
                <option value={keyFor(model)}>
                  {model.model} · {model.provider}
                </option>
              )}
              {groups
                .filter((group) => group.models.length > 0)
                .map((group) => (
                  <optgroup
                    key={group.id}
                    label={
                      group.local
                        ? `${group.label} · On this machine`
                        : group.label
                    }
                  >
                    {group.models.map((id) => (
                      <option
                        key={id}
                        value={keyFor({ provider: group.id, model: id })}
                      >
                        {id}
                      </option>
                    ))}
                  </optgroup>
                ))}
              <option value={manualModel}>Enter a model ID…</option>
            </select>
            {manual && model && (
              <div className="prepare-manual-model">
                <label>
                  Connection
                  <select
                    className="workspace-input"
                    value={model.provider}
                    onChange={(e) =>
                      choose({ provider: e.target.value, model: '' }, false)
                    }
                  >
                    {[
                      ...new Set([
                        'openai',
                        'anthropic',
                        ...groups.map((s) => s.id),
                        model.provider,
                      ]),
                    ].map((id) => (
                      <option key={id} value={id}>
                        {groups.find((group) => group.id === id)?.label ?? id}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Model ID
                  <input
                    className="workspace-input"
                    value={model.model}
                    spellCheck={false}
                    onChange={(e) =>
                      choose({ ...model, model: e.target.value }, false)
                    }
                  />
                </label>
              </div>
            )}
            <p className="prepare-model-scope token-muted">
              {model
                ? `Applies to ${aiSteps.length === 1 ? aiSteps[0] : `all ${aiSteps.length} AI steps`}.`
                : defaultModels.length > 0
                  ? defaultModels.join(' · ')
                  : 'Choose one model for every AI step.'}
            </p>
            {unavailable && (
              <div className="prepare-notice" role="alert">
                The saved local model is unavailable. Start its server or pick
                another model.
              </div>
            )}
            {qualityNote && (
              <div className="prepare-notice" role="status">
                <strong>Small model · use shorter inputs</strong>
                {!model && defaultModels.length > 1 && (
                  <span>{smallModels.join(' · ')}</span>
                )}
                <span>{qualityNote}</span>
              </div>
            )}
            <div className="prepare-model-actions">
              {model && !manual && (
                <p role="status">Model choice saved for next time.</p>
              )}
              <button type="button" className="btn" onClick={onSettings}>
                Manage connections
              </button>
            </div>
          </div>
        )}
        {error && (
          <div className="dialog-message dialog-error" role="alert">
            {error}
          </div>
        )}
      </form>
      <div className="dialog-footer">
        <p className="token-muted text-xs" aria-live="polite">
          {missing.length
            ? `Fill in ${missing.length === 1 ? 'the required input' : 'the required inputs'}.`
            : ''}
        </p>
        <button
          type="submit"
          form={formId}
          className="btn btn-primary"
          disabled={!canRun || busy}
        >
          {busy ? 'Starting…' : 'Run'}
        </button>
      </div>
    </WorkspaceDialog>
  )
}

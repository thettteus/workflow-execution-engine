import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react'

import type { Connection } from '../core/audit'
import { focusOnOpen } from '../core/keyboard'
import { inputLabel, workflowLabel } from '../core/labels'
import type { InputDecl } from '../core/model'
import {
  fetchConnectionModels,
  fetchSettings,
  type LocalModelServer,
  type RunModel,
} from '../liveClient'
import { useLive } from '../liveStore'
import { useNeeds } from '../setupStatus'
import { useAskingSteps } from '../toolAccess'
import {
  groupModelFamilies,
  isSmallModel,
  modelQualityNote,
  refreshLocalModels,
} from '../modelSelection'
import { CommandDialog } from './CommandDialog'
import { StepIcon } from './StepIcon'
import { WorkflowNeeds } from './WorkflowNeeds'
import { WorkspaceDialog } from './WorkspaceDialog'
import { Icon } from './Icon'

const stepModels = 'steps'
const manualModel = 'manual'
const githubPullRequest =
  /^(https:\/\/(?:github\.com\/[^/]+\/[^/]+\/pull|api\.github\.com\/repos\/[^/]+\/[^/]+\/pulls)\/[0-9]+)(?:[/?#].*)?$/
const pullRequestParts = /([^/]+\/[^/]+)\/pulls?\/(\d+)$/
const pullRequestExample = 'https://github.com/owner/repo/pull/42'

export function RunInputsModal({
  inputs,
  workflowId,
  workflowName,
  aiSteps,
  defaultModels = [],
  discovery,
  savedModel,
  savedInputs,
  onModelChange,
  onSaveSetup,
  onSettings,
  onSourceSettings = onSettings,
  onCancel,
  onSubmit,
  onCommand,
  busy = false,
  error,
}: {
  inputs: InputDecl[]
  workflowId?: string
  workflowName: string
  aiSteps: string[]
  defaultModels?: string[]
  discovery: {
    servers: LocalModelServer[]
    status: 'searching' | 'ready' | 'error'
  }
  savedModel?: RunModel | null
  savedInputs?: Record<string, string>
  onModelChange: (model: RunModel | null) => void | Promise<void>
  onSaveSetup?: (
    values: Record<string, string>,
    model: RunModel | null,
  ) => Promise<void>
  onSettings: () => void
  onSourceSettings?: () => void
  onCancel: () => void
  onSubmit: (values: Record<string, string>, model?: RunModel) => void
  /** The terminal command for this same run. */
  onCommand?: (
    values: Record<string, string>,
    model?: RunModel,
  ) => Promise<string>
  busy?: boolean
  error?: string | null
}) {
  const formId = useId()
  const serverUrl = useLive((s) => s.serverUrl)
  const settingsRevision = useLive((s) => s.settingsRevision)
  const [values, setValues] = useState(() =>
    Object.fromEntries(
      inputs.map((d) => [d.name, savedInputs?.[d.name] ?? d.default ?? '']),
    ),
  )
  const [model, setModel] = useState<RunModel | null>(savedModel ?? null)
  const [manual, setManual] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [showCommand, setShowCommand] = useState(false)
  const [savingSetup, setSavingSetup] = useState(false)
  const [saveFeedback, setSaveFeedback] = useState<{
    text: string
    failed?: boolean
  } | null>(null)
  const saveSequence = useRef(0)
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
  const modelGroups = groups.flatMap((group) =>
    groupModelFamilies(group.models).map((family) => ({
      ...family,
      id: `${group.id}:${family.label}`,
      provider: group.id,
      label: `${group.label} · ${family.label}`,
    })),
  )
  const known =
    model &&
    groups.some(
      (group) =>
        group.id === model.provider && group.models.includes(model.model),
    )
  const knownLocal =
    model &&
    ['local-mlx', 'local-omlx', 'local-ollama', 'local-studio'].includes(model.provider) &&
    !saved.some(({ connection }) => connection.id === model.provider)
  const unavailable = Boolean(
    knownLocal && !known && discovery.status === 'ready',
  )
  const selected = manual ? manualModel : model ? keyFor(model) : stepModels
  const missing = inputs.filter((d) => d.required && !values[d.name]?.trim())
  const autofix = workflowId === 'pr-review-autofix'
  const expectsGitHubPR =
    (autofix || workflowId === 'pr-review') &&
    inputs.some((input) => input.name === 'prUrl')
  const prUrl = values.prUrl?.trim() ?? ''
  const canonicalPrUrl = githubPullRequest.exec(prUrl)?.[1] ?? ''
  const [, repository, prNumber] = pullRequestParts.exec(canonicalPrUrl) ?? []
  const invalidPR = Boolean(expectsGitHubPR && prUrl && !canonicalPrUrl)
  const validModel =
    !model || Boolean(model.model.trim() && model.provider.trim())
  const canRun =
    missing.length === 0 && !invalidPR && validModel && !unavailable
  const smallModels = (model ? [model.model] : defaultModels).filter(
    isSmallModel,
  )
  const qualityNote = smallModels[0] ? modelQualityNote(smallModels[0]) : null
  const needs = useNeeds(model, values)
  const asking = useAskingSteps()
  const failing = needs.find((need) => need.state === 'missing')
  const localCount = discovery.servers.reduce(
    (count, server) => count + server.models.length,
    0,
  )

  function choose(value: RunModel | null, persist = true) {
    setModel(value)
    if (persist)
      void save(() => onModelChange(value), 'Model choice saved for next time.')
    else setSaveFeedback(null)
  }

  async function save(
    action: () => void | Promise<void>,
    success: string,
    completeSetup = false,
  ) {
    const sequence = ++saveSequence.current
    setSaveFeedback({
      text: completeSetup ? 'Saving run setup…' : 'Saving model choice…',
    })
    if (completeSetup) setSavingSetup(true)
    try {
      await action()
      if (sequence === saveSequence.current) setSaveFeedback({ text: success })
    } catch (error) {
      if (sequence === saveSequence.current)
        setSaveFeedback({
          text: error instanceof Error ? error.message : String(error),
          failed: true,
        })
    } finally {
      if (completeSetup) setSavingSetup(false)
    }
  }

  function currentSetup() {
    return {
      selection: model && {
        provider: model.provider.trim(),
        model: model.model.trim(),
      },
      inputs: expectsGitHubPR ? { ...values, prUrl: canonicalPrUrl } : values,
    }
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

  const footerNote =
    saveFeedback && !saveFeedback.failed
      ? saveFeedback.text
      : missing.length === 1
        ? `Enter ${inputLabel(missing[0].name)} to run.`
        : missing.length
          ? `Fill in ${missing.length} required inputs.`
          : failing
            ? `${[...failing.steps, ...failing.sends].map(workflowLabel).join(' and ')} will fail without ${failing.label}.`
            : ''

  return (
    <WorkspaceDialog
      title="Prepare run"
      description={workflowName}
      onClose={onCancel}
    >
      <form
        id={formId}
        className="dialog-content prepare-run"
        onSubmit={(event) => {
          event.preventDefault()
          if (!canRun || busy || savingSetup) return
          const { selection, inputs } = currentSetup()
          if (manual && !onSaveSetup) void onModelChange(selection)
          onSubmit(inputs, selection ?? undefined)
        }}
      >
        {saveFeedback?.failed && (
          <div className="dialog-message dialog-error" role="alert">
            {saveFeedback.text}
          </div>
        )}
        {error && (
          <div className="dialog-message dialog-error" role="alert">
            {error}
          </div>
        )}
        {inputs.length > 0 && (
          <fieldset className="prepare-inputs">
            <legend className="sr-only">Workflow inputs</legend>
            {inputs.map((d, index) => {
              const fieldId = `${formId}-${index}`
              const Field = (d.default ?? '').length > 60 ? 'textarea' : 'input'
              const isPRLink = expectsGitHubPR && d.name === 'prUrl'
              const invalid = isPRLink && invalidPR
              const note = invalid
                ? 'Enter a GitHub pull request URL with its PR number.'
                : isPRLink && prNumber
                  ? `Pull request #${prNumber} in ${repository}`
                  : isPRLink
                    ? 'Paste the pull request link from GitHub or its API.'
                    : d.description
              return (
                <div className="prepare-field" key={d.name}>
                  <div className="prepare-field-heading">
                    <label htmlFor={fieldId}>{inputLabel(d.name)}</label>
                    {!d.required && <span>Optional</span>}
                  </div>
                  {/* A default that is a sentence asks for one: it needs lines. */}
                  <Field
                    id={fieldId}
                    {...(Field === 'input'
                      ? { type: /url$/i.test(d.name) ? 'url' : 'text' }
                      : { rows: 3 })}
                    required={d.required}
                    ref={index === 0 ? focusOnOpen : undefined}
                    aria-invalid={invalid || undefined}
                    aria-describedby={note ? `${fieldId}-note` : undefined}
                    value={values[d.name] ?? ''}
                    onChange={(
                      e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
                    ) => {
                      setValues((v) => ({ ...v, [d.name]: e.target.value }))
                      setSaveFeedback((now) => (now?.failed ? now : null))
                    }}
                    placeholder={isPRLink ? pullRequestExample : d.default}
                    className="workspace-input"
                  />
                  {note && (
                    <p
                      id={`${fieldId}-note`}
                      data-state={
                        invalid ? 'error' : isPRLink && prNumber ? 'ok' : undefined
                      }
                    >
                      {note}
                    </p>
                  )}
                </div>
              )
            })}
          </fieldset>
        )}
        {aiSteps.length > 0 && (
          <div className="prepare-field">
            <div className="prepare-field-heading">
              <label htmlFor={`${formId}-model`}>Model</label>
              <button type="button" className="text-button" onClick={onSettings}>
                Manage connections
              </button>
            </div>
            <select
              id={`${formId}-model`}
              className="workspace-input"
              value={selected}
              onChange={(event) => changeSelection(event.target.value)}
            >
              <option value={stepModels}>Use each step’s model</option>
              {model && !manual && !known && (
                <option value={keyFor(model)}>
                  {model.model} · {model.provider}
                </option>
              )}
              {modelGroups.map((group) => (
                <optgroup key={group.id} label={group.label}>
                  {group.models.map((id) => (
                    <option
                      key={id}
                      value={keyFor({ provider: group.provider, model: id })}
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
            <div className="prepare-model-line">
              <p>
                {model
                  ? `Applies to ${aiSteps.length === 1 ? workflowLabel(aiSteps[0]) : `all ${aiSteps.length} AI steps`}`
                  : defaultModels.length > 0
                    ? defaultModels.join(', ')
                    : 'Choose one model for every AI step.'}
              </p>
              <div>
                <span
                  className="model-online"
                  data-online={localCount > 0}
                  role="status"
                >
                  {discovery.status === 'searching'
                    ? 'Looking for local models…'
                    : discovery.status === 'error'
                      ? 'Could not look for local models'
                      : localCount
                        ? `${localCount} local ${localCount === 1 ? 'model' : 'models'} available`
                        : discovery.servers.length
                          ? 'Server found, load a model'
                          : 'No local models found'}
                </span>
                <button
                  type="button"
                  className="text-button"
                  aria-label="Refresh local models"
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
                <span>
                  {autofix && model
                    ? 'This replaces the models on every step, including the fix and verification steps. Choose each step’s model or a larger model for longer diffs.'
                    : qualityNote}
                </span>
              </div>
            )}
          </div>
        )}
        {needs.length > 0 && (
          <div className="prepare-field">
            <div className="prepare-field-heading">
              <h3>What this run uses</h3>
              <button
                type="button"
                className="text-button"
                onClick={onSourceSettings}
              >
                Open Settings
              </button>
            </div>
            <WorkflowNeeds needs={needs} />
          </div>
        )}
        {!autofix && asking.length > 0 && (
          <div className="prepare-approval">
            <StepIcon name="person" />
            <div>
              <strong>It asks you first</strong>
              <p>
                The run stops and shows you the change before{' '}
                {asking.map(workflowLabel).join(', ')}.
              </p>
            </div>
          </div>
        )}
        {autofix && (
          <div className="prepare-approval">
            <StepIcon name="person" />
            <div>
              <strong>Changes need approval</strong>
              <p>
                The run reviews the PR and proposes a fix. It asks you before it
                changes files or publishes to GitHub.
              </p>
              <details>
                <summary>What it needs to apply and publish a fix</summary>
                <ul>
                  <li>
                    To apply it, set the workspace root in Settings to a
                    disposable checkout of the target Go repository.
                  </li>
                  <li>
                    To publish it, set up a GitHub connection that can write to
                    that repository.
                  </li>
                </ul>
                <button type="button" className="btn" onClick={onSourceSettings}>
                  <Icon name="settings" />
                  Configure GitHub
                </button>
              </details>
            </div>
          </div>
        )}
      </form>
      <div className="dialog-footer prepare-footer">
        {onCommand && (
          <button
            type="button"
            className="text-button"
            disabled={!canRun || busy || savingSetup}
            onClick={() => setShowCommand(true)}
          >
            Run from the terminal
          </button>
        )}
        {onSaveSetup && (inputs.length > 0 || aiSteps.length > 0) && (
          <button
            type="button"
            className="text-button"
            disabled={busy || savingSetup || invalidPR || !validModel}
            onClick={() => {
              const { selection, inputs } = currentSetup()
              void save(
                () => onSaveSetup(inputs, selection),
                'Run setup saved to workspace.',
                true,
              )
            }}
          >
            Save setup
          </button>
        )}
        <p aria-live="polite">{footerNote}</p>
        <button
          type="submit"
          form={formId}
          className="btn btn-primary"
          disabled={!canRun || busy || savingSetup}
        >
          <Icon name="play" />
          {busy ? 'Starting…' : 'Run'}
        </button>
      </div>
      {showCommand && onCommand && (
        <CommandDialog
          description="Runs this workflow with these inputs and this model."
          load={() => {
            const { selection, inputs } = currentSetup()
            return onCommand(inputs, selection ?? undefined)
          }}
          onClose={() => setShowCommand(false)}
        />
      )}
    </WorkspaceDialog>
  )
}

import { useId, useRef, useState, type ChangeEvent } from 'react'

import { focusOnOpen } from '../core/keyboard'
import { inputLabel, workflowLabel } from '../core/labels'
import type { InputDecl } from '../core/model'
import { searchUses, type SearchModel } from '../core/searchModels'
import type { LocalModelServer, RunModel } from '../liveClient'
import { useLive } from '../liveStore'
import { useNeeds } from '../setupStatus'
import { useAskingSteps } from '../toolAccess'
import {
  isOffline,
  modelOf,
  modelQualityNote,
  refOf,
  refreshLocalModels,
  useModelGroups,
  useModelPreferences,
} from '../modelSelection'
import { CommandDialog } from './CommandDialog'
import { Part, Row, Switch } from './fields'
import { ModelName, ModelPicker } from './ModelPicker'
import { StepIcon } from './StepIcon'
import { WorkflowNeeds } from './WorkflowNeeds'
import { WorkspaceDialog } from './WorkspaceDialog'
import { Icon } from './Icon'

const githubPullRequest =
  /^(https:\/\/(?:github\.com\/[^/]+\/[^/]+\/pull|api\.github\.com\/repos\/[^/]+\/[^/]+\/pulls)\/[0-9]+)(?:[/?#].*)?$/
const pullRequestParts = /([^/]+\/[^/]+)\/pulls?\/(\d+)$/
const pullRequestExample = 'https://github.com/owner/repo/pull/42'

export function RunInputsModal({
  inputs,
  workflowId,
  workflowName,
  aiSteps,
  searches = [],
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
  /** The AI steps, each with the model that it names, if any. */
  aiSteps: { id: string; model?: string }[]
  /** The models that the searches of the workflow call. */
  searches?: SearchModel[]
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
  const [values, setValues] = useState(() =>
    Object.fromEntries(
      inputs.map((d) => [d.name, savedInputs?.[d.name] ?? d.default ?? '']),
    ),
  )
  const [chosen, setChosen] = useState<RunModel | null | undefined>(
    savedModel ?? undefined,
  )
  const [showCommand, setShowCommand] = useState(false)
  const [savingSetup, setSavingSetup] = useState(false)
  const [saveFeedback, setSaveFeedback] = useState<{
    text: string
    failed?: boolean
  } | null>(null)
  const saveSequence = useRef(0)

  const groups = useModelGroups(serverUrl, discovery.servers)
  const offline = (ref: string) =>
    isOffline(ref, groups, discovery.status === 'ready')
  const naming = aiSteps.filter((step) => step.model)
  const unnamed = aiSteps.filter((step) => !step.model)
  const mixed = naming.length > 0 && unnamed.length > 0
  const named = [...new Set(naming.map((step) => step.model!))]
  const asNamed = aiSteps.length === 1 ? 'As the step says' : 'As each step says'
  // A workflow that asks for a model starts with the last one chosen, on screen
  // like any other choice, when it can be called.
  const last = useModelPreferences((s) => s.last)
  const model =
    chosen !== undefined
      ? chosen
      : unnamed.length > 0 && last && discovery.status === 'ready' && !offline(refOf(last))
        ? { ...last, ...(mixed && { keepStepModels: true }) }
        : null
  const noModel = unnamed.length > 0 && !model
  const asked = searches.flatMap((search) => {
    const input = inputs.find((d) => d.name === search.input)
    return input ? [{ ...search, input }] : []
  })
  const fixed = searches.filter((search) => search.model)
  const plain = inputs.filter((d) => !asked.some(({ input }) => input === d))
  const missing = inputs.filter((d) => d.required && !values[d.name]?.trim())
  const autofix = workflowId === 'pr-review-autofix'
  const expectsGitHubPR =
    (autofix || workflowId === 'pr-review') &&
    inputs.some((input) => input.name === 'prUrl')
  const prUrl = values.prUrl?.trim() ?? ''
  const canonicalPrUrl = githubPullRequest.exec(prUrl)?.[1] ?? ''
  const [, repository, prNumber] = pullRequestParts.exec(canonicalPrUrl) ?? []
  const invalidPR = Boolean(expectsGitHubPR && prUrl && !canonicalPrUrl)
  // Said here, before the run, and not by a step that fails halfway.
  const stopped = [
    ...(model ? [refOf(model)] : naming.map((step) => step.model!)),
    ...asked.map(({ input }) => values[input.name]?.trim() ?? ''),
    ...fixed.map((search) => search.model!),
  ].find(offline)
  const canRun =
    missing.length === 0 && !invalidPR && !noModel && !stopped
  const qualityNote = model && modelQualityNote(model.model)
  // The models are above, each with its place. Here goes the key that one lacks.
  const needs = useNeeds(model, values).filter(
    (need) => need.kind !== 'model' || need.state === 'missing',
  )
  const asking = useAskingSteps()
  const failing = needs.find((need) => need.state === 'missing')
  function choose(value: RunModel | null) {
    setChosen(value)
    if (value)
      useModelPreferences.setState({
        last: { provider: value.provider, model: value.model },
      })
    void save(() => onModelChange(value), 'Model choice saved for next time.')
  }

  function setInput(name: string, value: string) {
    setValues((v) => ({ ...v, [name]: value }))
    setSaveFeedback((now) => (now?.failed ? now : null))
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
      selection: model,
      inputs: expectsGitHubPR ? { ...values, prUrl: canonicalPrUrl } : values,
    }
  }

  const footerNote =
    saveFeedback && !saveFeedback.failed
      ? saveFeedback.text
      : missing.length === 1
        ? `Enter ${inputLabel(missing[0].name)} to run.`
        : missing.length
          ? `Fill in ${missing.length} required inputs.`
          : noModel
            ? 'Choose a model to run.'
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
        {plain.length > 0 && (
          <fieldset className="prepare-inputs">
            <legend className="sr-only">Workflow inputs</legend>
            {plain.map((d, index) => {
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
                    ) => setInput(d.name, e.target.value)}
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
        {aiSteps.length + asked.length + fixed.length > 0 && (
          <section className="prepare-field" aria-label="Models">
            <div className="prepare-field-heading">
              <h3>Models</h3>
              <ServerStatus discovery={discovery} server={serverUrl} />
            </div>
            <div className="rows model-rows">
              {aiSteps.length > 0 && (
                <Part
                  label={aiSteps.length === 1 ? workflowLabel(aiSteps[0].id) : 'AI steps'}
                  icon="ai"
                  help={
                    aiSteps.length === 1
                      ? 'The model that this step calls.'
                      : aiSteps.map(({ id }) => workflowLabel(id)).join(', ')
                  }
                  value={
                    model || named.length === 1 ? (
                      <ModelName value={model ? refOf(model) : named[0]} groups={groups} />
                    ) : (
                      asNamed
                    )
                  }
                  needed={noModel ? 'Choose a model' : undefined}
                >
                  {(close) => (
                    <ModelPicker
                      label="AI steps"
                      value={refOf(model)}
                      groups={groups}
                      others={
                        unnamed.length > 0
                          ? []
                          : [
                              {
                                value: '',
                                label: asNamed,
                                help: naming.map(namedBy).join(', '),
                              },
                            ]
                      }
                      onChange={(ref) => {
                        const picked = modelOf(ref)
                        choose(
                          picked && {
                            ...picked,
                            ...(mixed && {
                              keepStepModels: model?.keepStepModels ?? true,
                            }),
                          },
                        )
                      }}
                      onDone={close}
                    />
                  )}
                </Part>
              )}
              {mixed && model && (
                <Row
                  label="Keep the models that steps name"
                  help={naming.map(namedBy).join(', ')}
                >
                  {(field) => (
                    <Switch
                      {...field}
                      checked={model.keepStepModels === true}
                      onChange={(on) =>
                        choose({
                          provider: model.provider,
                          model: model.model,
                          ...(on && { keepStepModels: true }),
                        })
                      }
                    />
                  )}
                </Row>
              )}
              {asked.map(({ use, input }) => (
                <Part
                  key={input.name}
                  label={searchUses[use].label}
                  icon="files"
                  help={searchUses[use].help}
                  value={
                    values[input.name] ? (
                      <ModelName value={values[input.name]} groups={groups} />
                    ) : (
                      searchUses[use].off
                    )
                  }
                >
                  {(close) => (
                    <ModelPicker
                      label={searchUses[use].label}
                      value={values[input.name] ?? ''}
                      kind={searchUses[use].list}
                      groups={groups}
                      others={
                        input.required
                          ? []
                          : [
                              {
                                value: '',
                                label: searchUses[use].off,
                                help: searchUses[use].offHelp,
                              },
                            ]
                      }
                      onChange={(ref) => setInput(input.name, ref)}
                      onDone={close}
                    />
                  )}
                </Part>
              ))}
              {fixed.map(({ use, model: ref, steps }) => (
                <div key={`${use} ${ref}`}>
                  <StepIcon name="files" />
                  <span className="row-text">
                    <strong>{searchUses[use].label}</strong>
                    <small>Named in {steps.map(workflowLabel).join(', ')}</small>
                  </span>
                  <span className="part-value">
                    <ModelName value={ref!} groups={groups} />
                  </span>
                </div>
              ))}
            </div>
            {stopped && (
              <p data-state="error" role="alert">
                {modelOf(stopped)?.model} is not listed by a model server of this
                computer now. Start its server, or choose another model.
              </p>
            )}
            {qualityNote && <p>{qualityNote}</p>}
          </section>
        )}
        {needs.length > 0 && (
          <div className="prepare-field">
            <div className="prepare-field-heading">
              <h3>What this run needs</h3>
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
            disabled={busy || savingSetup || invalidPR}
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

const namedBy = ({ id, model }: { id: string; model?: string }) =>
  `${workflowLabel(id)}: ${modelOf(model ?? '')?.model ?? model}`

/** ServerStatus says which model servers run on this computer now. */
function ServerStatus({
  discovery: { status, servers },
  server,
}: {
  discovery: { servers: LocalModelServer[]; status: string }
  server: string
}) {
  const [refreshing, setRefreshing] = useState(false)
  const names = servers.map(({ label }) => label).join(', ')
  return (
    <span className="model-status">
      <span className="model-online" data-online={servers.length > 0} role="status">
        {status === 'searching'
          ? 'Looking for model servers…'
          : status === 'error'
            ? 'Could not look for model servers'
            : names
              ? `${names} on this computer`
              : 'No model server on this computer'}
      </span>
      <button
        type="button"
        className="text-button"
        aria-label="Look for model servers again"
        disabled={refreshing}
        onClick={async () => {
          setRefreshing(true)
          try {
            await refreshLocalModels(server)
          } finally {
            setRefreshing(false)
          }
        }}
      >
        {refreshing ? 'Looking…' : 'Refresh'}
      </button>
    </span>
  )
}

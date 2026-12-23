import type { RJSFSchema } from '@rjsf/utils'
import validator from '@rjsf/validator-ajv8'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { AnswerFields } from './AnswerFields'
import { Field, ListField } from './fields'
import { WorkspaceDialog } from './WorkspaceDialog'

import {
  fetchConnectionModels,
  fetchSettings,
  fetchWorkerVersions,
  saveWorker,
} from '../liveClient'
import type { Connection } from '../core/audit'
import type { ModelConfig, Worker } from '../core/model'
import { worker as workerSchema } from '../schemas'
import { useLive } from '../liveStore'
import {
  groupModelFamilies,
  KNOWN_PROVIDER_OPTIONS,
  LISTED_PROVIDERS,
  modelQualityNote,
  type ProviderOption,
  useLocalModels,
} from '../modelSelection'
import { rememberWorker, unsavedSteps } from '../workerModels'

interface LongText {
  title: string
  value: string
  onSave: (value: string) => void
}

// isEdited is false for a draft unchanged from the version it was loaded from:
// saving it would make nothing new.
function isEdited(draft: Worker, schemaText: string, versions: Worker[] | null) {
  const loaded = versions?.find((v) => v.version === draft.version)
  return (
    !loaded ||
    JSON.stringify(draft) !== JSON.stringify(loaded) ||
    schemaText !== JSON.stringify(loaded.contract.outputSchema, null, 2)
  )
}

// WorkerEditor sets up an AI step: the model, what to do, the rules, what a
// good answer has and which fields it returns. The rest waits under More
// settings (REQ-UI-38).
//
// Saving never overwrites the file the edit started from: the server always
// writes a new version, so the version list is also the way back to an older
// one.
//
// Two live checks inform without blocking the save, which the server enforces:
// the draft against the canonical worker schema, and, since that only asks for
// some object as outputSchema, whether the schema in it compiles.
export function WorkerEditor({
  workerRef,
  dir,
  serverUrl,
  onWorkerRefChange,
  onWorkerLoaded,
  persistVersion,
  children,
}: {
  workerRef: string
  dir: string
  serverUrl: string
  onWorkerRefChange: (newRef: string) => void
  persistVersion?: (
    previous: string,
    save: () => Promise<Worker>,
  ) => Promise<void>
  /** Called whenever the loaded/edited copy changes — lets a parent (the
   *  Context Policy editor, M1.14c) read this Worker's own default policy
   *  without duplicating the fetch. */
  onWorkerLoaded?: (worker: Worker) => void
  /** What the step itself adds to More settings. */
  children?: ReactNode
}) {
  const [id = 'worker', version = '1.0.0'] = workerRef.split('@')
  const unsavedKey = `${serverUrl}|${dir}|${id}`
  const local = useLocalModels(serverUrl, Boolean(persistVersion))
  const [versions, setVersions] = useState<Worker[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [draft, setDraft] = useState<Worker | null>(null)
  const [schemaText, setSchemaText] = useState('')
  const [schemaError, setSchemaError] = useState<string | null>(null)
  const [envelopeErrors, setEnvelopeErrors] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [savedNotice, setSavedNotice] = useState<string | null>(null)
  const settingsRevision = useLive((s) => s.settingsRevision)
  const [savedOptions, setProviderOptions] = useState<ProviderOption[]>(
    KNOWN_PROVIDER_OPTIONS,
  )
  const providerOptions = [
    ...local.servers.map((server) => ({ ...server, connected: true })),
    ...savedOptions.filter(
      (option) => !local.servers.some((server) => server.id === option.id),
    ),
  ]
  const [expandedEditor, setExpandedEditor] = useState<LongText | null>(null)

  // Live, informational schema validation — debounced so typing stays smooth.
  // Two independent checks, mirroring the server (see the header comment):
  // (1) is schemaText a compilable JSON Schema — worker.schema.json's own
  // envelope check can't see into outputSchema's content; (2) does the whole
  // draft (with that parsed schema substituted in) satisfy the worker
  // envelope — required fields, types, additionalProperties:false.
  useEffect(() => {
    if (!draft) return
    const timer = setTimeout(() => {
      let parsedSchema: Record<string, unknown>
      try {
        parsedSchema = JSON.parse(schemaText) as Record<string, unknown>
      } catch {
        setSchemaError('outputSchema is not valid JSON')
        setEnvelopeErrors([])
        return
      }
      try {
        validator.ajv.compile(parsedSchema)
      } catch (e) {
        setSchemaError(
          `outputSchema does not compile as a JSON Schema: ${e instanceof Error ? e.message : String(e)}`,
        )
        setEnvelopeErrors([])
        return
      }
      setSchemaError(null)

      const candidate = {
        ...draft,
        contract: { ...draft.contract, outputSchema: parsedSchema },
      }
      const { errors } = validator.validateFormData(
        candidate,
        workerSchema as RJSFSchema,
      )
      const messages = errors.map((e) => e.stack)
      // REQ-ROUTE-01: each contract retry advances one tier, so a tier no
      // retry can reach is rejected (the server enforces the same rule).
      const tiers = draft.model.cascade?.length ?? 0
      if (tiers > 0 && tiers > draft.contract.maxRetries) {
        messages.push(
          `cascade has ${tiers} tier${tiers === 1 ? '' : 's'} but max retries is ${draft.contract.maxRetries}; raise max retries or remove a tier`,
        )
      }
      setEnvelopeErrors(messages)
    }, 300)
    return () => clearTimeout(timer)
  }, [draft, schemaText])

  useEffect(() => {
    let cancelled = false
    fetchWorkerVersions(serverUrl, id, dir)
      .then((vs) => {
        if (cancelled) return
        for (const v of vs) rememberWorker(serverUrl, dir, v)
        setLoadError(null)
        setVersions(vs)
        const current =
          vs.find((v) => `${v.id}@${v.version}` === workerRef) ??
          vs[vs.length - 1]
        const unsaved = unsavedSteps.get(unsavedKey)
        loadDraft(current ?? blankWorker(id, version))
        if (unsaved) {
          setDraft(unsaved.draft)
          setSchemaText(unsaved.schemaText)
        }
      })
      .catch(
        (e) =>
          !cancelled &&
          (() => {
            setLoadError(e instanceof Error ? e.message : String(e))
            setVersions([])
            loadDraft(blankWorker(id, version))
          })(),
      )
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, dir, serverUrl])

  useEffect(() => {
    let cancelled = false
    fetchSettings(serverUrl)
      .then((settings) => {
        if (cancelled) return
        const options = providerOptionsFromConnections(settings.connections)
        setProviderOptions(options)
        // An OpenAI-compatible server (a local model, a gateway) serves its
        // own models: ask it rather than offering another provider's names.
        for (const option of options) {
          if (!option.connected && !LISTED_PROVIDERS.has(option.id)) continue
          fetchConnectionModels(serverUrl, option.id)
            .then((models) =>
              models.length > 0
                ? {
                    models,
                    hint: `${models.length} model${models.length === 1 ? '' : 's'} listed.`,
                  }
                : {
                    models,
                    hint: 'The server lists no models; type the model id.',
                  },
            )
            .catch((e) => ({
              models: [] as string[],
              hint: modelListHint(option.label, e instanceof Error ? e.message : String(e)),
            }))
            .then((patch) => {
              if (cancelled) return
              setProviderOptions((current) =>
                current.map((o) =>
                  o.id === option.id ? { ...o, ...patch } : o,
                ),
              )
            })
        }
      })
      .catch(() => {
        if (!cancelled) setProviderOptions(KNOWN_PROVIDER_OPTIONS)
      })
    return () => {
      cancelled = true
    }
  }, [serverUrl, settingsRevision])

  // Looking at another step must not throw away what was typed here.
  useEffect(() => {
    if (!draft) return
    if (versions?.length && isEdited(draft, schemaText, versions))
      unsavedSteps.set(unsavedKey, { draft, schemaText })
    else unsavedSteps.delete(unsavedKey)
  }, [draft, schemaText, versions, unsavedKey])

  // A model changed on the canvas, or a saved AI edit, pins the step to a new
  // version: follow it, keeping any unsaved edits to the rest of the draft.
  useEffect(() => {
    if (!draft || `${draft.id}@${draft.version}` === workerRef) return
    let cancelled = false
    fetchWorkerVersions(serverUrl, id, dir)
      .then((vs) => {
        const pinned = vs.find((v) => `${v.id}@${v.version}` === workerRef)
        if (cancelled || !pinned) return
        setVersions(vs)
        if (!isEdited(draft, schemaText, versions)) {
          loadDraft(pinned)
          return
        }
        setDraft(
          (current) =>
            current && {
              ...current,
              version: pinned.version,
              model: pinned.model,
            },
        )
        onWorkerLoaded?.(pinned)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workerRef])

  function loadDraft(w: Worker) {
    setDraft(w)
    setSchemaText(JSON.stringify(w.contract.outputSchema, null, 2))
    setSchemaError(null)
    setSavedNotice(null)
    onWorkerLoaded?.(w)
  }

  function pickVersion(version: string) {
    const w = versions?.find((v) => v.version === version)
    if (!w || saving || `${w.id}@${w.version}` === workerRef) return
    if (!persistVersion) {
      onWorkerRefChange(`${w.id}@${w.version}`)
      loadDraft(w)
      return
    }
    setSaving(true)
    setSaveError(null)
    void persistVersion(workerRef, async () => w)
      .then(() => {
        loadDraft(w)
        setSavedNotice('Version saved')
      })
      .catch((e: unknown) => {
        setSaveError(e instanceof Error ? e.message : String(e))
      })
      .finally(() => setSaving(false))
  }

  // nextVersionAfter mirrors core/server.nextPatchVersion — a preview only;
  // the server computes the authoritative version at save time.
  function nextVersionAfter(vs: Worker[] | null): string {
    if (!vs || vs.length === 0) return '1.0.0'
    const parts = vs[vs.length - 1].version.split('.')
    if (parts.length !== 3) return '1.0.0'
    const [major, minor, patch] = parts.map(Number)
    if ([major, minor, patch].some(Number.isNaN)) return '1.0.0'
    return `${major}.${minor}.${patch + 1}`
  }

  function truncate(text: string, max: number): string {
    return text.length > max ? `${text.slice(0, max - 1)}…` : text
  }

  async function onSave(modelOnly?: ModelConfig) {
    if (!draft || saving) return
    const savedVersion = versions?.find(
      (v) => `${v.id}@${v.version}` === workerRef,
    )
    let candidate: Worker
    if (modelOnly && savedVersion) {
      candidate = {
        ...savedVersion,
        model: {
          ...savedVersion.model,
          ...modelOnly,
          model: modelOnly.model.trim(),
        },
      }
    } else {
      try {
        candidate = {
          ...draft,
          ...(modelOnly
            ? { model: { ...modelOnly, model: modelOnly.model.trim() } }
            : {}),
          contract: { ...draft.contract, outputSchema: JSON.parse(schemaText) },
        }
      } catch {
        setSchemaError('Output schema is not valid JSON.')
        return
      }
    }
    setSaving(true)
    setSaveError(null)
    let writtenVersion = draft.version
    const write = async () => {
      const saved = await saveWorker(serverUrl, candidate, dir)
      writtenVersion = saved.version
      setVersions((vs) => [...(vs ?? []), saved])
      rememberWorker(serverUrl, dir, saved)
      if (modelOnly && savedVersion) {
        setDraft(
          (current) =>
            current && {
              ...current,
              version: saved.version,
              model: {
                ...current.model,
                provider: saved.model.provider,
                model: saved.model.model,
              },
            },
        )
        onWorkerLoaded?.(saved)
      } else {
        loadDraft(saved)
      }
      return saved
    }
    try {
      if (persistVersion) await persistVersion(workerRef, write)
      else {
        const saved = await write()
        onWorkerRefChange(`${saved.id}@${saved.version}`)
      }
      setSavedNotice(modelOnly ? 'Model saved' : `saved as v${writtenVersion}`)
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  function updateModel(provider: string, model: string, fromList = false) {
    if (!draft) return
    const next = { ...draft.model, provider, model }
    setDraft({ ...draft, model: next })
    if (fromList) commitModel(next)
  }

  function commitModel(next: ModelConfig) {
    if (!persistVersion || !next.provider || !next.model.trim()) return
    const pinned = versions?.find(
      (v) => `${v.id}@${v.version}` === workerRef,
    )?.model
    if (
      pinned &&
      JSON.stringify({ ...next, model: next.model.trim() }) ===
        JSON.stringify({ ...pinned, model: pinned.model.trim() }) &&
      !saveError
    )
      return
    void onSave(next)
  }

  if (!draft) return <p className="text-xs text-neutral-400">loading…</p>
  const modelChosen =
    draft.model.provider.trim() !== '' && draft.model.model.trim() !== ''
  const edited = isEdited(draft, schemaText, versions)

  return (
    <div className="step-form">
      {loadError && (
        <p className="permission">
          The saved versions of <span className="font-mono">{id}</span> could
          not be read, so the form starts empty: {loadError}
        </p>
      )}
      <ModelChoice
        value={draft.model}
        options={providerOptions}
        providerLabel="Model provider"
        modelLabel="Model"
        onChange={updateModel}
        onCommit={(provider, model) =>
          commitModel({ ...draft.model, provider, model })
        }
        disabled={saving}
        showModelList={Boolean(persistVersion)}
      />
        {persistVersion && modelQualityNote(draft.model.model) && (
          <div className="prepare-notice" role="status">
            <strong>Small model</strong>
            <span>{modelQualityNote(draft.model.model)}</span>
          </div>
        )}
        {!providerOptions.some((o) => o.connected) && (
          <p className="text-[11px] text-neutral-500">
            For a custom server, open{' '}
            <span className="font-medium text-neutral-700">Settings</span>,
            choose{' '}
            <span className="font-medium text-neutral-700">
              Add custom server
            </span>
            , and save.
          </p>
        )}
        {!modelChosen && (
          <p
            className="permission"
            role="status"
          >
            Choose a provider and model for this AI step.
          </p>
        )}

        {savedNotice === 'Model saved' && (
          <p className="settings-success" role="status">
            {savedNotice}
          </p>
        )}
      <Field
        label="Instructions"
        action={
          <ExpandButton
            field="Instructions"
            onClick={() =>
              setExpandedEditor({
                title: 'Instructions',
                value: draft.objective,
                onSave: (value) => setDraft({ ...draft, objective: value }),
              })
            }
          />
        }
      >
        {(id) => (
          <textarea
            id={id}
            rows={4}
            value={draft.objective}
            placeholder="Read the issue and choose the label that fits it best."
            onChange={(e) => setDraft({ ...draft, objective: e.target.value })}
          />
        )}
      </Field>
      <TextList
        label="Rules"
        hint="One on each line."
        value={draft.constraints}
        onChange={(constraints) => setDraft({ ...draft, constraints })}
        onExpand={setExpandedEditor}
      />
      <TextList
        label="Success criteria"
        hint="What a good answer has. One on each line."
        value={draft.contract.successCriteria}
        onChange={(successCriteria) =>
          setDraft({
            ...draft,
            contract: { ...draft.contract, successCriteria },
          })
        }
        onExpand={setExpandedEditor}
      />
      <div className="field">
        <div className="field-label">Answer</div>
        <AnswerFields schemaText={schemaText} onChange={setSchemaText} />
        {schemaError && <p className="text-xs text-red-600">{schemaError}</p>}
      </div>

      <details className="inspector-disclosure">
        <summary>More settings</summary>
        <div className="step-form">
          <Field label="Description">
            {(id) => (
              <input
                id={id}
                type="text"
                value={draft.description ?? ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    description: e.target.value || undefined,
                  })
                }
                placeholder="What this AI step does"
              />
            )}
          </Field>
          <Field label="Goal of the answer">
            {(id) => (
              <input
                id={id}
                type="text"
                value={draft.contract.goal}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    contract: { ...draft.contract, goal: e.target.value },
                  })
                }
              />
            )}
          </Field>
          <TextList
            label="Rules for the answer"
            hint="One on each line."
            value={draft.contract.rules}
            onChange={(rules) =>
              setDraft({ ...draft, contract: { ...draft.contract, rules } })
            }
            onExpand={setExpandedEditor}
          />
          <Field label="Temperature">
            {(id) => (
              <input
                id={id}
                type="number"
                min={0}
                max={2}
                step={0.1}
                placeholder="Default"
                value={
                  typeof draft.model.params?.temperature === 'number'
                    ? draft.model.params.temperature
                    : ''
                }
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    model: withTemperature(draft.model, e.target.value),
                  })
                }
                onBlur={(e) =>
                  commitModel(
                    withTemperature(draft.model, e.currentTarget.value),
                  )
                }
              />
            )}
          </Field>
          <Field
            label="Max retries"
            hint="How often to ask again when the answer does not fit."
          >
            {(id) => (
              <input
                id={id}
                type="number"
                min={0}
                value={draft.contract.maxRetries}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    contract: {
                      ...draft.contract,
                      maxRetries: Number(e.target.value),
                    },
                  })
                }
              />
            )}
          </Field>
          <CascadeEditor
            tiers={draft.model.cascade ?? []}
            providerOptions={providerOptions}
            defaultProvider={draft.model.provider}
            onChange={(cascade) =>
              setDraft({
                ...draft,
                model: {
                  ...draft.model,
                  cascade: cascade.length > 0 ? cascade : undefined,
                },
              })
            }
          />
          <Field label="Answer as JSON Schema">
            {(id) => (
              <textarea
                id={id}
                className="font-mono"
                rows={6}
                value={schemaText}
                onChange={(e) => setSchemaText(e.target.value)}
              />
            )}
          </Field>
          <TextList
            label="Tools"
            hint="Named in the step's definition. One on each line."
            value={draft.tools}
            onChange={(tools) => setDraft({ ...draft, tools })}
          />
          {children}
        </div>
      </details>
        {envelopeErrors.length > 0 && (
          <div className="permission">
            <p className="font-medium">
              {envelopeErrors.length} validation issue
              {envelopeErrors.length === 1 ? '' : 's'} — you can still save;
              the server checks again.
            </p>
            <ul className="mt-0.5 list-disc space-y-0.5 pl-4">
              {envelopeErrors.map((msg, i) => (
                <li key={i}>{msg}</li>
              ))}
            </ul>
          </div>
        )}
      <div className="step-save">
        <div className="step-save-row">
          {Boolean(versions?.length) && (
            <select
              value={draft.version}
              onChange={(e) => pickVersion(e.target.value)}
              aria-label="Step version"
              disabled={saving}
            >
              {versions?.map((v) => (
                <option key={v.version} value={v.version}>
                  {v.version} — {truncate(v.objective, 40)}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className={edited ? 'btn btn-primary' : 'btn'}
            onClick={() => void onSave()}
            disabled={saving || !modelChosen || !edited}
          >
            {saving
              ? 'Saving…'
              : versions?.length === 0 && !loadError
                ? 'Save step'
                : 'Save as new version'}
          </button>
          {savedNotice && savedNotice !== 'Model saved' && (
            <span className="text-xs text-emerald-700" role="status">
              {savedNotice}
            </span>
          )}
        </div>
        {edited && (
          <p className="field-hint">
            Not saved yet. Saves as{' '}
            <span className="font-mono">
              {id}@{nextVersionAfter(versions)}
            </span>
            {versions?.length ? '; the version before it stays in the list.' : '.'}
          </p>
        )}
        {saveError && <p className="text-xs text-red-600">{saveError}</p>}
      </div>
      {expandedEditor && (
        <LongTextModal
          title={expandedEditor.title}
          value={expandedEditor.value}
          onCancel={() => setExpandedEditor(null)}
          onSave={(value) => {
            expandedEditor.onSave(value)
            setExpandedEditor(null)
          }}
        />
      )}
    </div>
  )
}

function blankWorker(id: string, version: string): Worker {
  return {
    id,
    version,
    objective: '',
    constraints: [],
    tools: [],
    contextPolicy: { mode: 'full' },
    contract: {
      goal: '',
      rules: [],
      outputSchema: { type: 'object' },
      successCriteria: [],
      maxRetries: 0,
    },
    // No model until the person picks one: a guess would run on a provider
    // they may not have.
    model: { provider: '', model: '', params: {} },
  }
}

// A refused list almost always means the key is missing or wrong.
function modelListHint(label: string, error: string) {
  return /\b40[13]\b/.test(error)
    ? `Add a working ${label} key in Settings to choose from a list, or type the model ID.`
    : `The model list could not be read. Type the model ID. (${error})`
}

function providerOptionsFromConnections(
  connections: Connection[] | undefined,
): ProviderOption[] {
  const options = KNOWN_PROVIDER_OPTIONS.map((o) =>
    LISTED_PROVIDERS.has(o.id)
      ? { ...o, hint: 'Asking the provider for its models…' }
      : o,
  )
  for (const connection of connections ?? []) {
    if (connection.kind !== 'model-provider') continue
    const next: ProviderOption = {
      id: connection.id,
      label: connection.label,
      models: [],
      connected: true,
      hint: 'Asking the server for its models…',
    }
    const existing = options.findIndex((option) => option.id === next.id)
    if (existing === -1) options.push(next)
    else
      options[existing] = {
        ...options[existing],
        ...next,
        models: options[existing].models,
      }
  }
  return options
}

// ModelChoice picks a provider and a model id: the provider from the saved
// connections and the providers wee knows, the model from that provider's
// list or typed freely, since servers name models however they like.
const OTHER_MODEL = '\u0000other'

function ModelChoice({
  value,
  options,
  providerLabel,
  modelLabel,
  onChange,
  onCommit,
  disabled,
  showModelList,
}: {
  value: ModelConfig
  options: ProviderOption[]
  providerLabel: string
  modelLabel: string
  onChange: (provider: string, model: string, fromList?: boolean) => void
  onCommit?: (provider: string, model: string) => void
  disabled?: boolean
  showModelList?: boolean
}) {
  const listId = useId()
  const current = options.find((o) => o.id === value.provider)
  const connected = options.filter((o) => o.connected)
  const others = options.filter((o) => !o.connected)
  const unknown = value.provider !== '' && !current
  // One field: a list when the provider names its models, a typed id otherwise
  // or when the person picks "Other model ID".
  const listed = Boolean(showModelList && current && current.models.length > 1)
  const [typing, setTyping] = useState(false)
  const inList = listed && Boolean(current?.models.includes(value.model))
  const showInput = !listed || typing || (value.model !== '' && !inList)
  return (
    <div className="step-form">
      <label className="field">
        <span className="field-label">
          {providerLabel}
        </span>
        <select
          value={value.provider}
          disabled={disabled}
          onChange={(e) => {
            const provider = e.target.value
            const models = options.find((o) => o.id === provider)?.models ?? []
            setTyping(false)
            onChange(
              provider,
              models.length === 1 || !showModelList ? (models[0] ?? '') : '',
              true,
            )
          }}
                  >
          {value.provider === '' && <option value="">Choose a provider</option>}
          {unknown && <option value={value.provider}>{value.provider}</option>}
          {connected.length > 0 && (
            <optgroup label="Your connections">
              {connected.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup
            label={connected.length > 0 ? 'Other providers' : 'Providers'}
          >
            {others.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      <div className="min-w-0">
        {listed && (
          <label className="field">
            <span className="field-label">
              {modelLabel}
            </span>
            <select
              value={inList ? value.model : showInput ? OTHER_MODEL : ''}
                            disabled={disabled}
              onChange={(e) => {
                const picked = e.target.value
                setTyping(picked === OTHER_MODEL)
                if (picked === OTHER_MODEL) onChange(value.provider, '')
                else onChange(value.provider, picked, true)
              }}
            >
              <option value="">Choose an available model</option>
              {groupModelFamilies(current?.models ?? []).map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.models.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </optgroup>
              ))}
              <option value={OTHER_MODEL}>Other model ID…</option>
            </select>
          </label>
        )}
        {showInput && (
          <label className={listed ? 'field mt-3' : 'field'}>
            <span className="field-label">
              {listed ? `${modelLabel} ID` : modelLabel}
            </span>
            <input
              type="text"
              list={listId}
              value={value.model}
              disabled={disabled || value.provider === ''}
              onBlur={(e) => onCommit?.(value.provider, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
              onChange={(e) => onChange(value.provider, e.target.value)}
              placeholder={
                value.provider === '' ? 'choose a provider first' : 'model id'
              }
              spellCheck={false}
              className="font-mono"
            />
            <datalist id={listId}>
              {(current?.models ?? []).map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>
        )}
        {current?.hint && (
          <p className="field-hint mt-1" role="status">
            {current.hint}
          </p>
        )}
      </div>
    </div>
  )
}

function ExpandButton({
  field,
  onClick,
}: {
  field: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className="field-action"
      onClick={onClick}
      aria-label={`Expand ${field}`}
    >
      Expand
    </button>
  )
}

function TextList({
  onExpand,
  ...list
}: {
  label: string
  hint: string
  value: string[]
  onChange: (value: string[]) => void
  onExpand?: (editor: LongText) => void
}) {
  return (
    <ListField
      {...list}
      action={
        onExpand && (
          <ExpandButton
            field={list.label}
            onClick={() =>
              onExpand({
                title: list.label,
                value: list.value.join('\n'),
                onSave: (value) => list.onChange(linesOf(value)),
              })
            }
          />
        )
      }
    />
  )
}

function linesOf(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
}

function withTemperature(model: ModelConfig, raw: string): ModelConfig {
  const params: Record<string, unknown> = { ...model.params }
  if (raw === '') delete params.temperature
  else params.temperature = Number(raw)
  return { ...model, params }
}

function LongTextModal({
  title,
  value,
  onCancel,
  onSave,
}: {
  title: string
  value: string
  onCancel: () => void
  onSave: (value: string) => void
}) {
  const [draft, setDraft] = useState(value)
  return (
    <WorkspaceDialog
      title={title}
      description="Edit as plain text or Markdown."
      onClose={onCancel}
    >
      <div className="dialog-content flex flex-col">
        <textarea
          autoFocus
          aria-label={title}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="workspace-input flex-1 resize-none font-mono text-sm"
        />
      </div>
      <div className="dialog-footer">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => onSave(draft)}
        >
          Apply
        </button>
      </div>
    </WorkspaceDialog>
  )
}

// CascadeEditor edits a Worker's cascade tiers (ADR 0018): further models,
// usually costlier, tried in order, one per contract-violation retry.
function CascadeEditor({
  tiers,
  providerOptions,
  defaultProvider,
  onChange,
}: {
  tiers: ModelConfig[]
  providerOptions: ProviderOption[]
  defaultProvider: string
  onChange: (tiers: ModelConfig[]) => void
}) {
  const setTier = (i: number, tier: ModelConfig) =>
    onChange(tiers.map((t, j) => (j === i ? tier : t)))
  return (
    <fieldset className="block">
      <legend className="field-label">Fallback models</legend>
      <p className="text-[11px] text-neutral-500">
        Tried in order when an answer does not fit, one for each retry.
      </p>
      {tiers.map((tier, i) => (
        <div
          key={i}
          className="mt-1 grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-end gap-2"
        >
          <span className="pb-1.5 font-mono text-[11px] text-neutral-500">
            {i + 1}.
          </span>
          <ModelChoice
            value={tier}
            options={providerOptions}
            providerLabel={`cascade tier ${i + 1} provider`}
            modelLabel={`cascade tier ${i + 1} model`}
            onChange={(provider, model) =>
              setTier(i, { ...tier, provider, model })
            }
          />
          <button
            type="button"
            aria-label={`remove cascade tier ${i + 1}`}
            onClick={() => onChange(tiers.filter((_, j) => j !== i))}
            className="mb-0.5 rounded px-1.5 py-1 text-xs text-neutral-500 hover:bg-neutral-100"
          >
            ×
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => {
          const provider = defaultProvider
          const model =
            providerOptions.find((o) => o.id === provider)?.models[0] ?? ''
          onChange([...tiers, { provider, model }])
        }}
        className="mt-1 rounded border border-neutral-300 px-2 py-0.5 text-xs text-neutral-700 hover:bg-neutral-50"
      >
        Add tier
      </button>
    </fieldset>
  )
}

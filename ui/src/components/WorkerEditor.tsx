import type { RJSFSchema } from '@rjsf/utils'
import validator from '@rjsf/validator-ajv8'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { AnswerFields } from './AnswerFields'
import { ChangesDialog } from './ChangesDialog'
import { CrossIcon, Field, LinesField, ListField, Part } from './fields'
import { StepIcon } from './StepIcon'
import { WorkspaceDialog } from './WorkspaceDialog'

import {
  fetchConnectionModels,
  fetchSettings,
  fetchWorkerVersions,
  saveWorker,
} from '../liveClient'
import type { Connection } from '../core/audit'
import { definitionChanges, withFile } from '../core/definitionChanges'
import { focusOnOpen } from '../core/keyboard'
import { countOf } from '../core/labels'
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
import { rememberWorker, useUnsavedSteps, useWorker } from '../workerModels'
import { Icon } from './Icon'

interface LongText {
  title: string
  value: string
  onSave: (value: string) => void
}

// isEdited is false for a draft unchanged from the version it was loaded from,
// or from the empty form of a step with no version yet: saving it would make
// nothing new.
function isEdited(draft: Worker, schemaText: string, versions: Worker[] | null) {
  const loaded =
    versions?.length === 0
      ? blankWorker(draft.id, draft.version)
      : versions?.find((v) => v.version === draft.version)
  return (
    !loaded ||
    JSON.stringify(draft) !== JSON.stringify(loaded) ||
    schemaText !== JSON.stringify(loaded.contract.outputSchema, null, 2)
  )
}

/** The draft with the answer fields as they are typed, valid JSON or not. */
function asTyped(draft: Worker, schemaText: string): Worker {
  let outputSchema: unknown = schemaText
  try {
    outputSchema = JSON.parse(schemaText)
  } catch {
    // Shown as the text it is.
  }
  return {
    ...draft,
    contract: {
      ...draft.contract,
      outputSchema: outputSchema as Worker['contract']['outputSchema'],
    },
  }
}

// WorkerEditor sets up an AI step. What it should do comes first; everything
// else is one line that says its current value and opens in place (REQ-UI-38).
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
  unsavedKey,
  onWorkerRefChange,
  onWorkerLoaded,
  persistVersion,
  onAskAI,
  reads,
  children,
}: {
  workerRef: string
  dir: string
  serverUrl: string
  /** Where what is not saved yet is kept. */
  unsavedKey: string
  onWorkerRefChange: (newRef: string) => void
  persistVersion?: (
    previous: string,
    save: () => Promise<Worker>,
  ) => Promise<void>
  /** Called whenever the loaded/edited copy changes — lets a parent (the
   *  Context Policy editor, M1.14c) read this Worker's own default policy
   *  without duplicating the fetch. */
  onWorkerLoaded?: (worker: Worker) => void
  onAskAI?: () => void
  /** What this step reads: kept in the workflow, not in this definition. */
  reads?: ReactNode
  /** What the step itself adds to Advanced. */
  children?: ReactNode
}) {
  const [id = 'worker', version = '1.0.0'] = workerRef.split('@')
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
  // The edit itself, what this version changed, or the version to go to, while
  // its changes are on screen.
  const [reviewing, setReviewing] = useState<'edit' | 'last' | Worker | null>(null)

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
          `${tiers} fallback model${tiers === 1 ? '' : 's'} need at least ${tiers} max retries, not ${draft.contract.maxRetries}`,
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
        const unsaved = useUnsavedSteps.getState()[unsavedKey]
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
    // Until another definition has loaded, the draft is still of the last one.
    if (draft?.id !== id) return
    const edited = versions && isEdited(draft, schemaText, versions)
    if (edited || useUnsavedSteps.getState()[unsavedKey])
      useUnsavedSteps.setState({
        [unsavedKey]: edited ? { draft, schemaText } : undefined,
      })
  }, [id, draft, schemaText, versions, unsavedKey])

  // A model changed on the canvas, or a saved AI edit, pins the step to a new
  // version, or writes the first one: follow it, keeping any unsaved edits to
  // the rest of the draft.
  const written = Boolean(useWorker(workerRef))
  useEffect(() => {
    if (!draft) return
    const first = written && versions?.length === 0
    if (`${draft.id}@${draft.version}` === workerRef && !first) return
    let cancelled = false
    fetchWorkerVersions(serverUrl, id, dir)
      .then((vs) => {
        const pinned = vs.find((v) => `${v.id}@${v.version}` === workerRef)
        if (cancelled || !pinned) return
        setVersions(vs)
        // Edits that a saved AI draft carried are in this version already.
        if (!useUnsavedSteps.getState()[unsavedKey]) {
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
  }, [workerRef, written])

  function loadDraft(w: Worker) {
    setDraft(w)
    setSchemaText(JSON.stringify(w.contract.outputSchema, null, 2))
    setSchemaError(null)
    setSavedNotice(null)
    onWorkerLoaded?.(w)
  }

  function pickVersion(w: Worker) {
    if (saving || `${w.id}@${w.version}` === workerRef) return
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
      setSavedNotice(modelOnly ? 'Model saved' : `Saved as version ${writtenVersion}`)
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

  if (!draft) return <p className="field-hint">Loading…</p>
  const modelChosen =
    draft.model.provider.trim() !== '' && draft.model.model.trim() !== ''
  const edited = isEdited(draft, schemaText, versions)
  const at = versions?.findIndex((v) => v.version === draft.version) ?? -1
  const savedVersion = versions?.[at]
  const previous = versions?.[at - 1]
  const { contract } = draft
  const setContract = (changes: Partial<Worker['contract']>) =>
    setDraft({ ...draft, contract: { ...contract, ...changes } })
  const cascade = draft.model.cascade ?? []
  const asText = (title: string, value: string[], onChange: (value: string[]) => void) => (
    <button
      type="button"
      className="field-action"
      onClick={() =>
        setExpandedEditor({
          title,
          value: value.join('\n'),
          onSave: (text) => onChange(linesOf(text)),
        })
      }
    >
      Edit as text
    </button>
  )

  return (
    <div className="step-form step-setup">
      <div className="step-form">
        {loadError && (
          <p className="permission">
            The saved versions of <span className="font-mono">{id}</span> could
            not be read, so the form starts empty: {loadError}
          </p>
        )}
        <Field
          label="Instructions"
          action={
            <button
              type="button"
              className="field-action"
              aria-label="Expand Instructions"
              onClick={() =>
                setExpandedEditor({
                  title: 'Instructions',
                  value: draft.objective,
                  onSave: (value) => setDraft({ ...draft, objective: value }),
                })
              }
            >
              Expand
            </button>
          }
        >
          {(id) => (
            <textarea
              id={id}
              rows={5}
              className="step-instructions"
              value={draft.objective}
              placeholder="Say what this step should do. For example: read the issue and choose the label that fits it best."
              onChange={(e) => setDraft({ ...draft, objective: e.target.value })}
            />
          )}
        </Field>
        {onAskAI && (
          <button type="button" className="btn draft-entry" onClick={onAskAI}>
            <StepIcon name="ai" />
            {versions?.length ? 'Improve with AI' : 'Write with AI'}
          </button>
        )}
      </div>

      <div className="step-form">
        <div className="rows">
          <Part
            label="Model"
            value={draft.model.model}
            needed={modelChosen ? undefined : 'Choose a model'}
          >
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
              <p className="field-hint">
                For a custom server, open <strong>Settings</strong>, choose{' '}
                <strong>Add custom server</strong>, and save.
              </p>
            )}
            <Field
              label="Temperature"
              hint="Lower gives steadier answers. Empty uses the model's own."
            >
              {(id, hintId) => (
                <input
                  id={id}
                  aria-describedby={hintId}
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
            {savedNotice === 'Model saved' && (
              <p className="settings-success" role="status">
                {savedNotice}
              </p>
            )}
          </Part>
          {reads}
          <Part label="Rules" value={countOf(draft.constraints, 'rule')}>
            <LinesField
              label="Rules"
              item="rule"
              value={draft.constraints}
              placeholder="Cite a line number for every issue."
              onChange={(constraints) => setDraft({ ...draft, constraints })}
              action={asText('Rules', draft.constraints, (constraints) =>
                setDraft({ ...draft, constraints }),
              )}
            />
          </Part>
          <Part label="Answer" value={answerNames(schemaText)}>
            <p className="field-hint">
              What this step hands to the steps after it.
            </p>
            <AnswerFields schemaText={schemaText} onChange={setSchemaText} />
          </Part>
          <Part
            label="Success criteria"
            value={countOf(contract.successCriteria, 'criterion', 'criteria')}
          >
            <p className="field-hint">What a good answer has.</p>
            <LinesField
              label="Success criteria"
              item="criterion"
              value={contract.successCriteria}
              placeholder="Every issue names a file and a line."
              onChange={(successCriteria) => setContract({ successCriteria })}
              action={asText(
                'Success criteria',
                contract.successCriteria,
                (successCriteria) => setContract({ successCriteria }),
              )}
            />
          </Part>
          <Part
            label="Retries"
            value={[
              contract.maxRetries > 0 ? `Up to ${contract.maxRetries}` : 'None',
              ...cascade.map((tier) => tier.model).filter(Boolean),
            ].join(', then ')}
          >
            <Field
              label="Max retries"
              hint="How often to ask again when the answer does not have the right fields."
            >
              {(id, hintId) => (
                <input
                  id={id}
                  aria-describedby={hintId}
                  type="number"
                  min={0}
                  value={contract.maxRetries}
                  onChange={(e) =>
                    setContract({ maxRetries: Number(e.target.value) })
                  }
                />
              )}
            </Field>
            <CascadeEditor
              tiers={cascade}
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
          </Part>
          <Part label="Advanced">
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
                  value={contract.goal}
                  onChange={(e) => setContract({ goal: e.target.value })}
                />
              )}
            </Field>
            <div className="field">
              <div className="field-label">Rules for the answer</div>
              <LinesField
                label="Rules for the answer"
                item="rule"
                value={contract.rules}
                onChange={(rules) => setContract({ rules })}
                action={asText('Rules for the answer', contract.rules, (rules) =>
                  setContract({ rules }),
                )}
              />
            </div>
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
            <ListField
              label="Tools"
              hint="Named in the step's definition. One on each line."
              value={draft.tools}
              onChange={(tools) => setDraft({ ...draft, tools })}
            />
            {children}
          </Part>
        </div>
        {schemaError && (
          <p className="text-xs text-red-600" role="alert">
            {schemaError}
          </p>
        )}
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
      </div>

      <div className="step-save" data-edited={edited}>
        <div className="step-save-row">
          {versions?.length ? (
            <select
              value={draft.version}
              onChange={(e) =>
                setReviewing(
                  versions.find((v) => v.version === e.target.value) ?? null,
                )
              }
              aria-label="Step version"
              title="Step version"
              disabled={saving}
            >
              {versions.map((v) => (
                <option key={v.version} value={v.version}>
                  {v.version === draft.version
                    ? `Version ${v.version}`
                    : `${v.version} — ${truncate(v.objective, 40)}`}
                </option>
              ))}
            </select>
          ) : (
            <span />
          )}
          {(edited ? savedVersion : previous) && (
            <button
              type="button"
              className="btn"
              onClick={() => setReviewing(edited ? 'edit' : 'last')}
            >
              <Icon name="view" />
              {edited ? 'See changes' : 'What changed'}
            </button>
          )}
          <button
            type="button"
            className={edited ? 'btn btn-primary' : 'btn'}
            onClick={() => void onSave()}
            disabled={saving || !modelChosen || !edited}
          >
            <Icon name="save" />
            {saving ? 'Saving…' : 'Save step'}
          </button>
        </div>
        {saveError ? (
          <p className="text-xs text-red-600" role="alert">
            {saveError}
          </p>
        ) : edited || !modelChosen ? (
          <p className="field-hint">
            {modelChosen
              ? `Not saved yet. Saving makes version ${nextVersionAfter(versions)}${versions?.length ? ' and keeps the ones before it.' : '.'}`
              : 'Choose a model to save this step.'}
          </p>
        ) : (
          savedNotice &&
          savedNotice !== 'Model saved' && (
            <p className="field-hint" role="status">
              {savedNotice}
            </p>
          )
        )}
      </div>
      {reviewing === 'last' && previous && savedVersion && (
        <ChangesDialog
          title={`What changed in version ${savedVersion.version}`}
          description={`Compared with version ${previous.version}, the one before it. To go back, choose it in the list of versions.`}
          files={definitionChanges({ workers: [previous] }, { workers: [savedVersion] })}
          onClose={() => setReviewing(null)}
        />
      )}
      {reviewing && reviewing !== 'last' && (
        <ChangesDialog
          title={
            reviewing === 'edit'
              ? 'Changes in this step'
              : `Go to version ${reviewing.version}`
          }
          description={
            reviewing === 'edit'
              ? `Compared with version ${draft.version}. Nothing is saved until you choose to.`
              : `What changes in this step.${edited ? ' Your edits that are not saved will be lost.' : ''}`
          }
          files={definitionChanges(
            {
              workers:
                reviewing === 'edit' && savedVersion
                  ? [savedVersion]
                  : [asTyped(draft, schemaText)],
            },
            {
              workers: [
                reviewing === 'edit' ? asTyped(draft, schemaText) : reviewing,
              ],
            },
          )}
          onEdit={
            reviewing === 'edit'
              ? (name, text) => {
                  try {
                    const { workers } = withFile(
                      { workers: [asTyped(draft, schemaText)] },
                      name,
                      text,
                    )
                    setDraft(workers[0])
                    setSchemaText(
                      JSON.stringify(workers[0].contract.outputSchema ?? {}, null, 2),
                    )
                  } catch (e) {
                    return e instanceof Error ? e.message : String(e)
                  }
                }
              : undefined
          }
          onClose={() => setReviewing(null)}
        >
          <button
            type="button"
            className="btn btn-primary"
            disabled={
              saving || (reviewing === 'edit' && (!modelChosen || !edited))
            }
            onClick={() => {
              setReviewing(null)
              if (reviewing === 'edit') void onSave()
              else pickVersion(reviewing)
            }}
          >
            <Icon name={reviewing === 'edit' ? 'save' : 'history'} />
            {reviewing === 'edit'
              ? 'Save step'
              : `Use version ${reviewing.version}`}
          </button>
        </ChangesDialog>
      )}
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

// The names of the fields an answer has, or that it is free text.
function answerNames(schemaText: string): string {
  try {
    const { properties } = JSON.parse(schemaText) as { properties?: object }
    return Object.keys(properties ?? {}).join(', ') || 'No fields yet'
  } catch {
    return 'Not valid JSON'
  }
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
  const [fileError, setFileError] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)

  async function readFile(input: HTMLInputElement) {
    const chosen = input.files?.[0]
    if (!chosen) return
    try {
      setDraft(await chosen.text())
      setFileError(null)
    } catch {
      setFileError(`Could not read ${chosen.name}.`)
    }
    input.value = '' // the same file can be chosen again
  }

  return (
    <WorkspaceDialog
      title={title}
      description="Edit as plain text or Markdown."
      onClose={onCancel}
    >
      <div className="dialog-content flex flex-col">
        <textarea
          ref={focusOnOpen}
          aria-label={title}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="workspace-input flex-1 resize-none font-mono text-sm"
        />
      </div>
      <div className="dialog-footer">
        <span>
          <button
            type="button"
            className="btn"
            onClick={() => file.current?.click()}
          >
            <Icon name="file" />
            Use a Markdown file
          </button>
          {fileError && (
            <span className="ml-3 text-xs text-red-600" role="alert">
              {fileError}
            </span>
          )}
        </span>
        <input
          ref={file}
          type="file"
          hidden
          accept=".md,.markdown,.txt,text/markdown,text/plain"
          aria-label={`Markdown file for ${title}`}
          onChange={(e) => void readFile(e.currentTarget)}
        />
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => onSave(draft)}
        >
          <Icon name="check" />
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
      <p className="field-hint">
        Each retry asks the next one, so a cheaper model can go first.
      </p>
      {tiers.map((tier, i) => (
        <div
          key={i}
          className="mt-1 grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-end gap-2"
        >
          <span className="pb-1.5 font-mono text-xs text-neutral-500">
            {i + 1}.
          </span>
          <ModelChoice
            value={tier}
            options={providerOptions}
            providerLabel={`Fallback ${i + 1} provider`}
            modelLabel={`Fallback ${i + 1} model`}
            onChange={(provider, model) =>
              setTier(i, { ...tier, provider, model })
            }
          />
          <button
            type="button"
            aria-label={`Remove fallback ${i + 1}`}
            onClick={() => onChange(tiers.filter((_, j) => j !== i))}
            className="icon-button"
          >
            <CrossIcon />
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
        className="btn mt-1"
      >
        Add fallback model
      </button>
    </fieldset>
  )
}

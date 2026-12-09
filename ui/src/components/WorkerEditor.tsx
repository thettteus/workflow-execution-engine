import type { RJSFSchema } from '@rjsf/utils'
import validator from '@rjsf/validator-ajv8'
import { useEffect, useId, useState } from 'react'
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
import { rememberWorker } from '../workerModels'

// WorkerEditor is M1.14c's Worker/Contract half — objective, constraints,
// tools, and Contract's rules/successCriteria/maxRetries/outputSchema,
// editable directly in the Inspector instead of only in hand-edited YAML.
// Saving never overwrites the file the edit started from: the server always
// mints a new version (owner-confirmed 2026-07-20), so a version-history
// picker doubles as the rollback control — picking an older entry just
// re-points this node's `worker:` ref at it, no data ever destroyed. See the
// hint rendered next to the version picker below.
//
// List-shaped fields (constraints, tools, rules, successCriteria) are edited
// as one-per-line text — a full add/remove-per-item widget isn't worth the
// code for a v1; outputSchema stays raw JSON text (a visual JSON Schema
// builder is a separate, larger deliverable) but is now live-validated two
// ways (M2.3, "schema-aware fields"): the same @rjsf/validator-ajv8 instance
// SchemaForm.tsx already uses (no new dependency) checks the whole draft
// against the canonical worker schema (envelope — required fields, types,
// additionalProperties:false), and its exposed raw `ajv` instance separately
// try-compiles the outputSchema text (content — worker.schema.json only
// requires outputSchema to be *some* object, so the envelope check alone
// would accept a syntactically-fine but non-compilable schema; the server
// mirrors this exact two-check split in handleSaveWorker). Both are
// informational, not save-blocking: the server is the enforcement gate
// (defense in depth), so a live-validation false positive from client/server
// schema drift can never make a legitimately valid Worker unsaveable.
export function WorkerEditor({
  workerRef,
  dir,
  serverUrl,
  onWorkerRefChange,
  onWorkerLoaded,
  persistVersion,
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
  const [expandedEditor, setExpandedEditor] = useState<{
    title: string
    value: string
    onSave: (value: string) => void
  } | null>(null)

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
        loadDraft(current ?? blankWorker(id, version))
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
              hint: `${e instanceof Error ? e.message : String(e)} Type the model id.`,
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

  // A model changed on the canvas pins the step to a new version: follow it,
  // keeping any unsaved edits to the rest of the draft.
  useEffect(() => {
    if (!draft || `${draft.id}@${draft.version}` === workerRef) return
    let cancelled = false
    fetchWorkerVersions(serverUrl, id, dir)
      .then((vs) => {
        const pinned = vs.find((v) => `${v.id}@${v.version}` === workerRef)
        if (cancelled || !pinned) return
        setVersions(vs)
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

  function linesOf(text: string): string[] {
    return text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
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
  const versionOptions = versions && versions.length > 0 ? versions : [draft]
  // Unchanged from the version it was loaded from: saving would make nothing new.
  const loaded = versions?.find((v) => v.version === draft.version)
  const edited =
    !loaded ||
    JSON.stringify(draft) !== JSON.stringify(loaded) ||
    schemaText !== JSON.stringify(loaded.contract.outputSchema, null, 2)

  return (
    <div className="space-y-2">
      {loadError && (
        <p className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-xs text-amber-800">
          No saved worker was loaded yet. Editing a new draft for{' '}
          <span className="font-mono">{workerRef}</span>: {loadError}
        </p>
      )}
      <fieldset className="settings-fieldset">
        <legend>Step model</legend>
        <div className="settings-fields">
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
          <label className="block min-w-0">
            <span className="block text-[11px] text-neutral-500">
              Temperature
            </span>
            <input
              type="number"
              min={0}
              max={2}
              step={0.1}
              value={
                typeof draft.model.params?.temperature === 'number'
                  ? draft.model.params.temperature
                  : ''
              }
              onChange={(e) => {
                const raw = e.target.value
                const params: Record<string, unknown> = {
                  ...draft.model.params,
                }
                if (raw === '') delete params.temperature
                else params.temperature = Number(raw)
                setDraft({ ...draft, model: { ...draft.model, params } })
              }}
              onBlur={(e) => {
                const raw = e.currentTarget.value
                const params: Record<string, unknown> = {
                  ...draft.model.params,
                }
                if (raw === '') delete params.temperature
                else params.temperature = Number(raw)
                commitModel({ ...draft.model, params })
              }}
              className="mt-0.5 w-20 rounded border border-neutral-300 px-1.5 py-1 text-xs"
            />
          </label>
        </div>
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
            className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-xs text-amber-800"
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
      </fieldset>
      <fieldset className="settings-fieldset">
        <legend>Instructions</legend>
        <label className="block">
          <span className="block text-[11px] text-neutral-500">
            Description
          </span>
          <input
            type="text"
            value={draft.description ?? ''}
            onChange={(e) =>
              setDraft({ ...draft, description: e.target.value || undefined })
            }
            placeholder="What this AI step does"
            className="mt-0.5 w-full rounded border border-neutral-300 px-1.5 py-1 text-xs"
          />
        </label>

        <div className="block">
          <FieldHeader
            label="Objective"
            onExpand={() =>
              setExpandedEditor({
                title: 'Objective',
                value: draft.objective,
                onSave: (value) => setDraft({ ...draft, objective: value }),
              })
            }
          />
          <textarea
            aria-label="Objective"
            value={draft.objective}
            onChange={(e) => setDraft({ ...draft, objective: e.target.value })}
            rows={2}
            className="mt-0.5 w-full rounded border border-neutral-300 px-1.5 py-1 text-xs"
          />
        </div>

        <div className="block">
          <FieldHeader
            label="Constraints (one per line)"
            onExpand={() =>
              setExpandedEditor({
                title: 'Constraints',
                value: draft.constraints.join('\n'),
                onSave: (value) =>
                  setDraft({ ...draft, constraints: linesOf(value) }),
              })
            }
          />
          <textarea
            aria-label="Constraints (one per line)"
            value={draft.constraints.join('\n')}
            onChange={(e) =>
              setDraft({ ...draft, constraints: linesOf(e.target.value) })
            }
            rows={3}
            className="mt-0.5 w-full rounded border border-neutral-300 px-1.5 py-1 font-mono text-xs"
          />
        </div>

        <div className="block">
          <span className="block text-[11px] text-neutral-500">
            Tools (one per line)
          </span>
          <textarea
            value={draft.tools.join('\n')}
            onChange={(e) =>
              setDraft({ ...draft, tools: linesOf(e.target.value) })
            }
            rows={2}
            className="mt-0.5 w-full rounded border border-neutral-300 px-1.5 py-1 font-mono text-xs"
          />
        </div>
      </fieldset>
      <fieldset className="settings-fieldset">
        <legend>Output and retries</legend>
        <div className="block">
          <span className="block text-[11px] text-neutral-500">
            Contract goal
          </span>
          <input
            type="text"
            value={draft.contract.goal}
            onChange={(e) =>
              setDraft({
                ...draft,
                contract: { ...draft.contract, goal: e.target.value },
              })
            }
            className="mt-0.5 w-full rounded border border-neutral-300 px-1.5 py-1 text-xs"
          />
        </div>

        <label className="block">
          <FieldHeader
            label="Rules (one per line)"
            onExpand={() =>
              setExpandedEditor({
                title: 'Rules',
                value: draft.contract.rules.join('\n'),
                onSave: (value) =>
                  setDraft({
                    ...draft,
                    contract: { ...draft.contract, rules: linesOf(value) },
                  }),
              })
            }
          />
          <textarea
            aria-label="Rules (one per line)"
            value={draft.contract.rules.join('\n')}
            onChange={(e) =>
              setDraft({
                ...draft,
                contract: { ...draft.contract, rules: linesOf(e.target.value) },
              })
            }
            rows={2}
            className="mt-0.5 w-full rounded border border-neutral-300 px-1.5 py-1 font-mono text-xs"
          />
        </label>

        <label className="block">
          <FieldHeader
            label="Success criteria (one per line)"
            onExpand={() =>
              setExpandedEditor({
                title: 'Success criteria',
                value: draft.contract.successCriteria.join('\n'),
                onSave: (value) =>
                  setDraft({
                    ...draft,
                    contract: {
                      ...draft.contract,
                      successCriteria: linesOf(value),
                    },
                  }),
              })
            }
          />
          <textarea
            aria-label="Success criteria (one per line)"
            value={draft.contract.successCriteria.join('\n')}
            onChange={(e) =>
              setDraft({
                ...draft,
                contract: {
                  ...draft.contract,
                  successCriteria: linesOf(e.target.value),
                },
              })
            }
            rows={2}
            className="mt-0.5 w-full rounded border border-neutral-300 px-1.5 py-1 font-mono text-xs"
          />
        </label>

        <label className="block">
          <span className="block text-[11px] text-neutral-500">
            Max retries
          </span>
          <input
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
            className="mt-0.5 w-20 rounded border border-neutral-300 px-1.5 py-1 text-xs"
          />
        </label>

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

        <label className="block">
          <span className="block text-[11px] text-neutral-500">
            Output schema (JSON)
          </span>
          <textarea
            value={schemaText}
            onChange={(e) => setSchemaText(e.target.value)}
            rows={6}
            className="mt-0.5 w-full rounded border border-neutral-300 px-1.5 py-1 font-mono text-[11px]"
          />
          {schemaError && (
            <p className="mt-0.5 text-xs text-red-600">{schemaError}</p>
          )}
        </label>

        {envelopeErrors.length > 0 && (
          <div className="rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs text-amber-800">
            <p className="font-medium">
              {envelopeErrors.length} validation issue
              {envelopeErrors.length === 1 ? '' : 's'} — save is still allowed;
              the server re-checks and will reject an actually invalid Worker.
            </p>
            <ul className="mt-0.5 list-disc space-y-0.5 pl-4">
              {envelopeErrors.map((msg, i) => (
                <li key={i}>{msg}</li>
              ))}
            </ul>
          </div>
        )}
      </fieldset>
      <fieldset className="settings-fieldset">
        <legend>Version history</legend>
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={draft.version}
            onChange={(e) => pickVersion(e.target.value)}
            className="min-w-0 max-w-full flex-1 rounded border border-neutral-300 px-1.5 py-0.5 font-mono text-xs"
            aria-label="Worker version"
            disabled={saving}
          >
            {versionOptions.map((v) => (
              <option key={v.version} value={v.version}>
                {v.version} — {truncate(v.objective, 40)}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn"
            onClick={() => void onSave()}
            disabled={saving || !modelChosen || !edited}
          >
            {saving ? 'Saving…' : 'Save as new version'}
          </button>
          {savedNotice && savedNotice !== 'Model saved' && (
            <span className="text-xs text-emerald-700" role="status">
              {savedNotice}
            </span>
          )}
        </div>
        <p className="text-[11px] text-neutral-400">
          {edited ? (
            <>
              Saving makes{' '}
              <span className="font-mono">
                {id}@{nextVersionAfter(versions)}
              </span>
              .{' '}
            </>
          ) : (
            'No changes to save. '
          )}
          Choose an older version above to restore it.
        </p>
        {saveError && <p className="text-xs text-red-600">{saveError}</p>}
      </fieldset>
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
  const fieldClass =
    'mt-0.5 w-full rounded border border-neutral-300 px-1.5 py-1 text-xs disabled:bg-neutral-50'
  return (
    <div className="min-w-0 space-y-2">
      <label className="block min-w-0">
        <span className="block text-[11px] text-neutral-500">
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
          className={fieldClass}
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
          <label className="block min-w-0">
            <span className="block text-[11px] text-neutral-500">
              {modelLabel}
            </span>
            <select
              value={inList ? value.model : showInput ? OTHER_MODEL : ''}
              className={fieldClass}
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
          <label className={listed ? 'mt-2 block' : 'block'}>
            <span className="block text-[11px] text-neutral-500">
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
              className={`${fieldClass} font-mono`}
            />
            <datalist id={listId}>
              {(current?.models ?? []).map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>
        )}
        {current?.hint && (
          <p className="mt-0.5 text-[11px] text-neutral-500" role="status">
            {current.hint}
          </p>
        )}
      </div>
    </div>
  )
}

function FieldHeader({
  label,
  onExpand,
}: {
  label: string
  onExpand: () => void
}) {
  return (
    <span className="flex items-center justify-between gap-2">
      <span className="text-[11px] text-neutral-500">{label}</span>
      <button
        type="button"
        className="btn px-1.5 py-0.5 text-[10px]"
        onClick={onExpand}
        aria-label="Expand"
      >
        Expand
      </button>
    </span>
  )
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
      <legend className="block text-[11px] text-neutral-500">Cascade</legend>
      <p className="text-[11px] text-neutral-500">
        Tried in order after the model above: each contract violation moves the
        next retry one tier up.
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

import { useEffect, useId, useState } from 'react'
import { useEscape } from '../../core/keyboard'
import { BackLink } from '../BackLink'
import { StepIcon } from '../StepIcon'
import {
  fetchConnectionModels,
  fetchLocalModels,
  fetchSettings,
  type EvalRequest,
  type EvalSource,
} from '../../liveClient'
import { useLive } from '../../liveStore'
import { KNOWN_PROVIDER_OPTIONS } from '../../modelSelection'
import {
  groupEvaluationModels,
  message,
  modelName,
  modelOf,
  modelShortName,
  modelVersionDate,
} from './shared'
import { Icon } from '../Icon'

interface ModelGroup {
  id: string
  title: string
  note: string
  free?: boolean
  models: string[]
  /** Why the provider could not list its models. */
  error?: string
}

const hostedKeys: Record<string, string> = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
}

/** loadModelGroups lists models wee can call: local servers, the hosted
 * providers it knows, and the model connections saved in Settings. */
async function loadModelGroups(baseUrl: string): Promise<ModelGroup[]> {
  const [local, settings] = await Promise.all([
    fetchLocalModels(baseUrl).catch(() => []),
    fetchSettings(baseUrl).catch(() => null),
  ])
  const groups: ModelGroup[] = local
    .filter((s) => s.models.length > 0)
    .map((s) => ({
      id: s.id,
      title: `${s.label}, on this computer`,
      note: `Free. Found running on this computer at ${s.baseUrl}; nothing leaves your machine.`,
      free: true,
      models: s.models.map((m) => `${s.id}:${m}`),
    }))
  // Every list below comes from the provider itself, never from wee.
  const listed = (id: string) =>
    fetchConnectionModels(baseUrl, id).then(
      (models) => ({ models: models.map((m) => `${id}:${m}`) }),
      (e: unknown) => ({
        models: [] as string[],
        error: e instanceof Error ? e.message : String(e),
      }),
    )
  for (const p of KNOWN_PROVIDER_OPTIONS) {
    if (!hostedKeys[p.id]) continue
    groups.push({
      id: p.id,
      title: p.label,
      note: `Charged per call by ${p.label}. Uses the key in ${settings?.providerKeyEnv?.[p.id] || hostedKeys[p.id]} where wee runs. The models ${p.label} lists for that key:`,
      ...(await listed(p.id)),
    })
  }
  const taken = new Set(groups.map((g) => g.id))
  // A saved connection to a server already found running is the same models twice.
  const url = (u?: string) => (u ?? '').replace(/\/+$/, '')
  const running = new Set(local.map((s) => url(s.baseUrl)))
  for (const c of settings?.connections ?? []) {
    if (
      c.kind !== 'model-provider' ||
      taken.has(c.id) ||
      running.has(url(c.baseUrl))
    )
      continue
    groups.push({
      id: c.id,
      title: c.label,
      note: `Your “${c.label}” connection in Settings${c.baseUrl ? `, at ${c.baseUrl}` : ''}. The models it lists:`,
      ...(await listed(c.id)),
    })
  }
  return groups
}

const wizardSteps = ['Step to test', 'Models to try', 'Check and start']

export function NewEvaluation({
  sources,
  busy,
  onBack,
  onStart,
  onOpenSettings,
}: {
  sources: EvalSource[]
  busy: boolean
  onBack: () => void
  onStart: (req: EvalRequest) => Promise<void>
  onOpenSettings?: () => void
}) {
  const id = useId()
  const baseUrl = useLive((s) => s.serverUrl)
  const [step, setStep] = useState(0)
  useEscape(true, () => (step > 0 ? setStep(step - 1) : onBack()))
  const [chosenWorker, setWorker] = useState('')
  const [chosenReference, setReference] = useState('')
  const [chosenAgree, setAgree] = useState<string[] | null>(null)
  const [models, setModels] = useState<string[]>([])
  const [catalog, setCatalog] = useState<ModelGroup[] | null>(null)
  const [typed, setTyped] = useState('')
  const [runs, setRuns] = useState('')
  const [cap, setCap] = useState('0.10')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void loadModelGroups(baseUrl).then(setCatalog)
  }, [baseUrl])

  // Only steps with output fields can be compared.
  const usable = sources.filter((s) => s.fields.length > 0)
  const worker = chosenWorker || usable[0]?.worker || ''
  const source = usable.find((s) => s.worker === worker)
  const references = source?.references ?? []
  const reference = references.length === 1 ? references[0] : chosenReference
  // Lists and objects (such as a list of issues) almost never match word for
  // word, so only single-value fields are offered for the comparison.
  const comparable = source?.comparable ?? source?.fields ?? []
  const shownOnly = (source?.fields ?? []).filter(
    (f) => !comparable.includes(f),
  )
  const agree =
    chosenAgree ??
    (comparable.includes('verdict') ? ['verdict'] : comparable.slice(0, 1))
  const stepName = (s?: EvalSource) =>
    s?.steps?.length ? s.steps.join(', ') : (s?.worker ?? '')

  const toggle = (m: string) =>
    setModels(
      models.includes(m) ? models.filter((x) => x !== m) : [...models, m],
    )
  const typedValid = /^[^\s:]+:\S+$/.test(typed.trim())
  const addTyped = () => {
    const v = typed.trim()
    if (!models.includes(v)) setModels([...models, v])
    setTyped('')
  }

  const blockers = [
    !source
      ? 'Pick a step.'
      : references.length > 1 && !reference
        ? 'Choose whose answers to compare against.'
        : '',
    models.length === 0 ? 'Pick at least one model.' : '',
    agree.length === 0
      ? 'Choose at least one field that must match.'
      : !(Number(cap) > 0)
        ? 'Set a spend limit above zero.'
        : busy
          ? 'Another evaluation is running. Wait for it or stop it.'
          : '',
  ]
  const missing = blockers[step]
  const calls = (source?.inputs ?? 0) * models.length
  const paid = models.some(
    (m) => !catalog?.find((g) => g.free && g.models.includes(m)),
  )

  return (
    <section aria-labelledby={`${id}-title`}>
      <BackLink onBack={onBack}>Evaluations</BackLink>
      <div>
        <h2 id={`${id}-title`} className="eval-page-title">
          New evaluation
        </h2>
        <ol className="eval-progress" aria-label="Progress">
          {wizardSteps.map((label, i) => (
            <li
              key={label}
              aria-current={i === step ? 'step' : undefined}
              data-done={i < step || undefined}
            >
              <span className="step-number">{i + 1}</span>
              <span>{label}</span>
            </li>
          ))}
        </ol>
      </div>

      <form
        className="eval-form"
        onSubmit={async (event) => {
          event.preventDefault()
          if (missing || !source) return
          if (step < 2) {
            setStep(step + 1)
            return
          }
          setSaving(true)
          setError(null)
          try {
            const ids = runs.split(/[\s,]+/).filter(Boolean)
            await onStart({
              worker: source.worker,
              reference: reference || undefined,
              candidates: models,
              agree,
              executions: ids.length > 0 ? ids : undefined,
              maxCostUsd: Number(cap),
            })
          } catch (e) {
            setError(message(e))
          } finally {
            setSaving(false)
          }
        }}
      >
        {step === 0 && (
          <fieldset className="eval-step">
            <legend>Which step of your workflow do you want to test?</legend>
            <p className="eval-help">
              An AI step is a box on your workflow&apos;s canvas that asks a
              model to do something, such as reviewing a pull request. Every
              time it runs, wee records what it received and what it answered.
              Pick one: its recorded inputs are what the other models will see.
              The list below comes from the runs recorded in this workspace.
            </p>
            <div className="choices eval-options">
              {usable.map((s) => (
                <label key={s.worker}>
                  <StepIcon name="ai" />
                  <span>
                    <strong>{stepName(s)}</strong>
                    {s.objective && <span>{s.objective}</span>}
                    <small>
                      {s.inputs} recorded {s.inputs === 1 ? 'input' : 'inputs'}{' '}
                      · answered by {s.references.map(modelName).join(', ')} ·
                      step definition {s.worker}
                    </small>
                  </span>
                  <input
                    type="radio"
                    name={`${id}-worker`}
                    checked={s.worker === worker}
                    onChange={() => {
                      setWorker(s.worker)
                      setReference('')
                      setAgree(null)
                    }}
                  />
                </label>
              ))}
            </div>
            {references.length > 1 && (
              <>
                <label className="eval-field">
                  <span>Compare against the answers of</span>
                  <select
                    className="workspace-input"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                  >
                    <option value="">Choose a model</option>
                    {references.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="eval-help">
                  More than one model answered these runs. Pick the one you use
                  today, so every case is compared with the same model.
                </p>
              </>
            )}
          </fieldset>
        )}

        {step === 1 && (
          <fieldset className="eval-step">
            <legend>Which models should try the same inputs?</legend>
            <p className="eval-help">
              Each model you pick gets the {source?.inputs} recorded{' '}
              {source?.inputs === 1 ? 'input' : 'inputs'} of{' '}
              <strong>{stepName(source)}</strong>, one call per input. Pick
              cheaper or local models to see whether they could replace{' '}
              <strong>{modelName(reference)}</strong>.
            </p>
            {catalog === null && (
              <p className="eval-help">Looking for models…</p>
            )}
            {catalog !== null && !catalog.some((g) => g.free) && (
              <p className="eval-note">
                No model is running on this computer. To try one for free, start
                Ollama, LM Studio, or an MLX server, then come back to this
                step.
              </p>
            )}
            {catalog?.map((g) => (
              <div
                key={g.id}
                className="eval-group"
                role="group"
                aria-label={g.title}
              >
                <p>
                  <strong>{g.title}</strong>{' '}
                  <span className="eval-help">{g.note}</span>
                </p>
                {g.models.length === 0 ? (
                  <p className="eval-help">
                    {g.error
                      ? `Could not list its models: ${g.error.replace(/\.?$/, '.')}`
                      : 'It lists no models.'}{' '}
                    Type one below.
                  </p>
                ) : (
                  <div className="eval-model-families">
                    {groupEvaluationModels(
                      g.models.filter((m) => modelOf(m) !== modelOf(reference)),
                    ).map(([family, entries]) => (
                      <section className="eval-model-family" key={family}>
                        <div className="eval-model-family-heading">
                          <strong>{family}</strong>
                          <span>{entries.length} models</span>
                        </div>
                        <div className="choices">
                          {entries.map((m) => {
                            const date = modelVersionDate(m)
                            return (
                              <label key={m} title={m}>
                                <span>
                                  <strong>{modelShortName(m)}</strong>
                                  {date && <small>{date}</small>}
                                </span>
                                <input
                                  type="checkbox"
                                  checked={models.includes(m)}
                                  onChange={() => toggle(m)}
                                />
                              </label>
                            )
                          })}
                        </div>
                      </section>
                    ))}
                  </div>
                )}
              </div>
            ))}
            <details>
              <summary>A model not listed here</summary>
              <div className="eval-add">
                <label className="eval-field">
                  <span>Provider and model, as provider:model</span>
                  <input
                    className="workspace-input"
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        if (typedValid) addTyped()
                      }
                    }}
                    placeholder="openai:gpt-4o-mini"
                  />
                </label>
                <button
                  type="button"
                  className="btn"
                  disabled={!typedValid}
                  onClick={addTyped}
                >
                  <Icon name="plus" />
                  Add
                </button>
              </div>
              {models
                .filter((m) => !catalog?.some((g) => g.models.includes(m)))
                .map((m) => (
                  <label key={m} className="eval-checks">
                    <input type="checkbox" checked onChange={() => toggle(m)} />
                    {m}
                  </label>
                ))}
            </details>
            {onOpenSettings && (
              <p className="eval-help">
                Want another provider?{' '}
                <button
                  type="button"
                  className="eval-link"
                  onClick={onOpenSettings}
                >
                  Add a connection in Settings
                </button>
              </p>
            )}
          </fieldset>
        )}

        {step === 2 && source && (
          <fieldset className="eval-step">
            <legend>Check and start</legend>
            <p className="eval-summary">
              wee will send the {source.inputs} recorded{' '}
              {source.inputs === 1 ? 'input' : 'inputs'} of{' '}
              <strong>{stepName(source)}</strong> to{' '}
              <strong>{models.map(modelName).join(', ')}</strong> ({calls}{' '}
              {calls === 1 ? 'call' : 'calls'}) and compare each answer with
              what <strong>{modelName(reference)}</strong> said. Your workflow
              and its runs do not change.
            </p>
            <div className="eval-field">
              <span>An answer counts as the same when these fields match</span>
              <div className="choices">
                {comparable.map((f) => (
                  <label key={f}>
                    <span>{f}</span>
                    <input
                      type="checkbox"
                      checked={agree.includes(f)}
                      onChange={(e) =>
                        setAgree(
                          e.target.checked
                            ? [...agree, f]
                            : agree.filter((x) => x !== f),
                        )
                      }
                    />
                  </label>
                ))}
              </div>
              <small className="eval-help">
                Pick the field that carries the decision, such as a verdict.
                {shownOnly.length > 0 &&
                  ` ${shownOnly.join(', ')} ${shownOnly.length === 1 ? 'is a list or text' : 'are lists or text'} that rarely match${shownOnly.length === 1 ? 'es' : ''} word for word: shown in every case for you to read, not compared.`}
              </small>
            </div>
            <label className="eval-field eval-narrow">
              <span>Spend limit (US$)</span>
              <input
                className="workspace-input"
                type="number"
                min="0.01"
                step="0.01"
                value={cap}
                onChange={(e) => setCap(e.target.value)}
              />
            </label>
            <p className="eval-help">
              {paid
                ? 'wee stops starting new calls once this much is spent, and keeps what it got.'
                : 'Every model you picked is free, so nothing will be spent.'}
            </p>
            <details>
              <summary>Use only some recorded runs</summary>
              <label className="eval-field">
                <span>
                  Run ids, one per line. Leave empty to use every run.
                </span>
                <textarea
                  className="workspace-input"
                  rows={2}
                  value={runs}
                  onChange={(e) => setRuns(e.target.value)}
                />
              </label>
            </details>
          </fieldset>
        )}

        {error && (
          <p className="evaluation-error" role="alert">
            {error}
          </p>
        )}
        <div className="eval-submit">
          {step > 0 && (
            <button
              type="button"
              className="btn"
              onClick={() => setStep(step - 1)}
            >
              Back
            </button>
          )}
          <button
            type="submit"
            className="btn btn-primary"
            disabled={missing !== '' || saving}
            aria-describedby={missing ? `${id}-missing` : undefined}
          >
            {step === 2 && <Icon name="play" />}
            {step < 2 ? 'Next' : saving ? 'Starting…' : 'Start evaluation'}
          </button>
          {missing && (
            <span id={`${id}-missing`} className="eval-help">
              {missing}
            </span>
          )}
        </div>
      </form>
    </section>
  )
}

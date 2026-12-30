import { useState } from 'react'

import { workflowLabel } from '../core/labels'
import { normalizeSecretValue } from '../core/secrets'
import type { StepIconName } from '../core/steps'
import { setSecret } from '../liveClient'
import { useLive } from '../liveStore'
import type { NeedStatus } from '../setupStatus'
import { Icon } from './Icon'
import { StepIcon } from './StepIcon'

/** WorkflowNeeds lists what a workflow uses from outside it: models, keys,
 *  sites, commands and the folder, each with its state (REQ-UI-62). A missing
 *  key is added right here. */
export function WorkflowNeeds({ needs }: { needs: NeedStatus[] }) {
  return (
    <div className="rows needs" role="list" aria-label="What this workflow uses">
      {needs.map((need) => (
        <NeedRow key={`${need.kind} ${need.name}`} need={need} />
      ))}
    </div>
  )
}

const icons: Record<NeedStatus['kind'], StepIconName> = {
  model: 'ai',
  key: 'key',
  connection: 'tool',
  site: 'http',
  command: 'terminal',
  folder: 'files',
}

function NeedRow({ need }: { need: NeedStatus }) {
  const [adding, setAdding] = useState(false)
  const { label, state, env } = need
  return (
    <div role="listitem">
      <StepIcon name={icons[need.kind]} />
      <span className="row-text">
        <strong>{label}</strong>
        <small>{detailOf(need)}</small>
      </span>
      {state && (
        <span
          className="settings-credential-badge"
          data-set={state === 'ready'}
          data-open={state === 'open' || undefined}
        >
          {stateText(need)}
        </span>
      )}
      {env && state && state !== 'ready' && !adding && (
        <button type="button" className="btn" onClick={() => setAdding(true)}>
          <Icon name="plus" />
          Add key
        </button>
      )}
      {env && state !== 'ready' && adding && <KeyField name={env} autoFocus />}
    </div>
  )
}

const names = (steps: string[]) => steps.map(workflowLabel).join(', ')

function detailOf(need: NeedStatus): string {
  const { kind, steps, optional, models, fallbacks, sends, env, label } = need
  const parts: (string | false)[] =
    kind === 'model'
      ? [
          models.join(', '),
          fallbacks.length > 0 && `${fallbacks.join(', ')} if that fails`,
          names(steps),
        ]
      : kind === 'key'
        ? [
            env !== label && env!,
            steps.length > 0 && `needed by ${names(steps)}`,
            optional.length > 0 && `optional for ${names(optional)}`,
          ]
        : kind === 'site'
          ? [
              steps.length > 0 && `${names(steps)} reads from it`,
              sends.length > 0 && `${names(sends)} sends to it`,
            ]
          : [kind === 'folder' && 'Works in this folder', names(steps)]
  return parts.filter(Boolean).join(' · ')
}

function stateText({ kind, state, env }: NeedStatus) {
  const ready = state === 'ready'
  if (kind === 'site' || kind === 'command') return ready ? 'Allowed' : 'Not allowed'
  if (kind === 'connection') return ready ? 'Connected' : 'Not in Settings'
  if (!env) return 'No key needed'
  return ready ? 'Key set' : state === 'open' ? 'No key' : 'Key missing'
}

/** KeyField sets the key of a provider where it is missing. */
export function KeyField({ name, autoFocus = false }: { name: string; autoFocus?: boolean }) {
  const server = useLive((s) => s.serverUrl)
  const [value, setValue] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    const key = normalizeSecretValue(name, value)
    if (!key || saving) return
    setSaving(true)
    setError('')
    try {
      await setSecret(server, name, key)
      useLive.getState().settingsSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="need-key">
      <input
        type="password"
        autoFocus={autoFocus}
        autoComplete="new-password"
        aria-label={`Value of ${name}`}
        placeholder={name}
        className="workspace-input"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          // It may sit in the form that starts the run.
          e.preventDefault()
          void save()
        }}
      />
      <button
        type="button"
        className="btn"
        disabled={saving || !value.trim()}
        onClick={() => void save()}
      >
        <Icon name="save" />
        {saving ? 'Saving…' : 'Save key'}
      </button>
      <small role={error ? 'alert' : undefined} data-failed={Boolean(error)}>
        {error || 'Kept until the WEE server restarts. To keep it longer, set it where WEE starts.'}
      </small>
    </div>
  )
}

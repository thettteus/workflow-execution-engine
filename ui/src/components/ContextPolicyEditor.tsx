import { inputLabel, workflowLabel } from '../core/labels'
import type { ContextPolicy } from '../core/model'
import { Icon } from './Icon'

// ContextPolicyEditor sets what an AI step reads. "summary" is left out of the
// list: the engine refuses it today (concepts/context-policy.md).
//
// A step's own policy replaces the one in its AI step definition, so the list
// shows the definition's until the person picks another, and Reset goes back.
export function ContextPolicyEditor({
  policy,
  workerDefault,
  before,
  inputs,
  onChange,
}: {
  policy: ContextPolicy | undefined
  workerDefault: ContextPolicy | undefined
  /** The steps connected before this one: all it can read. */
  before: string[]
  /** The inputs a run of this workflow is given. */
  inputs: string[]
  onChange: (policy: ContextPolicy | undefined) => void
}) {
  const used = policy ?? workerDefault
  const chosen = used?.params?.artifacts ?? []
  // A step chosen before it was disconnected stays, so it can be taken out.
  const offered = [...new Set([...before, ...chosen])]
  const asked = used?.params?.inputs ?? []
  const offeredInputs = [...new Set([...inputs, ...asked])]
  const set = (mode: string, artifacts: string[], asked: string[]) => {
    const params = {
      ...(mode === 'artifacts' && { artifacts }),
      ...(asked.length > 0 && { inputs: asked }),
    }
    onChange(Object.keys(params).length > 0 ? { mode, params } : { mode })
  }
  const shown = used && modes.find((mode) => labels[mode] === labels[used.mode])

  return (
    <>
      <div className="field">
        <select
          value={shown ?? ''}
          onChange={({ target: { value: mode } }) => set(mode, chosen, asked)}
          aria-label="What this step can read"
        >
          {!shown && <option value="">{used?.mode ?? 'Not set'}</option>}
          {modes.map((mode) => (
            <option key={mode} value={mode}>
              {labels[mode]}
            </option>
          ))}
        </select>
        <p className="field-hint">
          A step reads only the results of the steps connected before it. Connect
          one on the canvas to add it here.
        </p>
      </div>
      {used?.mode === 'artifacts' &&
        offered.map((id) => (
          <label key={id} className="field-check" title={id}>
            <input
              type="checkbox"
              checked={chosen.includes(id)}
              onChange={() => set('artifacts', toggled(chosen, id), asked)}
            />
            {workflowLabel(id)}
          </label>
        ))}
      {offeredInputs.length > 0 && (
        <fieldset className="field">
          <legend className="field-label">Inputs of the run it reads</legend>
          {offeredInputs.map((name) => (
            <label key={name} className="field-check" title={name}>
              <input
                type="checkbox"
                checked={asked.includes(name)}
                onChange={() =>
                  set(used?.mode ?? 'parent-only', chosen, toggled(asked, name))
                }
              />
              {inputLabel(name)}
            </label>
          ))}
        </fieldset>
      )}
      {policy && (
        <button
          type="button"
          className="btn"
          onClick={() => onChange(undefined)}
          title="Go back to the default of this AI step"
        >
          <Icon name="undo" />
          Reset
        </button>
      )}
    </>
  )
}

const toggled = (list: string[], item: string) =>
  list.includes(item) ? list.filter((other) => other !== item) : [...list, item]

const modes = ['parent-only', 'diff-only', 'artifacts', 'none']

const labels: Record<string, string> = {
  'parent-only': 'Every step connected before it',
  // The engine gives a step only what is connected to it, so both read the same.
  full: 'Every step connected before it',
  'diff-only': 'Only code changes (diffs)',
  artifacts: 'Only the ones I choose',
  none: 'Nothing',
}

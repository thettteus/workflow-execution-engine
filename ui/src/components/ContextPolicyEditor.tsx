import { workflowLabel } from '../core/labels'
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
  onChange,
}: {
  policy: ContextPolicy | undefined
  workerDefault: ContextPolicy | undefined
  /** The steps connected before this one: all it can read. */
  before: string[]
  onChange: (policy: ContextPolicy | undefined) => void
}) {
  const used = policy ?? workerDefault
  const chosen = used?.params?.artifacts ?? []
  // A step chosen before it was disconnected stays, so it can be taken out.
  const offered = [...new Set([...before, ...chosen])]
  const shown = used && modes.find((mode) => labels[mode] === labels[used.mode])

  return (
    <>
      <div className="field">
        <select
          value={shown ?? ''}
          onChange={({ target: { value: mode } }) =>
            onChange(
              mode === 'artifacts' ? { mode, params: { artifacts: chosen } } : { mode },
            )
          }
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
              onChange={() =>
                onChange({
                  mode: 'artifacts',
                  params: {
                    artifacts: chosen.includes(id)
                      ? chosen.filter((other) => other !== id)
                      : [...chosen, id],
                  },
                })
              }
            />
            {workflowLabel(id)}
          </label>
        ))}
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

const modes = ['parent-only', 'diff-only', 'artifacts', 'none']

const labels: Record<string, string> = {
  'parent-only': 'Every step connected before it',
  // The engine gives a step only what is connected to it, so both read the same.
  full: 'Every step connected before it',
  'diff-only': 'Only code changes (diffs)',
  artifacts: 'Only the ones I choose',
  none: 'Nothing',
}

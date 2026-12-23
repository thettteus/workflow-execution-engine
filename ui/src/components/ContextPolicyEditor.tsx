import type { ContextPolicy } from '../core/model'

// ContextPolicyEditor is M1.14c's Context Policy half: mode + (for "artifacts"
// mode) which upstream nodes to admit, edited directly on the node — no
// server round-trip, since a node's contextPolicy already lives in
// useWorkspace's canvas state (unlike a Worker's body, which is a separate
// versioned file). "summary" is omitted from the picker: Resolve refuses it
// today (concepts/context-policy.md) — no point offering an option
// guaranteed to fail every run.
//
// A node's own contextPolicy is an *override* — core/engine/worker_executor.go
// falls back to the Worker's own contextPolicy when a node doesn't set one
// (`node.ContextPolicy != nil` gates the override). Silently defaulting the
// mode select to "parent-only" when there's no override would misrepresent
// what's actually in effect if the Worker's own default is something else —
// so "no override" is its own explicit state here, showing the Worker's
// default as read-only info until the user opts into overriding it.
export function ContextPolicyEditor({
  policy,
  workerDefault,
  availableNodeIds,
  onChange,
}: {
  policy: ContextPolicy | undefined
  workerDefault: ContextPolicy | undefined
  availableNodeIds: string[]
  onChange: (policy: ContextPolicy | undefined) => void
}) {
  if (!policy) {
    return (
      <div className="space-y-1">
        <p className="text-xs text-neutral-500">
          {modeLabel(workerDefault?.mode)}
        </p>
        <button type="button" className="btn" onClick={() => onChange(workerDefault ?? { mode: 'parent-only' })}>
          Change
        </button>
      </div>
    )
  }

  const selectedArtifacts = policy.params?.artifacts ?? []

  function setMode(next: string) {
    onChange(next === 'artifacts' ? { mode: next, params: { artifacts: selectedArtifacts } } : { mode: next })
  }

  function toggleArtifact(nodeId: string) {
    const next = selectedArtifacts.includes(nodeId)
      ? selectedArtifacts.filter((n) => n !== nodeId)
      : [...selectedArtifacts, nodeId]
    onChange({ mode: 'artifacts', params: { artifacts: next } })
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5">
        <select
          value={policy.mode}
          onChange={(e) => setMode(e.target.value)}
          className="flex-1 rounded border border-neutral-300 px-1.5 py-1 text-xs"
          aria-label="What this step can read"
        >
          {MODES.filter((m) => m !== 'full' || policy.mode === m).map((m) => (
            <option key={m} value={m}>
              {modeLabel(m)}
            </option>
          ))}
        </select>
        <button type="button" className="btn" onClick={() => onChange(undefined)} title="Go back to the default of this AI step">
          Reset
        </button>
      </div>
      {policy.mode === 'artifacts' && (
        <div className="space-y-0.5 rounded border border-neutral-200 p-1.5">
          {availableNodeIds.length === 0 && <p className="text-[11px] text-neutral-400">No other steps yet.</p>}
          {availableNodeIds.map((nodeId) => (
            <label key={nodeId} className="flex items-center gap-1.5 text-xs text-neutral-700">
              <input type="checkbox" checked={selectedArtifacts.includes(nodeId)} onChange={() => toggleArtifact(nodeId)} />
              <span className="font-mono">{nodeId}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  )
}

const MODES = ['parent-only', 'full', 'diff-only', 'artifacts', 'none'] as const

const labels: Record<string, string> = {
  'parent-only': 'The steps connected before it',
  // The engine gives a step only what is connected to it, so both read the same.
  full: 'The steps connected before it',
  'diff-only': 'Only code changes (diffs)',
  artifacts: 'Only the connected steps I choose',
  none: 'Nothing',
}
const modeLabel = (mode?: string) => (mode && (labels[mode] ?? mode)) || 'Not set'

import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { isEditableTarget } from '../../core/keyboard'
import type { EvalAnnotation } from '../../liveClient'
import { message, verdicts, type VerdictLabel } from './shared'
import { Icon } from '../Icon'

const labels = ['A', 'B', 'C'] as const

const icons: Record<VerdictLabel, string> = {
  A: 'M3 8.5 6.5 12 13 4.5',
  B: 'M2.5 3h11v8H8l-3 2.5V11H2.5z',
  C: 'M8 2.5v6M5 5.5h6M5 12.5h6',
}

export function VerdictIcon({ label }: { label?: VerdictLabel }) {
  if (!label) return null
  return (
    <svg className="verdict-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d={icons[label]} />
    </svg>
  )
}

/** The person's own verdict on a case: one choice and one sentence, from the
 *  keyboard or the mouse. It never changes the workflow or a model's answer. */
export function YourVerdict({
  annotation,
  saidBy,
  progress,
  hasNext,
  onSave,
}: {
  annotation?: EvalAnnotation
  /** The models behind each verdict. */
  saidBy: Record<VerdictLabel, string[]>
  progress: string
  /** Another case still waits for a verdict. */
  hasNext: boolean
  onSave: (expected: VerdictLabel, reason: string) => Promise<void>
}) {
  const [selected, setSelected] = useState(annotation?.expected)
  const [reason, setReason] = useState(annotation?.reason ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const panel = useRef<HTMLElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const written = reason.trim()
  const isSaved = annotation?.expected === selected && annotation?.reason.trim() === written
  const ready = Boolean(selected && written) && !isSaved && !saving

  const choose = (label: VerdictLabel) => {
    if (saving) return
    setSelected(label)
    setError(null)
    // The sentence is what is left to do.
    requestAnimationFrame(() => field.current?.focus())
  }
  const save = async () => {
    if (!ready || !selected) return
    setSaving(true)
    setError(null)
    try {
      await onSave(selected, written)
    } catch (e) {
      setError(message(e))
    } finally {
      setSaving(false)
    }
  }

  // The letters work anywhere in the open case, not only on this panel.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target)) return
    const label = labels.find((each) => each === e.key.toUpperCase())
    if (!label) return
    e.preventDefault()
    choose(label)
  })
  useEffect(() => {
    const open = panel.current?.closest('details')
    const listen = (e: KeyboardEvent) => onKey(e)
    open?.addEventListener('keydown', listen)
    return () => open?.removeEventListener('keydown', listen)
  }, [])

  return (
    <section ref={panel} className="your-verdict" aria-label="Your verdict">
      <header>
        <h4>Which verdict is right?</h4>
        <span>{progress}</span>
      </header>
      <div role="group" aria-label="Right verdict" data-arrows="x">
        {labels.map((label) => (
          <button
            key={label}
            type="button"
            data-verdict={label}
            aria-pressed={selected === label}
            aria-keyshortcuts={label}
            disabled={saving}
            onClick={() => choose(label)}
          >
            <VerdictIcon label={label} />
            <strong>{verdicts[label].name}</strong>
            <small>{saidBy[label].join(', ') || 'No model said this'}</small>
            <kbd aria-hidden="true">{label}</kbd>
          </button>
        ))}
      </div>
      {selected && (
        <div className="your-verdict-reason">
          <textarea
            ref={field}
            className="workspace-input"
            rows={2}
            value={reason}
            disabled={saving}
            onChange={(e) => {
              setReason(e.target.value)
              setError(null)
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return
              e.preventDefault()
              void save()
            }}
            placeholder="Why? One sentence is enough."
            aria-label="Why this verdict is right"
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={!ready}
            title="⌘ or Ctrl + Enter"
            onClick={() => void save()}
          >
            <Icon name={isSaved ? 'check' : 'save'} />
            {saving
              ? 'Saving…'
              : isSaved
                ? 'Saved'
                : annotation
                  ? 'Save changes'
                  : hasNext
                    ? 'Save and open next'
                    : 'Save verdict'}
          </button>
        </div>
      )}
      <p role="status">
        {isSaved
          ? 'Verdict saved.'
          : annotation
            ? 'Unsaved changes.'
            : 'The models are measured against your answer. The workflow does not change.'}
        {annotation && annotation.source !== 'human' && ` Source: ${annotation.source}.`}
      </p>
      {error && (
        <p className="evaluation-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}

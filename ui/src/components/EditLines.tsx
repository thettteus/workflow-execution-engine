import { useId, useMemo, useState } from 'react'

import { lineDiff } from '../core/lineDiff'
import { Icon } from './Icon'

/** The new lines of a change as a field, beside the lines they replace. What is
 *  different is marked on both sides while the person types. */
export function EditLines({
  name,
  before,
  start,
  onChange,
  onDone,
  onCancel,
}: {
  name: string
  before: string[]
  start: string
  /** Takes each change, or says why it cannot. */
  onChange: (text: string) => string | undefined
  onDone: () => void
  onCancel: () => void
}) {
  const id = useId()
  const [text, setText] = useState(start)
  const [error, setError] = useState<string>()
  const { changes } = useMemo(
    () => lineDiff(before, text.split('\n')),
    [before, text],
  )
  const side = (without: 'insert' | 'delete') =>
    changes
      .filter((c) => c.type !== without)
      .map((c, i) => (
        <span key={i} data-change={c.type}>
          {c.content}
          {'\n'}
        </span>
      ))

  return (
    <div className="diff-edit">
      <section aria-label="Before">
        <h5>Before</h5>
        <pre>{side('insert')}</pre>
      </section>
      <section>
        <h5>
          <label htmlFor={id}>After</label>
        </h5>
        <div>
          <pre aria-hidden="true">{side('delete')}</pre>
          <textarea
            id={id}
            aria-label={`New lines of ${name}`}
            aria-invalid={error !== undefined}
            autoFocus
            spellCheck={false}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setError(onChange(e.target.value))
            }}
            onKeyDown={(e) => {
              const save = e.key === 'Enter' && (e.metaKey || e.ctrlKey)
              if (!save && e.key !== 'Escape') return
              // Esc leaves the field, not the dialog, and keeps what was typed.
              e.preventDefault()
              e.stopPropagation()
              if (error === undefined) onDone()
            }}
          />
        </div>
      </section>
      <footer>
        <p role={error ? 'alert' : undefined}>
          {error ?? 'Kept as you type.'}
        </p>
        <button type="button" className="btn" onClick={onCancel}>
          <Icon name="undo" />
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={error !== undefined}
          onClick={onDone}
        >
          <Icon name="check" />
          Done
        </button>
      </footer>
    </div>
  )
}

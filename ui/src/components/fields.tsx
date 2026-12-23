import { useId, useState, type ReactNode } from 'react'

import { readReference, type ValueChoice } from '../core/steps'

/** Keeps what is being typed while it still means the stored value, so a field
 *  that reads text into a list never eats a space or a new line. */
function useTyped<T>(value: T, read: (text: string) => T, write: (value: T) => string) {
  const [typed, setTyped] = useState(() => write(value))
  const same = JSON.stringify(read(typed)) === JSON.stringify(value)
  return [same ? typed : write(value), setTyped] as const
}

export function Field({
  label,
  hint,
  action,
  children,
}: {
  label: string
  hint?: ReactNode
  action?: ReactNode
  children: (id: string, hintId: string | undefined) => ReactNode
}) {
  const id = useId()
  return (
    <div className="field">
      <div className="field-label">
        <label htmlFor={id}>{label}</label>
        {action}
      </div>
      {children(id, hint ? `${id}-hint` : undefined)}
      {hint && (
        <p id={`${id}-hint`} className="field-hint">
          {hint}
        </p>
      )}
    </div>
  )
}

/** TypedField edits a value of any shape as text. */
export function TypedField<T>({
  value,
  read,
  write,
  onChange,
  rows,
  placeholder,
  ...field
}: {
  label: string
  hint?: ReactNode
  action?: ReactNode
  value: T
  read: (text: string) => T
  write: (value: T) => string
  onChange: (value: T) => void
  rows?: number
  placeholder?: string
}) {
  const [text, setText] = useTyped(value, read, write)
  return (
    <Field {...field}>
      {(id, hintId) => {
        const props = {
          id,
          'aria-describedby': hintId,
          value: text,
          placeholder,
          onChange: (e: { target: { value: string } }) => {
            setText(e.target.value)
            onChange(read(e.target.value))
          },
        }
        return rows ? <textarea rows={rows} {...props} /> : <input type="text" {...props} />
      }}
    </Field>
  )
}

const readLines = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

/** ListField edits a list with one item on each line. */
export function ListField(props: {
  label: string
  hint?: ReactNode
  action?: ReactNode
  value: string[]
  onChange: (value: string[]) => void
  rows?: number
  placeholder?: string
}) {
  return (
    <TypedField rows={3} {...props} read={readLines} write={(lines) => lines.join('\n')} />
  )
}

/** ValueField takes typed text, or one value from the run: an input of the
 *  workflow or the result of a step connected before this one. */
export function ValueField({
  label,
  value,
  choices,
  onChange,
  rows,
  hint,
  placeholder,
}: {
  label: string
  value: string
  choices: ValueChoice[]
  onChange: (value: string) => void
  rows?: number
  hint?: ReactNode
  placeholder?: string
}) {
  const used = readReference(value)
  return (
    <Field
      label={label}
      hint={used ? undefined : hint}
      action={<ValueSelect label={`Use a value for ${label}`} choices={choices} onPick={onChange} />}
    >
      {(id, hintId) =>
        used ? (
          <div className="field-value" title={value}>
            <output id={id}>{used}</output>
            <button type="button" aria-label={`Remove the value of ${label}`} onClick={() => onChange('')}>
              <CrossIcon />
            </button>
          </div>
        ) : rows ? (
          <textarea
            id={id}
            aria-describedby={hintId}
            rows={rows}
            value={value}
            placeholder={placeholder}
            onChange={(e) => onChange(e.target.value)}
          />
        ) : (
          <input
            id={id}
            aria-describedby={hintId}
            type="text"
            value={value}
            placeholder={placeholder}
            onChange={(e) => onChange(e.target.value)}
          />
        )
      }
    </Field>
  )
}

export function ValueSelect({
  label,
  choices,
  onPick,
}: {
  label: string
  choices: ValueChoice[]
  onPick: (value: string) => void
}) {
  if (choices.length === 0) return null
  const sources = [...new Set(choices.map((c) => c.from))]
  return (
    <select
      className="value-select"
      aria-label={label}
      value=""
      onChange={(e) => e.target.value && onPick(e.target.value)}
    >
      <option value="">Use a value</option>
      {sources.map((from) => (
        <optgroup key={from} label={from}>
          {choices
            .filter((c) => c.from === from)
            .map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  )
}

export function CrossIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="m4.5 4.5 7 7m0-7-7 7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

import { useId, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'

import { readReference, type StepIconName, type ValueChoice } from '../core/steps'
import { Breakable } from './Breakable'
import { StepIcon } from './StepIcon'
import { Icon } from './Icon'

/** Keeps what is being typed while it still means the stored value, so a field
 *  that reads text into a list never eats a space or a new line. */
function useTyped<T, D>(value: T, read: (typed: D) => T, write: (value: T) => D) {
  const [typed, setTyped] = useState(() => write(value))
  const same = JSON.stringify(read(typed)) === JSON.stringify(value)
  return [same ? typed : write(value), setTyped] as const
}

export function Field({
  label,
  hideLabel,
  hint,
  action,
  children,
}: {
  label: string
  /** For a field alone in a Part that already has its name. */
  hideLabel?: boolean
  hint?: ReactNode
  action?: ReactNode
  children: (id: string, hintId: string | undefined) => ReactNode
}) {
  const id = useId()
  return (
    <div className="field">
      <div className={hideLabel ? 'sr-only' : 'field-label'}>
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
  hideLabel?: boolean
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

const tidy = (lines: string[]) => lines.map((line) => line.trim()).filter(Boolean)
const asTyped = (lines: string[]) => lines

/** LinesField edits a list one box for each item, so a long item that wraps
 *  never reads as two. Enter starts the next one. */
export function LinesField({
  label,
  item,
  value,
  onChange,
  placeholder,
  action,
}: {
  label: string
  /** One of them, as in "Add rule". */
  item: string
  value: string[]
  onChange: (value: string[]) => void
  placeholder?: string
  action?: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const [lines, setTyped] = useTyped(value, tidy, asTyped)

  function set(at: number, remove: number, items: string[], focus?: number) {
    const next = lines.toSpliced(at, remove, ...items)
    flushSync(() => {
      setTyped(next)
      onChange(tidy(next))
    })
    if (focus !== undefined) box.current?.querySelectorAll('textarea')[focus]?.focus()
  }

  return (
    <div ref={box} className="lines-field" role="group" aria-label={label}>
      {lines.map((line, at) => (
        <div key={at} className="line-item">
          <textarea
            // The height where a field cannot size itself to its text.
            rows={Math.ceil(line.length / 36) || 1}
            aria-label={`${label} ${at + 1}`}
            value={line}
            placeholder={placeholder}
            onChange={(e) => {
              // Enter, or a pasted list, makes one item of each line.
              const items = e.target.value.split('\n')
              set(at, 1, items, items.length > 1 ? at + items.length - 1 : undefined)
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Backspace' || line !== '') return
              e.preventDefault()
              set(at, 1, [], Math.max(0, at - 1))
            }}
          />
          <button
            type="button"
            className="icon-button"
            aria-label={`Remove ${item} ${at + 1} of ${label}`}
            onClick={() => set(at, 1, [])}
          >
            <CrossIcon />
          </button>
        </div>
      ))}
      <div className="field-actions">
        <button
          type="button"
          className="btn"
          onClick={() => set(lines.length, 0, [''], lines.length)}
        >
          <Icon name="plus" />
          Add {item}
        </button>
        {action}
      </div>
    </div>
  )
}

/** Part is one group of a step's settings: its name and what it is set to, with
 *  the fields one press away (REQ-UI-38). */
export function Part({
  label,
  icon,
  help,
  value,
  needed,
  children,
}: {
  label: string
  icon?: StepIconName
  help?: ReactNode
  value?: ReactNode
  /** Says what is missing, in place of the value, and starts open. */
  needed?: string
  /** A function gets what closes the part and goes back to its line. */
  children: ReactNode | ((close: () => void) => ReactNode)
}) {
  // Filling in what was missing must not close it under the person's hands.
  const [open, setOpen] = useState(Boolean(needed))
  const id = useId()
  return (
    <details
      className="part"
      open={open}
      onToggle={(e) => {
        const part = e.currentTarget
        // What a press opened comes into view; what started open stays put.
        if (part.open && !open) part.scrollIntoView?.({ block: 'nearest' })
        setOpen(part.open)
      }}
    >
      <summary id={id}>
        {icon && <StepIcon name={icon} />}
        {help ? (
          <span className="row-text">
            <strong>{label}</strong>
            <small>{help}</small>
          </span>
        ) : (
          <strong>{label}</strong>
        )}
        <span className="part-value" data-needed={Boolean(needed)}>
          {needed ?? value}
        </span>
      </summary>
      <div className="step-form">
        {typeof children === 'function'
          ? children(() => {
              setOpen(false)
              document.getElementById(id)?.focus()
            })
          : children}
      </div>
    </details>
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
  const { icon, given } = choices.find((choice) => choice.value === value) ?? {}
  return (
    <Field
      label={label}
      hint={used ? given === '' && 'Asked before each run.' : hint}
      action={
        <ValueSelect
          label={`Insert data for ${label}`}
          shown={used ? 'Change' : undefined}
          choices={choices}
          onPick={onChange}
        />
      }
    >
      {(id, hintId) =>
        used ? (
          <div className="field-value" title={value}>
            {icon && <StepIcon name={icon} />}
            <span>
              <output id={id}>
                <Breakable text={given || used} />
              </output>
              {given && <small>From {used}</small>}
            </span>
            <button
              type="button"
              title="Type it instead"
              aria-label={`Remove the value of ${label}`}
              onClick={() => onChange('')}
            >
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
  shown = 'Insert data',
  choices,
  onPick,
}: {
  label: string
  shown?: string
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
      <option value="">{shown}</option>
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

/** Row is one setting: what it is on the left, its control on the right. */
export function Row({
  label,
  help,
  wide,
  children,
}: {
  label: string
  help?: ReactNode
  wide?: boolean
  children: (field: { id: string; 'aria-describedby'?: string }) => ReactNode
}) {
  const id = useId()
  return (
    <div data-wide={wide}>
      <span className="row-text">
        <label htmlFor={id}>{label}</label>
        {help && <small id={`${id}-help`}>{help}</small>}
      </span>
      {children({ id, 'aria-describedby': help ? `${id}-help` : undefined })}
    </div>
  )
}

export function Switch({
  checked,
  onChange,
  ...field
}: {
  id: string
  'aria-describedby'?: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <input
      {...field}
      type="checkbox"
      role="switch"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
  )
}

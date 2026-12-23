import { useState } from 'react'

import { CrossIcon } from './fields'

type Schema = Record<string, unknown>

const kinds = {
  text: 'Text',
  number: 'Number',
  yesno: 'Yes or no',
  choice: 'One of',
  list: 'List of text',
} as const
type Kind = keyof typeof kinds

function kindOf(field: Schema): Kind | null {
  if (Array.isArray(field.enum)) return field.enum.every((v) => typeof v === 'string') ? 'choice' : null
  if (field.type === 'string') return 'text'
  if (field.type === 'number' || field.type === 'integer') return 'number'
  if (field.type === 'boolean') return 'yesno'
  if (field.type === 'array' && (field.items as Schema | undefined)?.type === 'string') return 'list'
  return null
}

function fieldOf(kind: Kind, before: Schema): Schema {
  const kept = typeof before.description === 'string' ? { description: before.description } : {}
  if (kind === 'list') return { type: 'array', items: { type: 'string' }, ...kept }
  if (kind === 'choice') return { type: 'string', enum: [], ...kept }
  return { type: { text: 'string', number: 'number', yesno: 'boolean' }[kind], ...kept }
}

function readFields(text: string): { schema: Schema; fields: [string, Schema][] } | null {
  try {
    const schema = JSON.parse(text) as Schema
    if (schema?.type !== 'object') return null
    const fields = Object.entries((schema.properties ?? {}) as Record<string, Schema>)
    return fields.every(([, f]) => f && typeof f === 'object') ? { schema, fields } : null
  } catch {
    return null
  }
}

/** AnswerFields edits what an AI step returns as a list of named fields. The
 *  schema stays the stored form; what this list cannot show is kept as it is. */
export function AnswerFields({
  schemaText,
  onChange,
}: {
  schemaText: string
  onChange: (schemaText: string) => void
}) {
  const parsed = readFields(schemaText)
  if (!parsed)
    return (
      <p className="field-hint">
        This answer is described as JSON only. Edit it under More settings.
      </p>
    )
  const { schema, fields } = parsed

  const required = Array.isArray(schema.required) ? (schema.required as string[]) : []

  function save(next: [string, Schema][], needed = required) {
    const names = next.map(([name]) => name)
    onChange(
      JSON.stringify(
        {
          ...schema,
          properties: Object.fromEntries(next),
          required: needed.filter((name) => names.includes(name)),
        },
        null,
        2,
      ),
    )
  }

  const replace = (at: number, [name, field]: [string, Schema]) =>
    save(
      fields.map((f, i) => (i === at ? [name, field] : f)),
      required.map((n) => (n === fields[at][0] ? name : n)),
    )

  return (
    <div className="answer-fields" role="group" aria-label="Answer fields">
      {fields.map(([name, field], at) => {
        const kind = kindOf(field)
        return (
          <div key={at} className="answer-field">
            <NameInput
              key={name}
              name={name}
              taken={fields.map(([n]) => n)}
              onRename={(next) => replace(at, [next, field])}
            />
            <select
              aria-label={`Kind of ${name}`}
              value={kind ?? 'other'}
              onChange={(e) => replace(at, [name, fieldOf(e.target.value as Kind, field)])}
            >
              {Object.entries(kinds).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
              {!kind && (
                <option value="other" disabled>
                  Other (JSON)
                </option>
              )}
            </select>
            <button
              type="button"
              className="icon-button"
              aria-label={`Remove ${name}`}
              onClick={() => save(fields.filter((_, i) => i !== at))}
            >
              <CrossIcon />
            </button>
            {kind === 'choice' && (
              <OptionsInput
                name={name}
                options={field.enum as string[]}
                onChange={(options) => replace(at, [name, { ...field, enum: options }])}
              />
            )}
          </div>
        )
      })}
      <button
        type="button"
        className="btn"
        onClick={() => {
          let name = 'answer'
          for (let i = 2; fields.some(([n]) => n === name); i++) name = `answer${i}`
          save([...fields, [name, { type: 'string' }]], [...required, name])
        }}
      >
        Add field
      </button>
    </div>
  )
}

// A name is saved when the person leaves the field, so typing over another
// field's name never merges the two.
function NameInput({
  name,
  taken,
  onRename,
}: {
  name: string
  taken: string[]
  onRename: (name: string) => void
}) {
  const [typed, setTyped] = useState(name)
  return (
    <input
      type="text"
      aria-label={`Name of ${name}`}
      value={typed}
      onChange={(e) => setTyped(e.target.value)}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      onBlur={() => {
        const next = typed.trim()
        if (next === name) return
        if (!next || taken.includes(next)) setTyped(name)
        else onRename(next)
      }}
    />
  )
}

const readOptions = (text: string) =>
  text
    .split(',')
    .map((option) => option.trim())
    .filter(Boolean)

function OptionsInput({
  name,
  options,
  onChange,
}: {
  name: string
  options: string[]
  onChange: (options: string[]) => void
}) {
  const [typed, setTyped] = useState(options.join(', '))
  const shown =
    JSON.stringify(readOptions(typed)) === JSON.stringify(options) ? typed : options.join(', ')
  return (
    <input
      type="text"
      className="answer-options"
      aria-label={`Options of ${name}`}
      placeholder="bug, feature, docs"
      value={shown}
      onChange={(e) => {
        setTyped(e.target.value)
        onChange(readOptions(e.target.value))
      }}
    />
  )
}

import { useId, useState } from 'react'

import { everyModel, modelOf, refOf, shortName, type ModelGroup } from '../modelSelection'
import { Icon } from './Icon'
import { KeyField } from './WorkflowNeeds'

/** A choice that is not a model, such as "Words only". */
export interface OtherChoice {
  value: string
  label: string
  help: string
}

interface Section {
  id: string
  title: string
  note?: string
  env?: string
  refs: string[]
}

/** ModelPicker chooses one model of the ones that can be called now, as
 *  provider:model (REQ-UI-72). The name of a model only puts it in a group: every
 *  one can be chosen, and one that no list has can be typed. */
export function ModelPicker({
  label,
  value,
  groups,
  kind = 'models',
  others = [],
  onChange,
  onDone,
}: {
  label: string
  value: string
  groups: ModelGroup[]
  /** What it is for. A search calls only the models of this computer. */
  kind?: 'models' | 'embeddings' | 'rerankers'
  others?: OtherChoice[]
  onChange: (value: string) => void
  /** Called after a press, and not while the arrow keys move the choice. */
  onDone?: () => void
}) {
  const name = useId()
  const [query, setQuery] = useState('')
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const found = (ref: string) => words.every((word) => ref.toLowerCase().includes(word))

  const usable = groups.filter((g) => g.local || kind === 'models')
  const sections: Section[] = usable
    .flatMap((g) => {
      const refs = (models: string[]) =>
        [...models]
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
          .map((model) => `${g.id}:${model}`)
      const likely = g[kind]
      const title = g.local ? `${g.label}, on this computer` : g.label
      return [
        { id: g.id, title, env: g.env, refs: refs(likely) },
        {
          id: `${g.id} others`,
          title: `Other models of ${g.label}`,
          note: 'Their names say another use. You can try them.',
          refs: refs(everyModel(g).filter((model) => !likely.includes(model))),
        },
      ]
    })
    .map((s) => ({ ...s, refs: s.refs.filter(found) }))
    .filter((s) => s.refs.length > 0 || (s.env && words.length === 0))
  // What the names say is for something else comes after all the rest.
  sections.sort((a, b) => Number(Boolean(a.note)) - Number(Boolean(b.note)))

  const known = new Set(usable.flatMap((g) => everyModel(g).map((model) => `${g.id}:${model}`)))
  const typed = modelOf(query)
  // A server of this computer that is stopped now has no list, and may have it later.
  const canType =
    typed &&
    (typed.provider.startsWith('local-') || usable.some((g) => g.id === typed.provider))
  const unlisted = [
    ...new Set([
      ...(value && !others.some((o) => o.value === value) ? [value] : []),
      ...(canType ? [refOf(typed)] : []),
    ]),
  ].filter((ref) => !known.has(ref))
  const empty = sections.length + unlisted.length === 0

  const option = (ref: string, title: string, help?: string) => (
    <label
      key={ref}
      className="model-option"
      title={ref || undefined}
      onClick={(e) => e.detail > 0 && onDone?.()}
    >
      <input
        type="radio"
        name={name}
        checked={value === ref}
        onChange={() => onChange(ref)}
      />
      <span>
        <strong>{title}</strong>
        {help && <small>{help}</small>}
      </span>
    </label>
  )
  const model = (ref: string, help = '') => {
    const id = ref.slice(ref.indexOf(':') + 1)
    const at = id.lastIndexOf('/')
    return option(ref, id.slice(at + 1), [id.slice(0, Math.max(at, 0)), help].filter(Boolean).join(' · '))
  }

  return (
    <div className="model-picker">
      <label className="model-search">
        <Icon name="search" />
        <input
          type="search"
          aria-label={`Find a model for ${label}`}
          placeholder="Find a model, or type provider:model"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            // It may sit in the form that starts the run.
            e.preventDefault()
            const first = sections[0]?.refs[0] ?? (canType && refOf(typed))
            if (query.trim() && first) {
              onChange(first)
              onDone?.()
            }
          }}
        />
      </label>
      <div className="model-list" role="radiogroup" aria-label={label}>
        {words.length === 0 && others.map((o) => option(o.value, o.label, o.help))}
        {unlisted.map((ref) => model(ref, 'Not in a list now'))}
        {sections.map(({ id, title, note, env, refs }) => (
          <section key={id} aria-label={title}>
            <h4>
              {title}
              {note && <small>{note}</small>}
            </h4>
            {refs.map((ref) => model(ref))}
            {env && refs.length === 0 && <KeyField name={env} />}
          </section>
        ))}
        {empty && (
          <p className="field-hint">
            {typed
              ? `No provider here has the name “${typed.provider}”. ${usable.length > 0 ? `You have ${usable.map((g) => g.id).join(', ')}.` : ''}`
              : words.length > 0
              ? `No model has “${query.trim()}” in its name. To use one that no list has, type its provider and its ID, as in ${usable[0]?.id ?? 'local-omlx'}:model-id.`
              : kind === 'models'
                ? 'No model can be called now. Start a model server on this computer, such as oMLX, Ollama or LM Studio.'
                : 'A search calls only models of this computer, because every document goes to them. Start a model server, such as oMLX.'}
          </p>
        )}
      </div>
    </div>
  )
}

/** ModelName is a chosen model on the line that opens its picker. */
export function ModelName({ value, groups }: { value: string; groups: ModelGroup[] }) {
  const m = modelOf(value)
  if (!m) return value
  return (
    <span className="model-name" title={value}>
      <strong>{shortName(m.model)}</strong>
      <small>{groups.find((g) => g.id === m.provider)?.label ?? m.provider}</small>
    </span>
  )
}

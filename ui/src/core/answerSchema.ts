// What an AI step returns, read from the JSON Schema it is stored as.

export type Schema = Record<string, unknown>

export const kinds = {
  text: 'Text',
  number: 'Number',
  yesno: 'Yes or no',
  choice: 'One of',
  list: 'List of text',
} as const
export type Kind = keyof typeof kinds

/** The kind of a field, null for one the simple list has no name for. */
export function kindOf(field: Schema): Kind | null {
  if (Array.isArray(field.enum)) return field.enum.every((v) => typeof v === 'string') ? 'choice' : null
  if (field.type === 'string') return 'text'
  if (field.type === 'number' || field.type === 'integer') return 'number'
  if (field.type === 'boolean') return 'yesno'
  if (field.type === 'array' && (field.items as Schema | undefined)?.type === 'string') return 'list'
  return null
}

const partsOf = (field: unknown) =>
  Object.entries(((field as Schema | undefined)?.properties ?? {}) as Record<string, Schema>)

/** What a field holds, in words. */
function holds(field: Schema): string {
  const kind = kindOf(field)
  if (kind === 'choice') return (field.enum as string[]).join(', ')
  if (kind === 'number' && field.minimum !== undefined && field.maximum !== undefined)
    return `Number from ${field.minimum} to ${field.maximum}`
  if (kind) return kinds[kind]
  const inside = partsOf(field.type === 'array' ? field.items : field)
    .map(([name]) => name)
    .join(', ')
  if (field.type === 'array') return inside ? `List of ${inside}` : 'List'
  return inside || 'Custom'
}

/** Each field of an answer, for reading. */
export const answerFields = (schema: Schema) =>
  partsOf(schema).map(([name, field]) => ({
    name,
    holds: holds(field),
    about: typeof field.description === 'string' ? field.description : undefined,
  }))

import { expect, it } from 'vitest'

import { answerFields } from './answerSchema'

it('says what each field of an answer holds, in words', () => {
  const fields = answerFields({
    type: 'object',
    properties: {
      label: { enum: ['bug', 'docs'] },
      score: { type: 'integer', minimum: 0, maximum: 100 },
      safe: { type: 'boolean' },
      open: { type: 'array', items: { type: 'string' } },
      issues: { type: 'array', items: { type: 'object', properties: { line: {}, message: {} } } },
      by: { type: 'object', properties: { name: {} } },
      why: { type: 'string', description: 'One sentence.' },
      any: {},
    },
  })
  expect(fields.map(({ name, holds }) => `${name}: ${holds}`)).toEqual([
    'label: bug, docs',
    'score: Number from 0 to 100',
    'safe: Yes or no',
    'open: List of text',
    'issues: List of line, message',
    'by: name',
    'why: Text',
    'any: Custom',
  ])
  expect(fields[6].about).toBe('One sentence.')
  expect(answerFields({ type: 'object' })).toEqual([])
})

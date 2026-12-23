import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'

import { AnswerFields } from './AnswerFields'

let schema = ''
function Harness({ start }: { start: object }) {
  const [text, setText] = useState(JSON.stringify(start))
  return (
    <AnswerFields
      schemaText={text}
      onChange={(next) => {
        schema = next
        setText(next)
      }}
    />
  )
}

describe('AnswerFields (REQ-UI-38)', () => {
  it('edits the schema as named fields and keeps what it cannot show', () => {
    const items = { type: 'array', items: { type: 'object', properties: { file: { type: 'string' } } } }
    render(
      <Harness
        start={{
          type: 'object',
          additionalProperties: false,
          required: ['label'],
          properties: { label: { type: 'string', description: 'why' }, issues: items },
        }}
      />,
    )
    expect(screen.getByLabelText('Kind of issues')).toHaveValue('other')

    fireEvent.change(screen.getByLabelText('Kind of label'), { target: { value: 'choice' } })
    fireEvent.change(screen.getByLabelText('Options of label'), { target: { value: 'bug, docs,' } })
    expect(screen.getByLabelText('Options of label')).toHaveValue('bug, docs,')

    const name = screen.getByLabelText('Name of label')
    fireEvent.change(name, { target: { value: 'issues' } })
    fireEvent.blur(name)
    expect(name).toHaveValue('label')
    fireEvent.change(name, { target: { value: 'kind' } })
    fireEvent.blur(name)

    fireEvent.click(screen.getByRole('button', { name: 'Add field' }))
    fireEvent.change(screen.getByLabelText('Kind of answer'), { target: { value: 'yesno' } })
    expect(JSON.parse(schema)).toEqual({
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'answer'],
      properties: {
        kind: { type: 'string', enum: ['bug', 'docs'], description: 'why' },
        issues: items,
        answer: { type: 'boolean' },
      },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Remove kind' }))
    expect(JSON.parse(schema).required).toEqual(['answer'])
  })
})

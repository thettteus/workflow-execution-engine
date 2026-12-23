import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { EvalReport } from '../../liveClient'
import { CaseMap } from './CaseMap'

const row = (executionId: string, model: string, agree: boolean, values?: string[]) => ({
  executionId,
  provider: 'openai',
  model,
  status: 'passed',
  agree,
  values,
  referenceValues: values && ['approve'],
})

it('puts the cases models disagree on first and opens the one chosen', () => {
  const open = vi.fn()
  render(
    <CaseMap
      report={
        {
          rows: [
            row('same', 'mini', true, ['approve']),
            row('same', 'nano', true, ['approve']),
            row('split', 'mini', true, ['approve']),
            row('split', 'nano', false, ['comment']),
          ],
        } as unknown as EvalReport
      }
      onOpenCase={open}
    />,
  )
  expect(screen.getByText(/^1 of 2 cases got a different answer\. /)).toBeInTheDocument()
  const nano = screen.getByRole('list', { name: 'Cases answered by nano' })
  const first = nano.querySelector('button')!
  expect(first).toHaveAccessibleName('split. Different: comment instead of approve')
  fireEvent.click(first)
  expect(open).toHaveBeenCalledWith('split')
})

it('says only whether the answer matched when an older report has no values', () => {
  render(
    <CaseMap
      report={{ rows: [row('old', 'mini', false)] } as unknown as EvalReport}
      onOpenCase={() => {}}
    />,
  )
  expect(screen.getByRole('button', { name: 'old. Different answer' })).toBeInTheDocument()
})

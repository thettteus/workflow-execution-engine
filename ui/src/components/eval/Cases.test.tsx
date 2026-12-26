import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { EvalRow } from '../../liveClient'
import { Cases } from './Cases'

const issue = (line: number, message: string) => ({ severity: 'major', line, message })

function row(id: string, value: string, extra: Partial<EvalRow> = {}): EvalRow {
  return {
    executionId: id,
    node: 'review',
    reference: 'openai:big',
    referenceHash: 'big',
    provider: 'openai',
    model: 'small',
    status: 'passed',
    outputHash: 'small',
    referenceValues: ['request-changes'],
    values: [value],
    agree: false,
    costUsd: 0,
    tokens: 0,
    latencyMs: 1000,
    ...extra,
  }
}

const outputs = {
  big: { verdict: 'request-changes', issues: [issue(1, 'Only big'), issue(40, 'Shared')] },
  small: {
    verdict: 'comment',
    issues: [issue(7, 'First'), issue(7, 'Second'), issue(42, 'Near')],
  },
}

it('compares answers place by place, with repeated and shared places brought together', () => {
  render(
    <Cases
      rows={[row('a', 'comment')]}
      agree={['verdict']}
      reference="openai:big"
      outputs={outputs}
      onOpenSourceRun={async () => true}
    />,
  )
  expect(screen.getByText('big would request changes. small would comment.')).toBeInTheDocument()
  expect(screen.getByText(/They flag 1 place in common\./)).toBeInTheDocument()
  const places = (model: string) =>
    within(screen.getByRole('region', { name: model }))
      .getAllByRole('listitem')
      .map((item) => item.textContent)
  expect(places('big')).toEqual([
    'Line 40MajorFlagged by bothShared',
    'Line 1MajorOnly big',
  ])
  expect(places('small')).toEqual([
    'Line 42MajorFlagged by bothNear',
    'Line 7Major2 on this lineFirstSecond',
  ])
})

it('opens the next case after a verdict is saved', async () => {
  const save = vi.fn(async () => {})
  render(
    <Cases
      rows={[row('a', 'comment'), row('b', 'comment')]}
      agree={['verdict']}
      reference="openai:big"
      onOpenSourceRun={async () => true}
      onSaveAnnotation={save}
    />,
  )
  const card = screen.getByRole('article', { name: 'a' })
  expect(within(card).getByText('0 of 2 disagreements reviewed')).toBeInTheDocument()
  fireEvent.click(within(card).getByRole('button', { name: /^Request changes/ }))
  fireEvent.change(within(card).getByRole('textbox'), { target: { value: 'Because.' } })
  fireEvent.click(within(card).getByRole('button', { name: 'Save and open next' }))
  await waitFor(() =>
    expect(document.querySelector('details[data-case="b"]')).toHaveAttribute('open'),
  )
  expect(save).toHaveBeenCalledOnce()
})

it('does not ask for a review verdict on another kind of answer', () => {
  render(
    <Cases
      rows={[row('a', 'bug', { referenceValues: ['feature'] })]}
      agree={['type']}
      reference="openai:big"
      onOpenSourceRun={async () => true}
      onSaveAnnotation={async () => {}}
    />,
  )
  expect(screen.getByText('big answered feature. small answered bug.')).toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Your verdict' })).not.toBeInTheDocument()
  expect(screen.getByText(/You can record your own verdict only when/)).toBeInTheDocument()
})

it('counts every disagreement as waiting, whichever cases are listed', () => {
  render(
    <Cases
      rows={[
        row('a', 'comment'),
        row('b', 'comment'),
        row('c', '', { status: 'error', values: undefined }),
      ]}
      agree={['verdict']}
      reference="openai:big"
      onOpenSourceRun={async () => true}
      onSaveAnnotation={async () => {}}
    />,
  )
  // The list starts on different answers, without the call that failed.
  expect(screen.queryByRole('article', { name: 'c' })).not.toBeInTheDocument()
  expect(screen.getAllByText('0 of 3 disagreements reviewed')).toHaveLength(2)
})

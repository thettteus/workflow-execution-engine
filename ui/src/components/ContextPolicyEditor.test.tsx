import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { ContextPolicy } from '../core/model'
import { ContextPolicyEditor } from './ContextPolicyEditor'

function show(policy?: ContextPolicy, workerDefault?: ContextPolicy, before = ['fetch-diff'], inputs: string[] = []) {
  const onChange = vi.fn()
  render(
    <ContextPolicyEditor
      policy={policy}
      workerDefault={workerDefault}
      before={before}
      inputs={inputs}
      onChange={onChange}
    />,
  )
  return onChange
}
const mode = () => screen.getByLabelText<HTMLSelectElement>('What this step can read')
const shown = () => mode().selectedOptions[0].textContent

describe('ContextPolicyEditor', () => {
  it('shows what the AI step definition says until the person picks another', () => {
    const onChange = show(undefined, { mode: 'diff-only' })
    expect(shown()).toBe('Only code changes (diffs)')
    expect(screen.queryByRole('button', { name: 'Reset' })).not.toBeInTheDocument()
    fireEvent.change(mode(), { target: { value: 'none' } })
    expect(onChange).toHaveBeenCalledWith({ mode: 'none' })
  })

  it('names a mode it cannot offer instead of showing another one', () => {
    show({ mode: 'summary' })
    expect(shown()).toBe('summary')
  })

  it("lists the connected steps, starting from the definition's own choice", () => {
    const onChange = show(
      undefined,
      { mode: 'artifacts', params: { artifacts: ['fetch-diff'] } },
      ['fetch-diff', 'fetch-pr'],
    )
    expect(screen.getByLabelText('Fetch Diff')).toBeChecked()
    fireEvent.click(screen.getByLabelText('Fetch PR'))
    expect(onChange).toHaveBeenCalledWith({
      mode: 'artifacts',
      params: { artifacts: ['fetch-diff', 'fetch-pr'] },
    })
  })

  it('lets a chosen step that is no longer connected be taken out', () => {
    const onChange = show({ mode: 'artifacts', params: { artifacts: ['gone'] } })
    fireEvent.click(screen.getByLabelText('Gone'))
    expect(onChange).toHaveBeenCalledWith({ mode: 'artifacts', params: { artifacts: [] } })
  })

  it('offers the inputs of the run, and keeps the chosen ones in another mode', () => {
    const onChange = show({ mode: 'none' }, undefined, [], ['question'])
    fireEvent.click(screen.getByLabelText('Question'))
    expect(onChange).toHaveBeenCalledWith({ mode: 'none', params: { inputs: ['question'] } })
    cleanup()

    const again = show({ mode: 'none', params: { inputs: ['question'] } }, undefined, [], ['question'])
    fireEvent.change(mode(), { target: { value: 'parent-only' } })
    expect(again).toHaveBeenCalledWith({ mode: 'parent-only', params: { inputs: ['question'] } })
    fireEvent.click(screen.getByLabelText('Question'))
    expect(again).toHaveBeenLastCalledWith({ mode: 'none' })
  })

  it('"Reset" removes the override of the step', () => {
    const onChange = show({ mode: 'full' }, { mode: 'diff-only' })
    expect(shown()).toBe('Every step connected before it')
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(onChange).toHaveBeenCalledWith(undefined)
  })
})

import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { ModelGroup } from '../modelSelection'
import { ModelPicker } from './ModelPicker'

const group = (more: Partial<ModelGroup>): ModelGroup => ({
  id: 'local-omlx',
  label: 'oMLX',
  local: true,
  models: [],
  embeddings: [],
  rerankers: [],
  ...more,
})
const groups = [
  group({ models: ['mlx/Qwen3-14B', 'mlx/Qwen3-4B'], embeddings: ['small-embedding'], rerankers: ['small-reranker'] }),
  group({ id: 'openai', label: 'OpenAI', local: false, models: ['gpt-x'] }),
  group({ id: 'anthropic', label: 'Anthropic', local: false, env: 'ANTHROPIC_API_KEY' }),
]

function open(props: Partial<Parameters<typeof ModelPicker>[0]> = {}) {
  const all = { label: 'AI steps', value: '', groups, onChange: vi.fn(), onDone: vi.fn(), ...props }
  render(<ModelPicker {...all} />)
  return all
}
const names = () => screen.queryAllByRole('radio').map((r) => r.closest('label')?.title)
const search = () => screen.getByRole('searchbox', { name: /^Find a model/ })
const type = (value: string) => fireEvent.change(search(), { target: { value } })

describe('ModelPicker (REQ-UI-72)', () => {
  it('lists what each server has, and what its name says is for something else comes last', () => {
    open()
    expect(names()).toEqual([
      'local-omlx:mlx/Qwen3-4B',
      'local-omlx:mlx/Qwen3-14B',
      'openai:gpt-x',
      'local-omlx:small-embedding',
      'local-omlx:small-reranker',
    ])
    expect(within(screen.getByRole('region', { name: 'Other models of oMLX' })).getAllByRole('radio')).toHaveLength(2)
    // A provider without its key asks for it in place.
    expect(within(screen.getByRole('region', { name: 'Anthropic' })).getByLabelText(/ANTHROPIC_API_KEY/)).toBeInTheDocument()
  })

  it('offers a search only the models of this computer, any of them', () => {
    const { onChange, onDone } = open({ kind: 'embeddings', others: [{ value: '', label: 'Words only', help: 'No model.' }] })
    expect(names()[1]).toBe('local-omlx:small-embedding')
    expect(names()).not.toContain('openai:gpt-x')
    fireEvent.click(screen.getByRole('radio', { name: /Qwen3-14B/ }))
    expect(onChange).toHaveBeenCalledWith('local-omlx:mlx/Qwen3-14B')
    expect(onDone).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Qwen3-14B'), { detail: 1 })
    expect(onDone).toHaveBeenCalled()
  })

  it('finds by any part of the name, and Enter takes the first without sending the form', () => {
    const onSubmit = vi.fn()
    const onChange = vi.fn()
    render(
      <form onSubmit={onSubmit}>
        <ModelPicker label="AI steps" value="" groups={groups} onChange={onChange} />
      </form>,
    )
    type('qwen 14')
    expect(names()).toEqual(['local-omlx:mlx/Qwen3-14B'])
    expect(fireEvent.keyDown(search(), { key: 'Enter' })).toBe(false)
    expect(onChange).toHaveBeenCalledWith('local-omlx:mlx/Qwen3-14B')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('takes a typed model that no list has, also of a server that is stopped', () => {
    const onChange = vi.fn()
    open({ onChange })
    type('openai:gpt-new')
    expect(names()).toEqual(['openai:gpt-new'])
    type('local-ollama:qwen3:4b')
    fireEvent.click(screen.getByRole('radio', { name: /qwen3:4b/ }))
    expect(onChange).toHaveBeenCalledWith('local-ollama:qwen3:4b')

    type('ollama:qwen3')
    expect(names()).toEqual([])
    expect(screen.getByText(/No provider here has the name “ollama”. You have local-omlx, openai, anthropic/)).toBeInTheDocument()
    onChange.mockClear()
    fireEvent.keyDown(search(), { key: 'Enter' })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('keeps a chosen model that no list has now', () => {
    open({ value: 'local-ollama:old' })
    expect(screen.getByRole('radio', { name: /old.*Not in a list now/ })).toBeChecked()
  })

  it('says what to do when no server runs', () => {
    open({ groups: [], kind: 'rerankers' })
    expect(screen.getByText(/A search calls only models of this computer/)).toBeInTheDocument()
  })
})

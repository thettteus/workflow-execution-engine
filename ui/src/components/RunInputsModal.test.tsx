import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import * as liveClient from '../liveClient'
import { RunInputsModal } from './RunInputsModal'

describe('RunInputsModal', () => {
  it('pre-fills a declared default and lets the run proceed without required fields', () => {
    const onSubmit = vi.fn()
    render(
      <RunInputsModal
        inputs={[{ name: 'logPath', default: '/var/log/app.log' }]}
        onCancel={() => {}}
        onSubmit={onSubmit}
      />,
    )
    expect(screen.getByPlaceholderText('/var/log/app.log')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(onSubmit).toHaveBeenCalledWith({ logPath: '/var/log/app.log' })
  })

  it('disables Run until every required field is filled in (REQ-UI-21)', () => {
    const onSubmit = vi.fn()
    render(
      <RunInputsModal
        inputs={[{ name: 'prUrl', required: true }]}
        onCancel={() => {}}
        onSubmit={onSubmit}
      />,
    )

    const runButton = screen.getByRole('button', { name: 'Run' })
    expect(runButton).toBeDisabled()

    fireEvent.change(screen.getByRole('textbox', { name: 'prUrl' }), {
      target: { value: 'https://example.com/42' },
    })
    expect(runButton).not.toBeDisabled()

    fireEvent.click(runButton)
    expect(onSubmit).toHaveBeenCalledWith({ prUrl: 'https://example.com/42' })
  })

  it('calls onCancel when Close is clicked or Escape cancels the dialog', () => {
    const onCancel = vi.fn()
    render(
      <RunInputsModal
        inputs={[{ name: 'prUrl', required: true }]}
        onCancel={onCancel}
        onSubmit={() => {}}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent(
      screen.getByRole('dialog'),
      new Event('cancel', { cancelable: true }),
    )
    expect(onCancel).toHaveBeenCalledTimes(2)
  })

  it('runs every Worker on a model the chosen connection serves (REQ-UI-32)', async () => {
    vi.spyOn(liveClient, 'fetchConnectionModels').mockResolvedValue(['qwen3:4b', 'qwen3:8b'])
    const onSubmit = vi.fn()
    render(
      <RunInputsModal
        inputs={[]}
        modelConnections={[{ id: 'local', label: 'Local model', kind: 'model-provider', type: 'openai-compatible' }]}
        onCancel={() => {}}
        onSubmit={onSubmit}
      />,
    )
    expect(screen.getByText('Prepare run')).toBeInTheDocument()
    fireEvent.change(screen.getByRole('combobox', { name: 'Model' }), { target: { value: 'local' } })
    expect(await screen.findByText('2 models on this server.')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Model id' })).toHaveValue('qwen3:4b')

    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(onSubmit).toHaveBeenCalledWith({}, { provider: 'local', model: 'qwen3:4b' })
  })

  it('lets the person type a model id when the server cannot list models', async () => {
    vi.spyOn(liveClient, 'fetchConnectionModels').mockRejectedValue(new Error('could not reach the server.'))
    const onSubmit = vi.fn()
    render(
      <RunInputsModal
        inputs={[]}
        modelConnections={[{ id: 'local', label: 'Local model', kind: 'model-provider', type: 'openai-compatible' }]}
        onCancel={() => {}}
        onSubmit={onSubmit}
      />,
    )
    fireEvent.change(screen.getByRole('combobox', { name: 'Model' }), { target: { value: 'local' } })
    expect(await screen.findByText(/Type the model id to run anyway/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Run' })).toBeDisabled()
    fireEvent.change(screen.getByRole('combobox', { name: 'Model id' }), { target: { value: 'my-model' } })
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(onSubmit).toHaveBeenCalledWith({}, { provider: 'local', model: 'my-model' })
  })
})

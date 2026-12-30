import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import * as liveClient from '../liveClient'
import { RunInputsModal } from './RunInputsModal'

const base = {
  workflowName: 'PR Review',
  aiSteps: [],
  discovery: { status: 'ready' as const, servers: [] },
  onSettings: () => {},
  onModelChange: () => {},
}

describe('RunInputsModal', () => {
  it('pre-fills a declared default and lets the run proceed without required fields', () => {
    const onSubmit = vi.fn()
    render(
      <RunInputsModal
        {...base}
        inputs={[{ name: 'logPath', default: '/var/log/app.log' }]}
        onCancel={() => {}}
        onSubmit={onSubmit}
      />,
    )
    expect(screen.getByPlaceholderText('/var/log/app.log')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(onSubmit).toHaveBeenCalledWith(
      { logPath: '/var/log/app.log' },
      undefined,
    )
  })

  it('gives lines to an input whose default is a long text', () => {
    render(
      <RunInputsModal
        {...base}
        inputs={[
          { name: 'problem', default: 'The checkout page is slow. '.repeat(4) },
          { name: 'folder', default: 'docs' },
        ]}
        onCancel={() => {}}
        onSubmit={vi.fn()}
      />,
    )
    expect(screen.getByLabelText('Problem').tagName).toBe('TEXTAREA')
    expect(screen.getByLabelText('Folder').tagName).toBe('INPUT')
  })

  it('disables Run until every required field is filled in (REQ-UI-21)', () => {
    const onSubmit = vi.fn()
    render(
      <RunInputsModal
        {...base}
        inputs={[{ name: 'prUrl', required: true }]}
        onCancel={() => {}}
        onSubmit={onSubmit}
      />,
    )

    const runButton = screen.getByRole('button', { name: 'Run' })
    expect(runButton).toBeDisabled()

    fireEvent.change(screen.getByRole('textbox', { name: 'PR URL' }), {
      target: { value: 'https://example.com/42' },
    })
    expect(runButton).not.toBeDisabled()

    fireEvent.click(runButton)
    expect(onSubmit).toHaveBeenCalledWith(
      { prUrl: 'https://example.com/42' },
      undefined,
    )
  })

  it('shows the terminal command for what is filled in, without starting a run', async () => {
    const onSubmit = vi.fn()
    const onCommand = vi.fn().mockResolvedValue('wee run /w/wf.yaml')
    render(
      <RunInputsModal
        {...base}
        inputs={[{ name: 'logPath', required: true }]}
        onCancel={() => {}}
        onSubmit={onSubmit}
        onCommand={onCommand}
      />,
    )
    const button = screen.getByRole('button', { name: 'Run from the terminal' })
    expect(button).toBeDisabled()
    fireEvent.change(screen.getByRole('textbox', { name: 'Log Path' }), {
      target: { value: 'app.log' },
    })
    fireEvent.click(button)
    expect(await screen.findByText('wee run /w/wf.yaml')).toBeInTheDocument()
    expect(onCommand).toHaveBeenCalledExactlyOnceWith(
      { logPath: 'app.log' },
      undefined,
    )
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('calls onCancel when Close is clicked or Escape cancels the dialog', () => {
    const onCancel = vi.fn()
    render(
      <RunInputsModal
        {...base}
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

  it('saves a discovered model, warns about small models, and submits the same model (REQ-UI-34/35)', () => {
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    const onModelChange = vi.fn()
    const onSubmit = vi.fn()
    const model = { provider: 'local-ollama', model: 'qwen3:4b' }
    render(
      <RunInputsModal
        {...base}
        aiSteps={['review']}
        inputs={[]}
        discovery={{
          status: 'ready',
          servers: [
            {
              id: 'local-ollama',
              label: 'Ollama',
              baseUrl: 'http://127.0.0.1:11434/v1',
              models: ['qwen3:4b'],
            },
          ],
        }}
        onCancel={() => {}}
        onModelChange={onModelChange}
        onSubmit={onSubmit}
      />,
    )
    fireEvent.change(screen.getByRole('combobox', { name: 'Model' }), {
      target: { value: JSON.stringify(['local-ollama', 'qwen3:4b']) },
    })
    expect(
      screen.getByText('Small model · use shorter inputs'),
    ).toBeInTheDocument()
    expect(onModelChange).toHaveBeenCalledWith(model)
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(onSubmit).toHaveBeenCalledWith({}, model)
  })

  it('keeps an offline local model selected and disables Run until it can be used (REQ-UI-35)', () => {
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    render(
      <RunInputsModal
        {...base}
        aiSteps={['review']}
        inputs={[]}
        savedModel={{ provider: 'local-ollama', model: 'qwen3:4b' }}
        onCancel={() => {}}
        onSubmit={() => {}}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The saved local model is unavailable',
    )
    expect(screen.getByRole('button', { name: 'Run' })).toBeDisabled()
  })

  it('checks Autofix PR links before starting and keeps setup guidance nearby', () => {
    const onSubmit = vi.fn()
    render(
      <RunInputsModal
        {...base}
        workflowId="pr-review-autofix"
        aiSteps={['review']}
        inputs={[{ name: 'prUrl', required: true }]}
        onCancel={() => {}}
        onSubmit={onSubmit}
      />,
    )
    const field = screen.getByRole('textbox', { name: 'PR URL' })
    const run = screen.getByRole('button', { name: 'Run' })
    expect(screen.getByText('Changes need approval')).toBeInTheDocument()
    // The dialog opens with the field ready to paste into, not on Close.
    expect(field).toHaveAttribute('autofocus')
    fireEvent.change(field, {
      target: { value: 'https://github.com/example/repo/issues/42' },
    })
    expect(run).toBeDisabled()
    expect(field).toHaveAttribute('aria-invalid', 'true')
    fireEvent.change(field, {
      target: {
        value: 'https://github.com/example/repo/pull/42/files?diff=split',
      },
    })
    expect(screen.getByText('Pull request #42 in example/repo')).toBeInTheDocument()
    fireEvent.click(run)
    expect(onSubmit).toHaveBeenCalledWith(
      { prUrl: 'https://github.com/example/repo/pull/42' },
      undefined,
    )
  })

  it('allows entering a model ID manually', () => {
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    const onSubmit = vi.fn()
    render(
      <RunInputsModal
        {...base}
        aiSteps={['review']}
        inputs={[]}
        onCancel={() => {}}
        onSubmit={onSubmit}
      />,
    )
    fireEvent.change(screen.getByRole('combobox', { name: 'Model' }), {
      target: { value: 'manual' },
    })
    expect(screen.getByRole('button', { name: 'Run' })).toBeDisabled()
    fireEvent.change(screen.getByRole('textbox', { name: 'Model ID' }), {
      target: { value: 'my-model' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(onSubmit).toHaveBeenCalledWith(
      {},
      { provider: 'openai', model: 'my-model' },
    )
  })
})

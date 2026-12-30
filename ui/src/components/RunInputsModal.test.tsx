import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as liveClient from '../liveClient'
import { useModelPreferences } from '../modelSelection'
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

  describe('models', () => {
    const omlx = {
      id: 'local-omlx',
      label: 'oMLX',
      baseUrl: 'http://127.0.0.1:8000/v1',
      models: ['mlx/Qwen3-4B-4bit', 'mlx/Qwen3-14B'],
      embeddings: ['mlx/small-embedding'],
      rerankers: ['mlx/small-reranker'],
    }
    const discovery = { status: 'ready' as const, servers: [omlx] }
    const small = { provider: 'local-omlx', model: 'mlx/Qwen3-4B-4bit' }

    beforeEach(() => {
      vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
      vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({})
      useModelPreferences.setState({ choices: {}, last: undefined })
    })

    function open(props: Partial<Parameters<typeof RunInputsModal>[0]>) {
      const onSubmit = vi.fn()
      const onModelChange = vi.fn()
      render(
        <RunInputsModal
          {...base}
          inputs={[]}
          discovery={discovery}
          onCancel={() => {}}
          {...props}
          onModelChange={onModelChange}
          onSubmit={onSubmit}
        />,
      )
      return { onSubmit, onModelChange }
    }
    const run = () => screen.getByRole('button', { name: 'Run' })
    const pick = (list: string, model: string) =>
      fireEvent.click(
        within(screen.getByRole('radiogroup', { name: list })).getByRole('radio', { name: new RegExp(model) }),
      )

    it('asks for the model that no step names, then runs with it (REQ-UI-34/72)', () => {
      const { onSubmit, onModelChange } = open({ aiSteps: [{ id: 'review' }, { id: 'write' }] })
      expect(screen.getAllByText('Choose a model')).toHaveLength(1)
      expect(screen.getByText('Choose a model to run.')).toBeInTheDocument()
      expect(run()).toBeDisabled()

      pick('AI steps', 'Qwen3-4B-4bit')
      expect(onModelChange).toHaveBeenCalledWith(small)
      expect(screen.getByText(/A small model can miss details/)).toBeInTheDocument()
      fireEvent.click(run())
      expect(onSubmit).toHaveBeenCalledWith({}, small)
    })

    it('starts with the last model chosen in any workflow, in view, while it can be called', () => {
      useModelPreferences.setState({ last: small })
      const { onSubmit } = open({ aiSteps: [{ id: 'review' }] })
      expect(screen.getByRole('radio', { name: /Qwen3-4B-4bit/ })).toBeChecked()
      fireEvent.click(run())
      expect(onSubmit).toHaveBeenCalledWith({}, small)
    })

    it('does not start with a last model that no server lists', () => {
      useModelPreferences.setState({ last: { provider: 'local-omlx', model: 'gone' } })
      open({ aiSteps: [{ id: 'review' }] })
      expect(run()).toBeDisabled()
    })

    it('runs a workflow that names its models without asking', () => {
      const { onSubmit } = open({
        aiSteps: [{ id: 'review', model: 'local-omlx:mlx/Qwen3-4B-4bit' }, { id: 'write', model: 'openai:gpt-x' }],
      })
      expect(screen.getAllByText('As each step says')).not.toHaveLength(0)
      expect(screen.getByText('Review: mlx/Qwen3-4B-4bit, Write: gpt-x')).toBeInTheDocument()
      fireEvent.click(run())
      expect(onSubmit).toHaveBeenCalledWith({}, undefined)
    })

    it('leaves alone the models that some steps name, unless the person says so', () => {
      const { onSubmit } = open({
        aiSteps: [{ id: 'review', model: 'openai:gpt-x' }, { id: 'write' }],
      })
      pick('AI steps', 'Qwen3-4B-4bit')
      const keep = screen.getByRole('switch', { name: 'Keep the models that steps name' })
      expect(keep).toBeChecked()
      fireEvent.click(run())
      expect(onSubmit).toHaveBeenLastCalledWith({}, { ...small, keepStepModels: true })
      fireEvent.click(keep)
      fireEvent.click(run())
      expect(onSubmit).toHaveBeenLastCalledWith({}, small)
    })

    it('asks for the models of a search as inputs of the run, and words only is a choice (REQ-UI-72)', () => {
      const { onSubmit } = open({
        inputs: [{ name: 'question', required: true }, { name: 'embedding' }, { name: 'reranker' }],
        savedInputs: { question: 'Why?' },
        searches: [
          { use: 'embedding', input: 'embedding', steps: ['find'] },
          { use: 'reranker', input: 'reranker', steps: ['find'] },
        ],
      })
      // They have a place of their own, and no text field.
      expect(screen.getAllByRole('textbox')).toHaveLength(1)
      expect(screen.getByRole('radio', { name: /Words only/ })).toBeChecked()
      pick('Search by meaning', 'small-embedding')
      fireEvent.click(run())
      expect(onSubmit).toHaveBeenLastCalledWith(
        { question: 'Why?', embedding: 'local-omlx:mlx/small-embedding', reranker: '' },
        undefined,
      )
    })

    it('stops a run with a model that no server lists now, and says which (REQ-UI-35)', () => {
      open({
        aiSteps: [{ id: 'review' }],
        savedModel: small,
        searches: [{ use: 'reranker', model: 'local-ollama:old-reranker', steps: ['find'] }],
      })
      expect(screen.getByText('Named in Find')).toBeInTheDocument()
      expect(screen.getByRole('alert')).toHaveTextContent(
        'old-reranker is not listed by a model server of this computer now.',
      )
      expect(run()).toBeDisabled()
    })
  })

  it('checks Autofix PR links before starting and keeps setup guidance nearby', () => {
    const onSubmit = vi.fn()
    render(
      <RunInputsModal
        {...base}
        workflowId="pr-review-autofix"
        aiSteps={[{ id: 'review', model: 'openai:gpt-x' }]}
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
})

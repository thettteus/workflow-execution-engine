import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as liveClient from '../liveClient'
import { useLive } from '../liveStore'
import type { Worker } from '../core/model'
import { recheckWorkers, useUnsavedSteps } from '../workerModels'
import { WorkerEditor } from './WorkerEditor'

function demoWorker(version: string, objective = 'review code'): Worker {
  return {
    id: 'reviewer',
    version,
    objective,
    constraints: ['be terse'],
    tools: [],
    contextPolicy: { mode: 'diff-only' },
    contract: {
      goal: 'produce a verdict',
      rules: ['cite a line'],
      outputSchema: { type: 'object' },
      successCriteria: [],
      maxRetries: 2,
    },
    model: { provider: 'openai', model: 'gpt-4o-mini' },
  }
}

// A provider's model is chosen with it only once its list is here.
async function pickProvider(id: string) {
  const field = screen.getByLabelText('Model provider')
  const pick = (value: string) => fireEvent.change(field, { target: { value } })
  pick(id)
  await screen.findByText(/models? listed\.$/)
  pick(id === 'openai' ? 'anthropic' : 'openai')
  pick(id)
}

describe('WorkerEditor', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useUnsavedSteps.setState({}, true)
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    // The providers' own lists, as the server relays them.
    vi.spyOn(liveClient, 'fetchConnectionModels').mockImplementation(
      async (_, id) =>
        ({
          openai: ['gpt-4o-mini', 'gpt-4.1'],
          anthropic: ['claude-sonnet-4-5'],
          kimi: ['kimi-k2.6'],
        })[id] ?? [],
    )
  })

  it('loads the version matching the current node ref and shows its fields', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0'),
      demoWorker('1.0.1', 'review code strictly'),
    ])
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.0"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={() => {}}
      />,
    )

    await waitFor(() =>
      expect(screen.getByDisplayValue('review code')).toBeInTheDocument(),
    )
    expect(screen.getByLabelText('Step version')).toHaveValue('1.0.0')
  })

  it('shows the new text when the step is pinned to a version saved elsewhere, and keeps unsaved edits', async () => {
    const versions = vi
      .spyOn(liveClient, 'fetchWorkerVersions')
      .mockResolvedValue([demoWorker('1.0.0')])
    const editor = (version: string) => (
      <WorkerEditor
        workerRef={`reviewer@${version}`}
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={() => {}}
      />
    )
    const { rerender } = render(editor('1.0.0'))
    await screen.findByDisplayValue('review code')

    versions.mockResolvedValue([
      demoWorker('1.0.0'),
      demoWorker('1.0.1', 'review what the author asked for'),
    ])
    rerender(editor('1.0.1'))
    expect(
      await screen.findByDisplayValue('review what the author asked for'),
    ).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Instructions'), {
      target: { value: 'my unsaved words' },
    })
    versions.mockResolvedValue([
      demoWorker('1.0.1', 'review what the author asked for'),
      demoWorker('1.0.2', 'something else'),
    ])
    rerender(editor('1.0.2'))
    await waitFor(() =>
      expect(screen.getByLabelText('Step version')).toHaveValue('1.0.2'),
    )
    expect(screen.getByLabelText('Instructions')).toHaveValue('my unsaved words')
  })

  it('falls back to the latest version when the node ref matches nothing on disk', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0'),
      demoWorker('1.0.1', 'latest content'),
    ])
    render(
      <WorkerEditor
        workerRef="reviewer@9.9.9"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={() => {}}
      />,
    )

    await waitFor(() =>
      expect(screen.getByDisplayValue('latest content')).toBeInTheDocument(),
    )
  })

  it('starts a new line in a list, and keeps unsaved edits while another step is open', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([demoWorker('1.0.0')])
    const editor = (
      <WorkerEditor workerRef="reviewer@1.0.0" dir="" serverUrl="http://x" unsavedKey="x" onWorkerRefChange={vi.fn()} />
    )
    const { unmount } = render(editor)
    await screen.findByDisplayValue('review code')
    const list = () => within(screen.getByRole('group', { name: 'Rules', hidden: true }))
    const rules = () =>
      list()
        .queryAllByRole('textbox', { hidden: true })
        .map((box) => (box as HTMLTextAreaElement).value)
    const type = (at: number, value: string) =>
      fireEvent.change(screen.getByLabelText(`Rules ${at}`), { target: { value } })
    fireEvent.click(screen.getByLabelText('Remove rule 1 of Rules'))

    fireEvent.click(list().getByRole('button', { name: 'Add rule', hidden: true }))
    expect(rules()).toEqual([''])
    // Enter leaves a line break in the box; a pasted list leaves many.
    type(1, 'be terse\n')
    expect(rules()).toEqual(['be terse', ''])
    expect(screen.getByLabelText('Rules 2')).toHaveFocus()
    type(2, 'be kind\ncite the line')
    expect(rules()).toEqual(['be terse', 'be kind', 'cite the line'])
    type(3, '')
    fireEvent.keyDown(screen.getByLabelText('Rules 3'), { key: 'Backspace' })
    expect(rules()).toEqual(['be terse', 'be kind'])
    unmount()

    render(editor)
    expect(await screen.findByLabelText('Rules 1')).toHaveValue('be terse')
    expect(screen.getByLabelText('Rules 2')).toHaveValue('be kind')
    expect(screen.getByRole('button', { name: 'Save step' })).toBeEnabled()
  })

  it('keeps what is typed in a step that has no version yet, and shows the first one AI writes', async () => {
    useLive.setState({ serverUrl: 'http://first' })
    const versions = vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([])
    const editor = (
      <WorkerEditor workerRef="reviewer@1.0.0" dir="" serverUrl="http://first" unsavedKey="x" onAskAI={vi.fn()} onWorkerRefChange={vi.fn()} />
    )
    const text = () => screen.findByLabelText('Instructions')
    const { unmount } = render(editor)
    await text()
    expect(screen.getByRole('button', { name: 'Write with AI' })).toBeInTheDocument()
    expect(screen.getByText('Choose a model to save this step.')).toBeInTheDocument()
    expect(useUnsavedSteps.getState().x).toBeUndefined()
    fireEvent.change(await text(), { target: { value: 'Sum up the notes.' } })
    unmount()
    render(editor)
    await waitFor(() => expect(screen.getByLabelText('Instructions')).toHaveValue('Sum up the notes.'))

    // Saving the draft that carried this text writes version 1.0.0.
    versions.mockResolvedValue([demoWorker('1.0.0', 'Sum up the notes in five sentences.')])
    act(() => {
      useUnsavedSteps.setState({}, true)
      recheckWorkers()
    })
    await waitFor(() =>
      expect(screen.getByLabelText('Instructions')).toHaveValue('Sum up the notes in five sentences.'),
    )
    expect(screen.getByRole('button', { name: 'Improve with AI' })).toBeInTheDocument()
  })

  it('shows what another version changes before the step goes to it', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0', 'old'),
      demoWorker('1.0.1', 'new'),
    ])
    const onWorkerRefChange = vi.fn()
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.1"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={onWorkerRefChange}
      />,
    )
    await waitFor(() =>
      expect(screen.getByDisplayValue('new')).toBeInTheDocument(),
    )

    fireEvent.change(screen.getByLabelText('Step version'), {
      target: { value: '1.0.0' },
    })
    const dialog = within(screen.getByRole('dialog', { name: 'Go to version 1.0.0' }))
    const line = (text: string) =>
      dialog.getByText((_, el) => el?.tagName === 'TD' && el.textContent === text)
    expect(line('objective: new')).toHaveClass('diff-code-delete')
    expect(line('objective: old')).toHaveClass('diff-code-insert')
    expect(onWorkerRefChange).not.toHaveBeenCalled()

    fireEvent.click(dialog.getByRole('button', { name: 'Use version 1.0.0' }))
    expect(onWorkerRefChange).toHaveBeenCalledWith('reviewer@1.0.0')
    expect(screen.getByDisplayValue('old')).toBeInTheDocument()
  })

  it('shows an edit against the saved version, takes more edits, and saves it from there', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0'),
    ])
    const save = vi
      .spyOn(liveClient, 'saveWorker')
      .mockResolvedValue(demoWorker('1.0.1', 'review only the diff'))
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.0"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={() => {}}
      />,
    )
    const field = await screen.findByDisplayValue('review code')
    expect(screen.queryByRole('button', { name: 'See changes' })).not.toBeInTheDocument()
    fireEvent.change(field, { target: { value: 'review only the diff' } })
    fireEvent.click(screen.getByRole('button', { name: 'See changes' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Changes in this step' }))
    expect(dialog.getByText('reviewer.worker.yaml')).toBeInTheDocument()
    expect(dialog.getAllByRole('img', { name: '1 added, 1 removed' })).toHaveLength(1)
    // Writing in the change is the same as writing in the field.
    fireEvent.click(dialog.getByRole('button', { name: 'Edit' }))
    const lines = dialog.getByRole<HTMLTextAreaElement>('textbox')
    fireEvent.change(lines, { target: { value: lines.value.replace('only the diff', 'the diff first') } })
    expect(field).toHaveValue('review the diff first')
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(dialog.getByRole('button', { name: 'Save step' }))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0][1].objective).toBe('review the diff first')
  })

  it('saves an edit as a new version, ignoring the client-side version field, and re-points the node', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0'),
    ])
    const saveWorkerSpy = vi
      .spyOn(liveClient, 'saveWorker')
      .mockResolvedValue(demoWorker('1.0.1', 'edited objective'))
    const onWorkerRefChange = vi.fn()
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.0"
        dir="pr-review-autofix"
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={onWorkerRefChange}
      />,
    )
    await waitFor(() =>
      expect(screen.getByDisplayValue('review code')).toBeInTheDocument(),
    )

    fireEvent.change(screen.getByDisplayValue('review code'), {
      target: { value: 'edited objective' },
    })
    fireEvent.click(
      screen.getByRole('button', { name: 'Save step' }),
    )

    await waitFor(() =>
      expect(screen.getByText('Saved as version 1.0.1')).toBeInTheDocument(),
    )
    expect(saveWorkerSpy).toHaveBeenCalledWith(
      'http://x',
      expect.objectContaining({
        id: 'reviewer',
        objective: 'edited objective',
      }),
      'pr-review-autofix',
    )
    expect(onWorkerRefChange).toHaveBeenCalledWith('reviewer@1.0.1')
  })

  it('edits model provider, model name, and temperature, then saves them (M1.14e)', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0'),
    ])
    const saveWorkerSpy = vi
      .spyOn(liveClient, 'saveWorker')
      .mockResolvedValue(demoWorker('1.0.1'))
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.0"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={() => {}}
      />,
    )
    await waitFor(() =>
      expect(screen.getByDisplayValue('review code')).toBeInTheDocument(),
    )

    fireEvent.change(screen.getByLabelText('Model provider'), {
      target: { value: 'anthropic' },
    })
    fireEvent.change(screen.getByLabelText('Model'), {
      target: { value: 'claude-sonnet-4-5' },
    })
    fireEvent.change(screen.getByLabelText('Temperature'), {
      target: { value: '0.7' },
    })
    fireEvent.click(
      screen.getByRole('button', { name: 'Save step' }),
    )

    await waitFor(() =>
      expect(saveWorkerSpy).toHaveBeenCalledWith(
        'http://x',
        expect.objectContaining({
          model: {
            provider: 'anthropic',
            model: 'claude-sonnet-4-5',
            params: { temperature: 0.7 },
          },
        }),
        '',
      ),
    )
  })

  it('auto-saves a changed temperature when leaving the field', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0'),
    ])
    const saved = {
      ...demoWorker('1.0.1'),
      model: {
        ...demoWorker('1.0.1').model,
        params: { temperature: 1 },
      },
    }
    const saveWorkerSpy = vi
      .spyOn(liveClient, 'saveWorker')
      .mockResolvedValue(saved)
    const persistVersion = vi.fn(
      async (_previous: string, save: () => Promise<Worker>) => {
        await save()
      },
    )
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.0"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={() => {}}
        persistVersion={persistVersion}
      />,
    )
    await waitFor(() =>
      expect(screen.getByDisplayValue('review code')).toBeInTheDocument(),
    )

    const temperature = screen.getByLabelText('Temperature')
    fireEvent.change(temperature, { target: { value: '1' } })
    fireEvent.blur(temperature)

    await waitFor(() =>
      expect(saveWorkerSpy).toHaveBeenCalledWith(
        'http://x',
        expect.objectContaining({
          model: expect.objectContaining({ params: { temperature: 1 } }),
        }),
        '',
      ),
    )
  })

  it('adds and removes cascade tiers and blocks a tier no retry can reach (REQ-ROUTE-01)', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0'),
    ])
    const saveWorkerSpy = vi
      .spyOn(liveClient, 'saveWorker')
      .mockResolvedValue(demoWorker('1.0.1'))
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.0"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={() => {}}
      />,
    )
    await waitFor(() =>
      expect(screen.getByDisplayValue('review code')).toBeInTheDocument(),
    )

    // maxRetries is 2: two tiers are reachable, a third is not.
    for (let i = 0; i < 3; i++) {
      fireEvent.click(screen.getByRole('button', { name: 'Add fallback model' }))
    }
    await waitFor(() =>
      expect(
        screen.getByText(/3 fallback models need at least 3 max retries, not 2/),
      ).toBeInTheDocument(),
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove fallback 3' }),
    )
    fireEvent.change(screen.getByLabelText('Fallback 2 model'), {
      target: { value: 'gpt-4.1' },
    })
    await waitFor(() =>
      expect(screen.queryByText(/cascade has/)).not.toBeInTheDocument(),
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Save step' }),
    )

    await waitFor(() =>
      expect(saveWorkerSpy).toHaveBeenCalledWith(
        'http://x',
        expect.objectContaining({
          model: expect.objectContaining({
            cascade: [
              expect.objectContaining({ provider: 'openai' }),
              { provider: 'openai', model: 'gpt-4.1' },
            ],
          }),
        }),
        '',
      ),
    )
  })

  it('filters model choices by provider and saves Kimi as its own provider', async () => {
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({
      connections: [
        {
          id: 'kimi',
          label: 'Kimi / Moonshot',
          kind: 'model-provider',
          type: 'openai-compatible',
          baseUrl: 'https://api.moonshot.ai/v1',
        },
      ],
    })
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0'),
    ])
    const saveWorkerSpy = vi.spyOn(liveClient, 'saveWorker').mockResolvedValue({
      ...demoWorker('1.0.1'),
      model: { provider: 'kimi', model: 'kimi-k2.6' },
    })
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.0"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={() => {}}
      />,
    )
    await waitFor(() =>
      expect(screen.getByDisplayValue('review code')).toBeInTheDocument(),
    )

    await pickProvider('kimi')

    expect(screen.getByLabelText('Model')).toHaveValue('kimi-k2.6')
    expect(screen.queryByRole('option', { name: 'gpt-4o-mini' })).toBe(null)

    fireEvent.click(
      screen.getByRole('button', { name: 'Save step' }),
    )

    await waitFor(() =>
      expect(saveWorkerSpy).toHaveBeenCalledWith(
        'http://x',
        expect.objectContaining({
          model: { provider: 'kimi', model: 'kimi-k2.6' },
        }),
        '',
      ),
    )
  })

  it('blocks save and shows an error when the output schema is invalid JSON', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0'),
    ])
    const saveWorkerSpy = vi.spyOn(liveClient, 'saveWorker')
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.0"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={() => {}}
      />,
    )
    await waitFor(() =>
      expect(screen.getByDisplayValue('review code')).toBeInTheDocument(),
    )

    const schemaBox = screen.getByLabelText('Answer as JSON Schema')
    fireEvent.change(schemaBox, { target: { value: '{not valid json' } })
    fireEvent.click(
      screen.getByRole('button', { name: 'Save step' }),
    )

    expect(
      await screen.findByText('Output schema is not valid JSON.'),
    ).toBeInTheDocument()
    expect(saveWorkerSpy).not.toHaveBeenCalled()
  })

  it('opens an editable draft when fetchWorkerVersions fails', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockRejectedValue(
      new Error('boom'),
    )
    const saveWorkerSpy = vi
      .spyOn(liveClient, 'saveWorker')
      .mockResolvedValue(demoWorker('1.0.0', 'draft objective'))
    const onWorkerRefChange = vi.fn()
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.0"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={onWorkerRefChange}
      />,
    )

    expect(
      await screen.findByText(/could not be read, so the form starts empty/),
    ).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Instructions'), {
      target: { value: 'draft objective' },
    })
    await pickProvider('openai')
    fireEvent.click(
      screen.getByRole('button', { name: 'Save step' }),
    )

    await waitFor(() =>
      expect(saveWorkerSpy).toHaveBeenCalledWith(
        'http://x',
        expect.objectContaining({
          id: 'reviewer',
          version: '1.0.0',
          objective: 'draft objective',
          model: { provider: 'openai', model: 'gpt-4o-mini', params: {} },
        }),
        '',
      ),
    )
    expect(onWorkerRefChange).toHaveBeenCalledWith('reviewer@1.0.0')
  })

  it('says what each group of settings is set to before it is opened (REQ-UI-38)', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      {
        ...demoWorker('1.0.0'),
        contract: {
          ...demoWorker('1.0.0').contract,
          outputSchema: {
            type: 'object',
            properties: { score: { type: 'number' }, verdict: { type: 'string' } },
          },
        },
      },
    ])
    render(
      <WorkerEditor workerRef="reviewer@1.0.0" dir="" serverUrl="http://x" unsavedKey="x" onWorkerRefChange={() => {}} />,
    )
    await screen.findByDisplayValue('review code')
    const line = (name: string) => screen.getByText(name, { selector: 'summary > strong' }).parentElement!
    expect(line('Model')).toHaveTextContent('gpt-4o-mini')
    expect(line('Rules')).toHaveTextContent('1 rule')
    expect(line('Answer')).toHaveTextContent('score, verdict')
    expect(line('Success criteria')).toHaveTextContent('None')
    expect(line('Retries')).toHaveTextContent('Up to 2')
    expect(screen.getByLabelText('Instructions')).toBeVisible()
    expect(screen.getByLabelText('Rules 1')).not.toBeVisible()
    fireEvent.click(line('Rules'))
    expect(screen.getByLabelText('Rules 1')).toBeVisible()
  })

  it('starts a new Worker without a model and saves only once one is chosen', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([])
    render(
      <WorkerEditor
        workerRef="fresh@1.0.0"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={() => {}}
      />,
    )

    // What is missing says so on its line, and starts open.
    expect(await screen.findByText('Choose a model')).toBeVisible()
    expect(screen.getByLabelText('Model provider')).toBeVisible()
    expect(screen.getByLabelText('Model provider')).toHaveValue('')
    expect(screen.getByLabelText('Model')).toHaveValue('')
    expect(screen.getByLabelText('Model')).toBeDisabled()
    expect(
      screen.getByRole('button', { name: /save step/i }),
    ).toBeDisabled()

    await pickProvider('anthropic')
    expect(screen.getByLabelText('Model')).toHaveValue('claude-sonnet-4-5')
    expect(
      screen.getByRole('button', { name: /save step/i }),
    ).toBeEnabled()
    expect(screen.queryByText('Choose a model')).toBe(null)
    expect(screen.getByLabelText('Model provider')).toBeVisible()
  })

  it('offers a local model connection with the models its server lists (REQ-UI-33)', async () => {
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({
      connections: [
        {
          id: 'local',
          label: 'Local model',
          kind: 'model-provider',
          type: 'openai-compatible',
          baseUrl: 'http://127.0.0.1:8080/v1',
        },
      ],
    })
    const modelsSpy = vi
      .spyOn(liveClient, 'fetchConnectionModels')
      .mockResolvedValue(['mlx-community/Qwen3-4B-4bit'])
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0'),
    ])
    const saveWorkerSpy = vi
      .spyOn(liveClient, 'saveWorker')
      .mockResolvedValue(demoWorker('1.0.1'))
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.0"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={() => {}}
      />,
    )
    await waitFor(() =>
      expect(modelsSpy).toHaveBeenCalledWith('http://x', 'local'),
    )
    await screen.findByDisplayValue('review code')
    expect(
      screen.getByRole('option', { name: 'Local model' }),
    ).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Model provider'), {
      target: { value: 'local' },
    })
    expect(screen.getByLabelText('Model')).toHaveValue(
      'mlx-community/Qwen3-4B-4bit',
    )
    expect(screen.getByText('1 model listed.')).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'gpt-4o-mini' })).toBe(null)

    fireEvent.click(
      screen.getByRole('button', { name: 'Save step' }),
    )
    await waitFor(() =>
      expect(saveWorkerSpy).toHaveBeenCalledWith(
        'http://x',
        expect.objectContaining({
          model: { provider: 'local', model: 'mlx-community/Qwen3-4B-4bit' },
        }),
        '',
      ),
    )
  })

  it('points to Settings without a local connection and lists it once Settings are saved', async () => {
    const settingsSpy = vi
      .spyOn(liveClient, 'fetchSettings')
      .mockResolvedValue({})
    vi.spyOn(liveClient, 'fetchConnectionModels').mockResolvedValue([
      'mlx-community/Qwen3-4B-4bit',
    ])
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0'),
    ])
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.0"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={() => {}}
      />,
    )

    expect(await screen.findByText(/For a custom server/)).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Local model' })).toBe(null)

    settingsSpy.mockResolvedValue({
      connections: [
        {
          id: 'local',
          label: 'Local model',
          kind: 'model-provider',
          type: 'openai-compatible',
          baseUrl: 'http://host.docker.internal:8080/v1',
        },
      ],
    })
    act(() => useLive.getState().settingsSaved())

    expect(
      await screen.findByRole('option', { name: 'Local model' }),
    ).toBeInTheDocument()
    expect(screen.queryByText(/For a custom server/)).toBe(null)
  })

  it('shows what the last version changed, when nothing is being edited', async () => {
    const before = demoWorker('1.0.0')
    const after = demoWorker('1.0.1')
    after.contract = { ...after.contract, successCriteria: ['Every issue cites a line.'] }
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([before, after])
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.1"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={() => {}}
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'What changed' }))
    const dialog = screen.getByRole('dialog', { name: 'What changed in version 1.0.1' })
    expect(dialog).toHaveTextContent('Compared with version 1.0.0')
    expect(dialog).toHaveTextContent('Every issue cites a line.')
  })

  it('shows an objective snippet next to each version in the picker (M2.3)', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0', 'old'),
      demoWorker('1.0.1', 'new'),
    ])
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.1"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={() => {}}
      />,
    )

    expect(
      await screen.findByRole('option', { name: '1.0.0 — old' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('option', { name: 'Version 1.0.1' }),
    ).toBeInTheDocument()
  })

  it('names the exact version Save will create, and only once something changed (M2.3)', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0'),
    ])
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.0"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={() => {}}
      />,
    )
    await waitFor(() =>
      expect(screen.getByDisplayValue('review code')).toBeInTheDocument(),
    )

    // Nothing edited yet: no version to promise, and nothing to save.
    expect(screen.queryByText(/Not saved yet/)).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Save step' }),
    ).toBeDisabled()

    fireEvent.change(screen.getByLabelText('Instructions'), {
      target: { value: 'review code strictly' },
    })
    expect(screen.getByText(/Saving makes version 1.0.1/)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Save step' }),
    ).toBeEnabled()
  })

  it('shows informational envelope validation issues without blocking save (M2.3)', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0'),
    ])
    const saveWorkerSpy = vi
      .spyOn(liveClient, 'saveWorker')
      .mockResolvedValue(demoWorker('1.0.1'))
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.0"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={() => {}}
      />,
    )
    await waitFor(() =>
      expect(screen.getByDisplayValue('review code')).toBeInTheDocument(),
    )

    // contract.schema.json requires maxRetries >= 0 — a negative value is a
    // real ajv envelope violation the worker schema itself can catch.
    fireEvent.change(screen.getByLabelText('Max retries'), {
      target: { value: '-1' },
    })

    expect(
      await screen.findByText(/1 validation issue/, {}, { timeout: 2000 }),
    ).toBeInTheDocument()

    // Save is still allowed — the server is the enforcement gate, not the client.
    fireEvent.click(
      screen.getByRole('button', { name: 'Save step' }),
    )
    await waitFor(() => expect(saveWorkerSpy).toHaveBeenCalled())
  })

  it('edits long text through the expand modal without rewriting other fields (M2.10)', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0'),
    ])
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.0"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={() => {}}
      />,
    )
    await waitFor(() =>
      expect(screen.getByDisplayValue('review code')).toBeInTheDocument(),
    )

    fireEvent.click(screen.getAllByRole('button', { name: 'Expand Instructions' })[0])
    const editors = await screen.findAllByDisplayValue('review code')
    const editor = editors[editors.length - 1]
    fireEvent.change(editor, { target: { value: 'review code\n\n## Notes' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))

    expect(screen.getByLabelText('Instructions')).toHaveValue(
      'review code\n\n## Notes',
    )
    expect(screen.getByLabelText('Answer as JSON Schema')).toHaveValue(
      '{\n  "type": "object"\n}',
    )
  })

  it('fills a long text from a Markdown file, which counts only once applied', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0'),
    ])
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.0"
        dir=""
        serverUrl="http://x" unsavedKey="x"
        onWorkerRefChange={() => {}}
      />,
    )
    await screen.findByDisplayValue('review code')
    fireEvent.click(screen.getByRole('button', { name: 'Expand Instructions' }))
    fireEvent.change(screen.getByLabelText('Markdown file for Instructions'), {
      target: { files: [new File(['# From a file'], 'steps.md')] },
    })
    expect(await screen.findByDisplayValue('# From a file')).toBeInTheDocument()
    expect(screen.getByDisplayValue('review code')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(screen.getByLabelText('Instructions')).toHaveValue('# From a file')
  })
})

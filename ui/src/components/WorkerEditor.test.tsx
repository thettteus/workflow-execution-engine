import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as liveClient from '../liveClient'
import { useLive } from '../liveStore'
import type { Worker } from '../core/model'
import { unsavedSteps } from '../workerModels'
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

describe('WorkerEditor', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    unsavedSteps.clear()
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
        serverUrl="http://x"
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
        serverUrl="http://x"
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
        serverUrl="http://x"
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
      <WorkerEditor workerRef="reviewer@1.0.0" dir="" serverUrl="http://x" onWorkerRefChange={vi.fn()} />
    )
    const { unmount } = render(editor)
    const rules = await screen.findByLabelText('Rules')
    fireEvent.change(rules, { target: { value: 'be terse\n' } })
    expect(rules).toHaveValue('be terse\n')
    fireEvent.change(rules, { target: { value: 'be terse\nbe kind' } })
    unmount()

    render(editor)
    expect(await screen.findByLabelText('Rules')).toHaveValue('be terse\nbe kind')
    expect(screen.getByRole('button', { name: 'Save as new version' })).toBeEnabled()
  })

  it('switching the version select re-points the node and loads that version into the form', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0', 'old'),
      demoWorker('1.0.1', 'new'),
    ])
    const onWorkerRefChange = vi.fn()
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.1"
        dir=""
        serverUrl="http://x"
        onWorkerRefChange={onWorkerRefChange}
      />,
    )
    await waitFor(() =>
      expect(screen.getByDisplayValue('new')).toBeInTheDocument(),
    )

    fireEvent.change(screen.getByLabelText('Step version'), {
      target: { value: '1.0.0' },
    })
    expect(onWorkerRefChange).toHaveBeenCalledWith('reviewer@1.0.0')
    expect(screen.getByDisplayValue('old')).toBeInTheDocument()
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
        serverUrl="http://x"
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
      screen.getByRole('button', { name: /save as new version/i }),
    )

    await waitFor(() =>
      expect(screen.getByText('saved as v1.0.1')).toBeInTheDocument(),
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
        serverUrl="http://x"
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
      screen.getByRole('button', { name: /save as new version/i }),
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
        serverUrl="http://x"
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
        serverUrl="http://x"
        onWorkerRefChange={() => {}}
      />,
    )
    await waitFor(() =>
      expect(screen.getByDisplayValue('review code')).toBeInTheDocument(),
    )

    // maxRetries is 2: two tiers are reachable, a third is not.
    for (let i = 0; i < 3; i++) {
      fireEvent.click(screen.getByRole('button', { name: 'Add tier' }))
    }
    await waitFor(() =>
      expect(
        screen.getByText(/cascade has 3 tiers but max retries is 2/),
      ).toBeInTheDocument(),
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'remove cascade tier 3' }),
    )
    fireEvent.change(screen.getByLabelText('cascade tier 2 model'), {
      target: { value: 'gpt-4.1' },
    })
    await waitFor(() =>
      expect(screen.queryByText(/cascade has/)).not.toBeInTheDocument(),
    )
    fireEvent.click(
      screen.getByRole('button', { name: /save as new version/i }),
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
        serverUrl="http://x"
        onWorkerRefChange={() => {}}
      />,
    )
    await waitFor(() =>
      expect(screen.getByDisplayValue('review code')).toBeInTheDocument(),
    )

    fireEvent.change(screen.getByLabelText('Model provider'), {
      target: { value: 'kimi' },
    })

    expect(screen.getByLabelText('Model')).toHaveValue('kimi-k2.6')
    expect(screen.queryByRole('option', { name: 'gpt-4o-mini' })).toBe(null)

    fireEvent.click(
      screen.getByRole('button', { name: /save as new version/i }),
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
        serverUrl="http://x"
        onWorkerRefChange={() => {}}
      />,
    )
    await waitFor(() =>
      expect(screen.getByDisplayValue('review code')).toBeInTheDocument(),
    )

    const schemaBox = screen.getByLabelText('Answer as JSON Schema')
    fireEvent.change(schemaBox, { target: { value: '{not valid json' } })
    fireEvent.click(
      screen.getByRole('button', { name: /save as new version/i }),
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
        serverUrl="http://x"
        onWorkerRefChange={onWorkerRefChange}
      />,
    )

    expect(
      await screen.findByText(/could not be read, so the form starts empty/),
    ).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Instructions'), {
      target: { value: 'draft objective' },
    })
    fireEvent.change(screen.getByLabelText('Model provider'), {
      target: { value: 'openai' },
    })
    fireEvent.click(
      screen.getByRole('button', { name: /save as new version/i }),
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

  it('starts a new Worker without a model and saves only once one is chosen', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([])
    render(
      <WorkerEditor
        workerRef="fresh@1.0.0"
        dir=""
        serverUrl="http://x"
        onWorkerRefChange={() => {}}
      />,
    )

    expect(
      await screen.findByText(/Choose a provider and model/),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Model provider')).toHaveValue('')
    expect(screen.getByLabelText('Model')).toHaveValue('')
    expect(screen.getByLabelText('Model')).toBeDisabled()
    expect(
      screen.getByRole('button', { name: /save step/i }),
    ).toBeDisabled()

    fireEvent.change(screen.getByLabelText('Model provider'), {
      target: { value: 'anthropic' },
    })
    expect(screen.getByLabelText('Model')).toHaveValue('claude-sonnet-4-5')
    expect(
      screen.getByRole('button', { name: /save step/i }),
    ).toBeEnabled()
    expect(screen.queryByText(/Choose a provider and model/)).toBe(null)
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
        serverUrl="http://x"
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
      screen.getByRole('button', { name: /save as new version/i }),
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
        serverUrl="http://x"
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

  it('shows an objective snippet next to each version in the picker (M2.3)', async () => {
    vi.spyOn(liveClient, 'fetchWorkerVersions').mockResolvedValue([
      demoWorker('1.0.0', 'old'),
      demoWorker('1.0.1', 'new'),
    ])
    render(
      <WorkerEditor
        workerRef="reviewer@1.0.1"
        dir=""
        serverUrl="http://x"
        onWorkerRefChange={() => {}}
      />,
    )

    expect(
      await screen.findByRole('option', { name: '1.0.0 — old' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('option', { name: '1.0.1 — new' }),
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
        serverUrl="http://x"
        onWorkerRefChange={() => {}}
      />,
    )
    await waitFor(() =>
      expect(screen.getByDisplayValue('review code')).toBeInTheDocument(),
    )

    // Nothing edited yet: no version to promise, and nothing to save.
    expect(screen.queryByText(/Not saved yet/)).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /save as new version/i }),
    ).toBeDisabled()

    fireEvent.change(screen.getByLabelText('Instructions'), {
      target: { value: 'review code strictly' },
    })
    expect(screen.getByText('reviewer@1.0.1')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /save as new version/i }),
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
        serverUrl="http://x"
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
      screen.getByRole('button', { name: /save as new version/i }),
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
        serverUrl="http://x"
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
})

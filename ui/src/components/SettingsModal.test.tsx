import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Connection } from '../core/audit'
import * as liveClient from '../liveClient'
import { useLive } from '../liveStore'
import { SettingsModal } from './SettingsModal'

describe('SettingsModal', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    // A real wee serve may listen on the default address; never ask it.
    vi.spyOn(liveClient, 'fetchLocalModels').mockResolvedValue([])
    useLive.setState({ serverUrl: 'http://127.0.0.1:7676' })
  })

  it('renders nothing when closed', () => {
    render(<SettingsModal open={false} onOpenChange={() => {}} />)
    expect(screen.queryByText('Settings')).not.toBeInTheDocument()
  })

  it('saves connection edits when Settings closes', async () => {
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({})
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    const save = vi.spyOn(liveClient, 'saveSettings').mockImplementation(async (_server, settings) => settings)
    const close = vi.fn()
    render(<SettingsModal open onOpenChange={close} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save settings' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Add OpenAI' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(close).toHaveBeenCalledWith(false))
    expect(save).toHaveBeenCalledWith(expect.any(String), {
      connections: [expect.objectContaining({ id: 'openai' })],
    })
  })

  it.each(['Save settings', 'Close'])('saves a typed key with %s, and says when it could not', async (button) => {
    const connections: Connection[] = [{ id: 'openai', label: 'OpenAI', kind: 'model-provider', type: 'openai', secretEnv: 'OPENAI_API_KEY' }]
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({ OPENAI_API_KEY: false })
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({ connections })
    vi.spyOn(liveClient, 'saveSettings').mockImplementation(async (_server, settings) => settings)
    const setSecret = vi.spyOn(liveClient, 'setSecret').mockRejectedValueOnce(new Error('offline')).mockResolvedValue()
    const close = vi.fn()
    render(<SettingsModal open onOpenChange={close} />)
    const key = await screen.findByLabelText('OpenAI secret')
    fireEvent.change(key, { target: { value: ' sk-typed ' } })

    fireEvent.click(screen.getByRole('button', { name: button }))
    expect(await screen.findByText('Save failed: the key of OpenAI was not saved.')).toBeInTheDocument()
    expect(key).toHaveValue(' sk-typed ')
    expect(close).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: button }))
    await waitFor(() => expect(key).toHaveValue(''))
    expect(setSecret).toHaveBeenLastCalledWith('http://127.0.0.1:7676', 'OPENAI_API_KEY', 'sk-typed')
    if (button === 'Close') await waitFor(() => expect(close).toHaveBeenCalledWith(false))
  })

  it('starts clean without expanded provider/env-var rows', async () => {
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({})
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    render(<SettingsModal open onOpenChange={() => {}} />)

    expect(await screen.findByText('No connections configured yet.')).toBeInTheDocument()
    expect(screen.queryByText('Runtime envs')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('OpenAI API key')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Anthropic API key')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('GitHub token')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Workspace root')).toBeInTheDocument()
    expect(screen.queryByLabelText('Connection preset')).not.toBeInTheDocument()
    const sections = screen.getByRole('navigation', { name: 'Settings sections' })
    expect(within(sections).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Model providers',
      'Change sources',
      'Run defaults',
      'Notifications',
      'WEE server',
    ])
  })

  it('saves a connection secret, then shows it as set and clears the draft input', async () => {
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({
      OPENAI_API_KEY: false,
    })
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    const setSecretSpy = vi
      .spyOn(liveClient, 'setSecret')
      .mockResolvedValue(undefined)
    const before = useLive.getState().settingsRevision
    render(<SettingsModal open onOpenChange={() => {}} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Add OpenAI' }))
    const input = await screen.findByLabelText('OpenAI secret')
    fireEvent.change(input, { target: { value: 'sk-live-example' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    // 'Saved.' is the settled signal: it is only set once setSecret has resolved
    // and the success branch ran. Waiting on it first means everything after it
    // is already true and needs no wall-clock budget of its own. Chaining three
    // separate waits here made the test flaky under a loaded full-suite run,
    // where 33 parallel jsdom files can starve a 1s budget.
    expect(await screen.findByText('Saved. Kept until the WEE server restarts.')).toBeInTheDocument()
    // The rest of the app reads the keys again.
    expect(useLive.getState().settingsRevision).toBeGreaterThan(before)
    expect(setSecretSpy).toHaveBeenCalledWith(
      'http://127.0.0.1:7676',
      'OPENAI_API_KEY',
      'sk-live-example',
    )
    expect(input).toHaveValue('')
  })

  it('accepts a raw GitHub token and saves the Authorization header value tools expect', async () => {
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({
      GITHUB_AUTH_HEADER: false,
    })
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    const setSecretSpy = vi
      .spyOn(liveClient, 'setSecret')
      .mockResolvedValue(undefined)
    render(<SettingsModal open onOpenChange={() => {}} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Change sources' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add GitHub' }))
    fireEvent.change(await screen.findByLabelText('GitHub secret'), {
      target: { value: 'github_pat_example' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(setSecretSpy).toHaveBeenCalledWith(
        'http://127.0.0.1:7676',
        'GITHUB_AUTH_HEADER',
        'Bearer github_pat_example',
      ),
    )
  })

  it('saves the workspace root as a durable non-secret default', async () => {
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({})
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    const saveSettingsSpy = vi
      .spyOn(liveClient, 'saveSettings')
      .mockImplementation(async (_url, settings) => settings)
    render(<SettingsModal open onOpenChange={() => {}} />)

    fireEvent.change(await screen.findByLabelText('Workspace root'), {
      target: { value: '/tmp/bitcoin' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }))

    await waitFor(() =>
      expect(saveSettingsSpy.mock.calls.at(-1)?.[1]).toMatchObject({
        workspaceRoot: '/tmp/bitcoin',
      }),
    )
  })

  it('clears a set secret', async () => {
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({
      OPENAI_API_KEY: true,
    })
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({
      connections: [
        {
          id: 'openai',
          label: 'OpenAI',
          kind: 'model-provider',
          type: 'openai',
          secretEnv: 'OPENAI_API_KEY',
        },
      ],
    })
    const unsetSecretSpy = vi
      .spyOn(liveClient, 'unsetSecret')
      .mockResolvedValue(undefined)
    render(<SettingsModal open onOpenChange={() => {}} />)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Clear' })).toBeEnabled(),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))

    // Same settled-signal rule as the save case above. Waiting on the disabled
    // state was additionally ambiguous: Clear is disabled mid-flight too (while
    // `busy` is set), so that wait could pass on the in-progress state rather
    // than the finished one.
    expect(await screen.findByText('Cleared.')).toBeInTheDocument()
    expect(unsetSecretSpy).toHaveBeenCalledWith(
      'http://127.0.0.1:7676',
      'OPENAI_API_KEY',
    )
    expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled()
  })

  it('shows a load error instead of a blank panel', async () => {
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockRejectedValue(
      new Error('boom'),
    )
    vi.spyOn(liveClient, 'fetchSettings').mockRejectedValue(
      new Error('unreachable'),
    )
    render(<SettingsModal open onOpenChange={() => {}} />)
    expect(await screen.findByText('boom')).toBeInTheDocument()
  })

  it('closes with Escape', async () => {
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({})
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    const onOpenChange = vi.fn()
    render(<SettingsModal open onOpenChange={onOpenChange} />)

    const dialog = await screen.findByRole('dialog', { name: 'Settings' })
    fireEvent(dialog, new Event('cancel', { cancelable: true }))

    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('loads durable settings and persists edits to disk (REQ-CTRL-05)', async () => {
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({
      OPENAI_API_KEY: false,
      ANTHROPIC_API_KEY: false,
      GITHUB_AUTH_HEADER: false,
      WEE_WORKSPACE_ROOT: false,
    })
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({ cacheMode: 'on' })
    const saveSpy = vi
      .spyOn(liveClient, 'saveSettings')
      .mockResolvedValue({ cacheMode: 'on', defaultBudgetUsd: 2.5 })
    render(<SettingsModal open onOpenChange={() => {}} />)

    const budget = await screen.findByLabelText(/Default cost limit/)
    fireEvent.change(budget, { target: { value: '2.5' } })
    expect(screen.getByText('Unsaved changes.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }))
    expect(screen.getByText('Saving settings…')).toBeInTheDocument()

    await waitFor(() => expect(saveSpy).toHaveBeenCalled())
    expect(saveSpy.mock.calls[0][1]).toMatchObject({ defaultBudgetUsd: 2.5 })
    expect(await screen.findByText('Settings saved.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Saved' })).toBeInTheDocument()
  })

  it('confirms a save only when the key is saved too, and only until the next change', async () => {
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({})
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({
      connections: [
        { id: 'github', label: 'GitHub', kind: 'change-source', type: 'github', secretEnv: 'GITHUB_AUTH_HEADER' },
      ],
    })
    vi.spyOn(liveClient, 'saveSettings').mockImplementation(async (_url, settings) => settings)
    let accept = () => {}
    vi.spyOn(liveClient, 'setSecret').mockReturnValue(new Promise((resolve) => (accept = () => resolve(undefined))))
    const { rerender } = render(<SettingsModal open initialSection="sources" onOpenChange={() => {}} />)

    const key = await screen.findByLabelText('GitHub secret')
    expect(key).toHaveAttribute('autocomplete', 'new-password')
    fireEvent.change(key, { target: { value: 'github_pat_one' } })
    expect(screen.getByText('Unsaved changes.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }))
    await waitFor(() => expect(liveClient.setSecret).toHaveBeenCalled())
    expect(screen.getByText('Saving settings…')).not.toHaveAttribute('data-state')
    expect(screen.queryByText('Settings saved.')).not.toBeInTheDocument()

    accept()
    expect(await screen.findByText('Settings saved.')).toHaveAttribute('data-state', 'ok')
    fireEvent.change(key, { target: { value: 'github_pat_two' } })
    expect(screen.getByText('Unsaved changes.')).toBeInTheDocument()
    expect(screen.queryByText(/saved\./i)).not.toBeInTheDocument()

    fireEvent.change(key, { target: { value: '' } })
    expect(screen.getByText('Settings saved.')).toBeInTheDocument()
    rerender(<SettingsModal open={false} onOpenChange={() => {}} />)
    rerender(<SettingsModal open onOpenChange={() => {}} />)
    expect(screen.queryByText('Settings saved.')).not.toBeInTheDocument()
  })

  it('persists notification rules as non-secret settings', async () => {
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({})
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    const saveSpy = vi
      .spyOn(liveClient, 'saveSettings')
      .mockImplementation(async (_url, settings) => settings)
    render(<SettingsModal open onOpenChange={() => {}} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Notifications' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Browser notifications' }))
    expect(screen.queryByLabelText('Quiet hours start')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('switch', { name: 'Quiet hours' }))
    fireEvent.change(screen.getByLabelText('Quiet hours start'), {
      target: { value: '21:00' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }))

    await waitFor(() => expect(saveSpy).toHaveBeenCalled())
    expect(saveSpy.mock.calls.at(-1)?.[1].notifications).toMatchObject({
      browserEnabled: true,
      quietHours: { enabled: true, start: '21:00' },
    })
    expect(JSON.stringify(saveSpy.mock.calls.at(-1)?.[1])).not.toContain('sk-')
  })

  it('adds a keyless local model and checks which models its server serves (REQ-MODEL-06)', async () => {
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({})
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    vi.spyOn(liveClient, 'saveSettings').mockImplementation(async (_url, settings) => settings)
    const list = vi
      .spyOn(liveClient, 'fetchConnectionModels')
      .mockResolvedValue(['mlx-community/Qwen3-4B-4bit'])
    render(<SettingsModal open onOpenChange={() => {}} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Add custom server' }))
    expect(await screen.findByLabelText('local base URL')).toHaveValue('http://127.0.0.1:8080/v1')
    expect(screen.queryByLabelText('Local model secret')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Check server' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Check server' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Check server' }))
    expect(await screen.findByText(/1 model: mlx-community\/Qwen3-4B-4bit/)).toBeInTheDocument()
    expect(list).toHaveBeenCalledWith('http://127.0.0.1:7676', 'local')
  })

  it('adds provider connections from presets and keeps secret values write-only (REQ-CONN-04/05)', async () => {
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({
      OPENAI_API_KEY: false,
      ANTHROPIC_API_KEY: false,
      GITHUB_AUTH_HEADER: false,
      WEE_WORKSPACE_ROOT: false,
      MOONSHOT_API_KEY: false,
    })
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    const saveSettingsSpy = vi
      .spyOn(liveClient, 'saveSettings')
      .mockImplementation(async (_url, settings) => settings)
    const setSecretSpy = vi
      .spyOn(liveClient, 'setSecret')
      .mockResolvedValue(undefined)
    render(<SettingsModal open onOpenChange={() => {}} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Add Kimi / Moonshot' }))
    expect(await screen.findByLabelText('kimi label')).toHaveValue(
      'Kimi / Moonshot',
    )

    fireEvent.change(screen.getByLabelText('Kimi / Moonshot secret'), {
      target: { value: 'moonshot-secret' },
    })
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' }).at(-1)!)
    await waitFor(() =>
      expect(setSecretSpy).toHaveBeenCalledWith(
        'http://127.0.0.1:7676',
        'MOONSHOT_API_KEY',
        'moonshot-secret',
      ),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }))
    await waitFor(() => expect(saveSettingsSpy).toHaveBeenCalled())
    expect(saveSettingsSpy.mock.calls.at(-1)?.[1].connections?.[0]).toMatchObject({
      id: 'kimi',
      type: 'openai-compatible',
      secretEnv: 'MOONSHOT_API_KEY',
    })
    expect(JSON.stringify(saveSettingsSpy.mock.calls.at(-1)?.[1])).not.toContain(
      'moonshot-secret',
    )
  })

  it('shows durable settings save failures next to the button', async () => {
    vi.spyOn(liveClient, 'fetchSecretsStatus').mockResolvedValue({
      OPENAI_API_KEY: false,
      ANTHROPIC_API_KEY: false,
      GITHUB_AUTH_HEADER: false,
      WEE_WORKSPACE_ROOT: false,
    })
    vi.spyOn(liveClient, 'fetchSettings').mockResolvedValue({})
    vi.spyOn(liveClient, 'saveSettings').mockRejectedValue(
      new Error('disk is read-only'),
    )
    render(<SettingsModal open onOpenChange={() => {}} />)

    const saveButton = screen.getByRole('button', { name: 'Save settings' })
    await waitFor(() => expect(saveButton).toBeEnabled())
    fireEvent.click(saveButton)

    expect(
      await screen.findByText('Save failed: disk is read-only'),
    ).toBeInTheDocument()
  })
})

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Worker, Workflow } from '../core/model'
import * as liveClient from '../liveClient'
import { VersionHistory } from './VersionHistory'

const hash = (c: string) => c.repeat(64)
const workflow = (worker: string) =>
  ({ id: 'wf', version: '1.0.0', nodes: [{ id: 'review', worker }], edges: [] }) as unknown as Workflow
const worker = (version: string, objective: string) =>
  ({ id: 'reviewer', version, objective }) as Worker

function open(later: object[] = []) {
  vi.spyOn(liveClient, 'fetchLibraryWorkflow').mockResolvedValue({
    workflow: workflow('reviewer@1.0.1'),
    entry: {
      id: 'wf',
      path: 'saved/wf/workflow.yaml',
      versions: [
        { hash: hash('a'), version: '1.0.0', savedAt: '2026-12-01T10:00:00Z' },
        { hash: hash('b'), version: '1.0.0', savedAt: '2026-12-02T10:00:00Z', ai: { request: 'Shorter answers.\nPlease.', summary: 'It reads the diff.', model: 'gpt-4.1' } },
        ...later,
      ],
    } as never,
  })
  vi.spyOn(liveClient, 'fetchLibraryVersion').mockImplementation(async (_, __, h) =>
    workflow(h === hash('a') ? 'reviewer@1.0.0' : 'reviewer@1.0.1'),
  )
  const versions = vi
    .spyOn(liveClient, 'fetchWorkerVersions')
    .mockResolvedValue([worker('1.0.0', 'Review the code.'), worker('1.0.1', 'Review the diff.')])
  render(<VersionHistory libraryId="wf" name="Demo" onClose={() => {}} />)
  return versions
}

afterEach(() => vi.restoreAllMocks())

describe('VersionHistory', () => {
  it('lists versions newest first and shows what each changed, AI steps included', async () => {
    const versions = open()
    expect(await screen.findByText('reviewer.worker.yaml')).toBeInTheDocument()
    expect(screen.getByText('workflow.yaml')).toBeInTheDocument()
    expect(versions).toHaveBeenCalledWith(expect.anything(), 'reviewer', 'saved/wf')
    const rows = screen.getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent(/^Shorter answers.*bbbbbbbCurrent$/)
    expect(rows[1]).toHaveTextContent(/^First version.*aaaaaaa$/)

    // The first version has nothing before it: all of it is new.
    fireEvent.click(screen.getByRole('button', { name: /aaaaaaa/ }))
    expect(await screen.findAllByText('New')).toHaveLength(2)
  })

  it('shows what AI changed and why, and goes back to a version (REQ-UI-54)', async () => {
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'By AI' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByText('It reads the diff.')).toBeInTheDocument()
    expect(screen.getByText('By AI · gpt-4.1')).toBeInTheDocument()
    // The current one has nowhere to go back to.
    expect(screen.queryByRole('button', { name: 'Go back to this version' })).not.toBeInTheDocument()

    const restore = vi.spyOn(liveClient, 'restoreLibraryVersion').mockRejectedValueOnce(new Error('saved again since'))
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    fireEvent.click(screen.getByRole('button', { name: /aaaaaaa/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Go back to this version' }))
    expect(await screen.findByText('Nothing changed: saved again since')).toBeInTheDocument()
    restore.mockResolvedValue({} as never)
    fireEvent.click(screen.getByRole('button', { name: 'Go back to this version' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /bbbbbbb/ })).toHaveAttribute('aria-pressed', 'true'))
    expect(restore).toHaveBeenLastCalledWith(expect.anything(), 'wf', hash('a'), hash('b'))
  })

  it('names the version it went back to, also after going back twice (REQ-CTRL-12)', async () => {
    const back = { version: '1.0.0', restored: true, savedAt: '2026-12-03T10:00:00Z' }
    open([{ ...back, hash: hash('a') }, { ...back, hash: hash('b') }, { ...back, hash: hash('a') }])
    await screen.findByText('workflow.yaml')
    const rows = screen.getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent(/^Went back to “First version”/)
    expect(rows[1]).toHaveTextContent(/^Went back to “Shorter answers.”/)
    expect(rows[2]).toHaveTextContent(/^Went back to “First version”/)
  })

  it('says when a version cannot be read', async () => {
    open()
    vi.spyOn(liveClient, 'fetchLibraryVersion').mockRejectedValue(new Error('unknown version'))
    fireEvent.click(await screen.findByRole('button', { name: /aaaaaaa/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('unknown version')
  })
})

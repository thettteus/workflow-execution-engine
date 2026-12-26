import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Worker, Workflow } from '../core/model'
import * as liveClient from '../liveClient'
import { VersionHistory } from './VersionHistory'

const hash = (c: string) => c.repeat(64)
const workflow = (worker: string) =>
  ({ id: 'wf', version: '1.0.0', nodes: [{ id: 'review', worker }], edges: [] }) as unknown as Workflow
const worker = (version: string, objective: string) =>
  ({ id: 'reviewer', version, objective }) as Worker

function open() {
  vi.spyOn(liveClient, 'fetchLibraryWorkflow').mockResolvedValue({
    workflow: workflow('reviewer@1.0.1'),
    entry: {
      id: 'wf',
      path: 'saved/wf/workflow.yaml',
      versions: [
        { hash: hash('a'), version: '1.0.0', savedAt: '2026-12-01T10:00:00Z' },
        { hash: hash('b'), version: '1.0.0', savedAt: '2026-12-02T10:00:00Z' },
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
    expect(rows[0]).toHaveTextContent('bbbbbbb 1.0.0Current')
    expect(rows[1]).toHaveTextContent('aaaaaaa 1.0.0')

    // The first version has nothing before it: all of it is new.
    fireEvent.click(screen.getByRole('button', { name: /aaaaaaa/ }))
    expect(await screen.findAllByText('New')).toHaveLength(2)
  })

  it('says when a version cannot be read', async () => {
    open()
    vi.spyOn(liveClient, 'fetchLibraryVersion').mockRejectedValue(new Error('unknown version'))
    fireEvent.click(await screen.findByRole('button', { name: /aaaaaaa/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('unknown version')
  })
})

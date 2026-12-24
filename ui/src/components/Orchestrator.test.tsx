import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

import type { BranchWatch, LibraryEntry } from '../core/audit'
import * as client from '../liveClient'
import { useWorkspace } from '../store'
import { Orchestrator } from './Orchestrator'
import type { SettingsPane } from './SettingsModal'

const entry = {
  id: 'review',
  name: 'Review',
  workflowId: 'review',
  version: '1.0.0',
  hash: 'h',
  path: 'workflows/review/workflow.yaml',
  updatedAt: '2026-12-23T10:00:00Z',
  createdAt: '2026-12-23T10:00:00Z',
} as LibraryEntry

let saved: LibraryEntry[]

beforeEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  saved = [entry]
  vi.spyOn(client, 'fetchLibrary').mockImplementation(async () => saved)
  vi.spyOn(client, 'fetchSettings').mockResolvedValue({})
  vi.spyOn(client, 'fetchLocalModels').mockResolvedValue([])
  vi.spyOn(client, 'fetchExecutions').mockResolvedValue([])
  vi.spyOn(client, 'fetchWatches').mockResolvedValue([])
  useWorkspace.setState({ documents: [], activeDocumentId: null })
})

async function choose(action: string) {
  show()
  fireEvent.click(
    await screen.findByRole('button', { name: 'More actions for Review' }),
  )
  fireEvent.click(screen.getByRole('menuitem', { name: action }))
}

function show(onOpenSettings: (section: SettingsPane) => void = () => {}) {
  render(
    <Orchestrator
      onBrowse={() => {}}
      onOpenWorkflow={async () => {}}
      onOpenRun={async () => true}
      onOpenSettings={onOpenSettings}
      onOpenWatches={() => {}}
      onOpenDrafts={() => {}}
    />,
  )
}

it('opens Settings on the part that was picked', async () => {
  const open = vi.fn()
  show(open)
  for (const [name, section] of [
    [/^Model providers/, 'models'],
    [/^Change sources/, 'sources'],
    [/^Run defaults/, 'run'],
    [/^WEE server/, 'server'],
  ] as const) {
    fireEvent.click(await screen.findByRole('button', { name }))
    expect(open).toHaveBeenLastCalledWith(section)
  }
})

it('duplicates a saved workflow and lists the copy', async () => {
  const duplicate = vi
    .spyOn(client, 'duplicateLibraryWorkflow')
    .mockImplementation(async (_server, _id, name) => {
      const copy = { ...entry, id: 'review-copy', name }
      saved = [copy, entry]
      return copy
    })
  await choose('Duplicate')
  expect(
    await screen.findByRole('heading', { name: 'Review copy' }),
  ).toBeInTheDocument()
  expect(duplicate).toHaveBeenCalledOnce()
})

it('deletes a workflow only after a confirmation that names the watches using it, and closes its tab', async () => {
  vi.mocked(client.fetchWatches).mockResolvedValue([
    { id: 'w', workflow: 'review' } as BranchWatch,
    { id: 'x', workflow: 'other' } as BranchWatch,
  ])
  const remove = vi
    .spyOn(client, 'deleteLibraryWorkflow')
    .mockImplementation(async () => {
      saved = []
    })
  useWorkspace.getState().importText(
    JSON.stringify({ id: 'review', version: '1.0.0', nodes: [], edges: [] }),
    'json',
    entry.path,
    entry,
  )
  expect(useWorkspace.getState().documents).toHaveLength(1)

  await choose('Delete')
  const ask = () => screen.findByRole('dialog', { name: 'Delete “Review”?' })
  const asking = await ask()
  expect(asking).toHaveTextContent(/A GitHub watch uses it/)
  fireEvent.click(within(asking).getByRole('button', { name: 'Cancel' }))
  expect(asking).not.toBeInTheDocument()
  expect(remove).not.toHaveBeenCalled()

  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Open Review' }),
    ).toBeEnabled(),
  )
  fireEvent.click(
    screen.getByRole('button', { name: 'More actions for Review' }),
  )
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
  fireEvent.click(within(await ask()).getByRole('button', { name: 'Delete workflow' }))
  expect(await screen.findByText('Add your first workflow')).toBeInTheDocument()
  expect(remove).toHaveBeenCalledExactlyOnceWith(expect.any(String), 'review')
  expect(useWorkspace.getState().documents).toHaveLength(0)
})

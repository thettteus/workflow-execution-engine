import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'

import { useWorkspace } from '../store'
import { WorkspaceTabs } from './WorkspaceTabs'

it('asks before it closes a workflow with unsaved edits', async () => {
  useWorkspace.setState({ documents: [], activeDocumentId: null })
  useWorkspace.getState().newDocument()
  useWorkspace.setState((s) => ({
    documents: s.documents.map((doc) => ({ ...doc, dirty: true })),
  }))
  render(
    <WorkspaceTabs runShown={false} onOpenWorkflow={() => {}} onOpenRun={() => {}} />,
  )
  const close = () => fireEvent.click(screen.getByTitle('Close document'))

  close()
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
  expect(useWorkspace.getState().documents).toHaveLength(1)

  close()
  fireEvent.click(await screen.findByRole('button', { name: 'Discard and close' }))
  expect(useWorkspace.getState().documents).toHaveLength(0)
})

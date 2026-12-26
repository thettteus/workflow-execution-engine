import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'

import { useAssistant } from '../assistantStore'
import { emptyLive } from '../core/live'
import { useLive } from '../liveStore'
import { editSession } from '../sessions'
import { useWorkspace } from '../store'
import { WorkspaceTabs } from './WorkspaceTabs'

it('asks before it closes a workflow with unsaved edits', async () => {
  useWorkspace.setState({ documents: [], activeDocumentId: null })
  useWorkspace.getState().newDocument()
  useWorkspace.setState((s) => ({
    documents: s.documents.map((doc) => ({ ...doc, dirty: true })),
  }))
  render(<WorkspaceTabs />)
  const close = () => fireEvent.click(screen.getByTitle('Close document'))

  close()
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
  expect(useWorkspace.getState().documents).toHaveLength(1)

  close()
  fireEvent.click(await screen.findByRole('button', { name: 'Discard and close' }))
  expect(useWorkspace.getState().documents).toHaveLength(0)
})

it('asks before it closes a workflow whose run goes on (REQ-UI-09)', async () => {
  useWorkspace.setState({ documents: [], activeDocumentId: null })
  useWorkspace.getState().newDocument()
  const { id } = useWorkspace.getState().documents[0]
  useLive.setState({
    tabs: [{ id: 'run-1', label: '', live: { ...emptyLive(), state: 'running' }, connected: true, error: null, stop: null, audit: null, lastEventAt: null }],
  })
  editSession({ run: 'run-1' }, id)
  render(<WorkspaceTabs />)
  fireEvent.click(screen.getByTitle('Close document'))
  expect(await screen.findByText('Its run goes on. The Orchestrator still shows it.')).toBeInTheDocument()
  expect(useWorkspace.getState().documents).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Close workflow' }))
  expect(useWorkspace.getState().documents).toHaveLength(0)
})

it('says on each tab how its run stands and what AI does to it', () => {
  const doc = (id: string) => ({ id, label: id, libraryId: id, meta: { id }, nodes: [], edges: [], fileName: null, dirty: false })
  useWorkspace.setState({ documents: [doc('review'), doc('triage')] as never, activeDocumentId: 'triage' })
  useLive.setState({
    tabs: [{ id: 'run-1', label: '', live: { ...emptyLive(), state: 'paused' }, connected: false, error: null, stop: null, audit: null, lastEventAt: null }],
  })
  editSession({ run: 'run-1' }, 'review')
  const server = useLive.getState().serverUrl
  useAssistant.setState({
    conversations: [{ id: 'c', server, libraryId: 'triage', text: '', without: [], at: 0, turns: [{ id: 't', state: 'working' }] }] as never,
  })
  render(<WorkspaceTabs />)
  expect(screen.getByRole('button', { name: /^Review.*Run: waiting for review/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /^Triage.*AI is writing/ })).toBeInTheDocument()
})

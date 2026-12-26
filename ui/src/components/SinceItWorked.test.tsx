import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Audit, ExecutionSummary } from '../core/audit'
import * as liveClient from '../liveClient'
import { useLive } from '../liveStore'
import { SinceItWorked } from './SinceItWorked'

const original = useLive.getState().loadHistorical
const audit = (executionId: string, prUrl: string) =>
  ({ executionId, workflow: { id: 'wf', nodes: [] }, workers: {}, inputs: { prUrl } }) as unknown as Audit
const run = (id: string, state: string, day: number) =>
  ({ id, state, workflow: 'wf', startedAt: `2026-12-0${day}T10:00:00Z` }) as ExecutionSummary

function open(worked: Audit | null) {
  vi.spyOn(liveClient, 'fetchExecutions').mockResolvedValue([
    run('failed', 'failed', 2),
    ...(worked ? [run('worked', 'succeeded', 1)] : []),
  ])
  const read = vi.spyOn(liveClient, 'fetchAudit').mockResolvedValue(worked!)
  const loadHistorical = vi.fn(async () => undefined)
  useLive.setState({ loadHistorical })
  const { container } = render(<SinceItWorked audit={audit('failed', 'two')} />)
  return { container, read, loadHistorical }
}

afterEach(() => {
  vi.restoreAllMocks()
  useLive.setState({ loadHistorical: original })
})

describe('SinceItWorked', () => {
  it('shows what is different, and opens the run that worked', async () => {
    const { loadHistorical } = open(audit('worked', 'one'))
    expect(await screen.findByText('Changed since it last worked')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'See changes' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Changed since it last worked' }))
    expect(dialog.getByText('inputs.yaml')).toBeInTheDocument()
    fireEvent.click(dialog.getByRole('button', { name: 'Open the run that worked' }))
    expect(loadHistorical).toHaveBeenCalledWith('worked', true)
  })

  it('says when nothing is different, which points somewhere else', async () => {
    open(audit('worked', 'two'))
    expect(await screen.findByText('Nothing changed since it last worked')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'See changes' })).not.toBeInTheDocument()
  })

  it('stays out of the way when the workflow never worked', async () => {
    const { container, read } = open(null)
    await waitFor(() => expect(liveClient.fetchExecutions).toHaveBeenCalled())
    await Promise.resolve()
    expect(read).not.toHaveBeenCalled()
    expect(container).toBeEmptyDOMElement()
  })
})

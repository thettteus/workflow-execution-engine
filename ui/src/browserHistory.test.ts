import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { detailOf, useWorkspaceView } from './browserHistory'
import { useKept, useKeptValues } from './kept'
import { useLive } from './liveStore'
import { showPage, useSessions } from './sessions'
import { useWorkspace } from './store'

const doc = (id: string) => ({ id, label: id, meta: { id }, nodes: [], edges: [] })

beforeEach(() => {
  useSessions.setState({ byDocument: {}, page: undefined, pages: [] })
  useWorkspace.setState({
    documents: [doc('one'), doc('two')] as never,
    activeDocumentId: 'one',
  })
})

const mount = () =>
  renderHook(() => ({
    place: useWorkspaceView(),
    detail: useKept<string>(detailOf('evaluations'), 'list'),
  }))

/** The browser's button: it changes the state first, then says so. */
const pop = (state: unknown) =>
  act(async () => {
    window.history.replaceState(state, '')
    window.dispatchEvent(new PopStateEvent('popstate', { state }))
  })

describe('the browser history', () => {
  it('has one entry for each place, and goes back to all of it', async () => {
    const push = vi.spyOn(window.history, 'pushState')
    const { result } = mount()
    const first = window.history.state
    expect(first).toMatchObject({ view: 'workflow', doc: 'one' })
    expect(push).not.toHaveBeenCalled()

    act(() => result.current.place[1]('evaluations'))
    act(() => result.current.detail[1]('report 7'))
    const report = window.history.state
    expect(report).toMatchObject({ view: 'evaluations', detail: 'report 7' })
    act(() => {
      result.current.place[1]('workflow')
      useWorkspace.getState().switchDocument('two')
    })
    expect(push).toHaveBeenCalledTimes(3)

    await pop(report)
    expect(result.current.place[0]).toBe('evaluations')
    expect(result.current.detail[0]).toBe('report 7')
    expect(useWorkspace.getState().activeDocumentId).toBe('one')
    await pop(first)
    expect(result.current.place[0]).toBe('workflow')
    // Going back is not somewhere new.
    expect(push).toHaveBeenCalledTimes(3)
    act(() => result.current.place[1]('docs'))
    expect(push).toHaveBeenCalledTimes(4)
  })

  it('opens where it was after a reload, without a run that is gone', async () => {
    window.history.replaceState(
      { view: 'evaluations', doc: 'one', detail: 'report 7' },
      '',
    )
    const again = mount()
    expect(again.result.current.place[0]).toBe('evaluations')
    expect(again.result.current.detail[0]).toBe('report 7')
    again.unmount()

    useKeptValues.setState({}, true)
    const loadHistorical = vi.fn(async (id: string) => {
      if (id === 'gone') throw new Error('not found')
      useLive.setState((s) => ({ tabs: [...s.tabs, { id, live: { state: 'succeeded' } } as never] }))
    })
    useLive.setState({ loadHistorical })
    window.history.replaceState({ view: 'workflow', doc: 'one', page: 'run-1' }, '')
    mount()
    await waitFor(() => expect(useSessions.getState().page).toBe('run-1'))

    act(() => showPage('run-1'))
    await pop({ view: 'workflow', doc: 'one', page: 'gone' })
    expect(useSessions.getState().page).toBeUndefined()
    expect(window.history.state.page).toBeUndefined()
  })
})

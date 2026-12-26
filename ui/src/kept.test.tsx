import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { useKept, useKeptScroll } from './kept'

function Lines({ place, follow = false }: { place: string; follow?: boolean }) {
  const [filter, setFilter] = useKept(`filter ${place}`, 'all')
  const scroll = useKeptScroll<HTMLUListElement>(place, follow)
  return (
    <>
      <button onClick={() => setFilter('errors')}>{filter}</button>
      <ul key={place} {...scroll} />
    </>
  )
}

/** The browser's layout, which jsdom does not have. */
function scrollTo(top: number, height: number) {
  const list = screen.getByRole('list')
  Object.defineProperty(list, 'scrollHeight', { configurable: true, value: height })
  Object.defineProperty(list, 'clientHeight', { configurable: true, value: 100 })
  list.scrollTop = top
  fireEvent.scroll(list)
}

it('finds each place as it was left', () => {
  const { rerender } = render(<Lines place="run 1" />)
  fireEvent.click(screen.getByRole('button', { name: 'all' }))
  scrollTo(240, 1000)
  rerender(<Lines place="run 2" />)
  expect(screen.getByRole('button')).toHaveTextContent('all')
  expect(screen.getByRole('list').scrollTop).toBe(0)
  rerender(<Lines place="run 1" />)
  expect(screen.getByRole('button')).toHaveTextContent('errors')
  expect(screen.getByRole('list').scrollTop).toBe(240)
})

it('stays at the end of a list that grows, until the person scrolls up', () => {
  const { rerender } = render(<Lines place="live" follow />)
  scrollTo(900, 1000)
  Object.defineProperty(screen.getByRole('list'), 'scrollHeight', { configurable: true, value: 1500 })
  rerender(<Lines place="live" follow />)
  expect(screen.getByRole('list').scrollTop).toBe(1400)

  scrollTo(300, 1500)
  rerender(<Lines place="live" follow />)
  expect(screen.getByRole('list').scrollTop).toBe(300)
})

it('keeps its place when the window changes size, and shows a long last part from its start', () => {
  let resized = () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback
      }
      observe() {}
      disconnect() {}
    },
  )
  function Thread() {
    return (
      <ul {...useKeptScroll<HTMLUListElement>('thread', true, true)}>
        <li />
      </ul>
    )
  }
  render(<Thread />)
  const list = screen.getByRole('list')
  Object.defineProperty(screen.getByRole('listitem'), 'offsetTop', { value: 608 })
  // Tall enough for everything, then low.
  scrollTo(0, 100)
  Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 650 })
  act(() => resized())
  expect(list.scrollTop).toBe(550)
  // Its last part grows past the window.
  Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 2000 })
  act(() => resized())
  expect(list.scrollTop).toBe(600)
  // Reading on, or going back up, is the person's own place.
  for (const place of [900, 200]) {
    scrollTo(place, 2000)
    act(() => resized())
    expect(list.scrollTop).toBe(place)
  }
  vi.unstubAllGlobals()
})

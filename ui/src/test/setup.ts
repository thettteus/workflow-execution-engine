// Registers @testing-library/jest-dom's matchers on Vitest's `expect`
// and cleans up the DOM between tests. Loaded via `test.setupFiles`.
import '@testing-library/jest-dom/vitest'
import { afterEach } from 'vitest'

import { useKeptValues } from '../kept'

// What a screen keeps for the next visit must not reach the next test.
afterEach(() => {
  useKeptValues.setState({}, true)
  window.history.replaceState(null, '')
})

// React Flow measures its container via ResizeObserver, which jsdom doesn't
// implement. A no-op stub lets components that mount the canvas render in tests.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??=
  ResizeObserverStub as unknown as typeof ResizeObserver

Element.prototype.scrollIntoView ??= function scrollIntoView() {}
Element.prototype.scrollTo ??= function scrollTo(to?: ScrollToOptions | number) {
  if (typeof to === 'object') this.scrollTop = to.top ?? this.scrollTop
}

// jsdom does not implement the native dialog top layer. Keep the open state
// representative for component tests. Browser checks cover focus and Escape.
HTMLDialogElement.prototype.showModal ??= function showModal() {
  this.setAttribute('open', '')
}
HTMLDialogElement.prototype.close ??= function close() {
  this.removeAttribute('open')
}

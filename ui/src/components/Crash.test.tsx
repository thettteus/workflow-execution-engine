import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { Crash } from './Crash'

function Broken(): never {
  throw new Error('f.servers.some is not a function')
}

it('says what happened instead of leaving a blank page', () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
  render(
    <Crash>
      <Broken />
    </Crash>,
  )
  const alert = screen.getByRole('alert')
  expect(alert).toHaveTextContent('This page stopped working')
  expect(alert).toHaveTextContent('f.servers.some is not a function')
  expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
  quiet.mockRestore()
})

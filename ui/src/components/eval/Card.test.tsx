import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { Agreement, Segments } from './Card'

const solid = (low: number) => {
  const { container, unmount } = render(
    <Agreement
      goal={0.8}
      candidates={[{ name: 'openai:mini', cases: 40, agreed: 38, low, high: 0.99 }]}
    />,
  )
  const count = container.querySelectorAll('[data-on="sure"]').length
  unmount()
  return count
}

it('reaches the line only when the low end of the interval does', () => {
  // The line at 80% sits after the 32nd of 40 ticks.
  expect(solid(0.79)).toBe(31)
  expect(solid(0.8)).toBe(32)
})

it('says the interval in words and shows no share without answers', () => {
  const { container } = render(
    <Agreement
      goal={0.8}
      candidates={[
        { name: 'openai:mini', cases: 2, agreed: 2, low: 0.34, high: 1 },
        { name: 'openai:nano', cases: 0, agreed: 0, low: 0, high: 0 },
      ]}
    />,
  )
  expect(
    screen.getByRole('img', {
      name: '100% matched. The real share is likely 34% to 100%. 80% is needed.',
    }),
  ).toBeInTheDocument()
  expect(screen.getByRole('img', { name: 'No answers to compare' })).toBeInTheDocument()
  expect(container.querySelectorAll('.eval-scale-mark')).toHaveLength(1)
})

it('fills no segment past the count when there are too many to draw one each', () => {
  const { container } = render(<Segments value={199} total={200} label="Answers received" />)
  expect(container.querySelectorAll('i')).toHaveLength(40)
  expect(container.querySelectorAll('[data-on="true"]')).toHaveLength(39)
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '199')
})

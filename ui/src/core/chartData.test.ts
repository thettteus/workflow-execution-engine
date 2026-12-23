import { expect, it } from 'vitest'
import { duration, exactMoney, foldRest, layoutFlow, money } from './chartData'

it('places every flow node on one scale, inside the chart, without overlap', () => {
  const columns = [
    [{ id: 'all', value: 30 }],
    [
      { id: 'a', value: 28 },
      { id: 'b', value: 1 },
      { id: 'c', value: 1 },
    ],
    [
      { id: 'ok', value: 20 },
      { id: 'bad', value: 10 },
    ],
  ]
  const links = [
    { from: 'all', to: 'a', key: 'a', value: 28 },
    { from: 'all', to: 'b', key: 'b', value: 1 },
    { from: 'all', to: 'c', key: 'c', value: 1 },
    { from: 'a', to: 'ok', key: 'a', value: 18 },
    { from: 'a', to: 'bad', key: 'a', value: 10 },
    { from: 'b', to: 'ok', key: 'b', value: 1 },
    { from: 'c', to: 'ok', key: 'c', value: 1 },
  ]
  const { nodes, ribbons } = layoutFlow(columns, links, 240)
  const at = (id: string) => nodes.get(id)!
  expect(at('ok').height / at('bad').height).toBeCloseTo(2)
  expect(at('all').height).toBeCloseTo(at('ok').height + at('bad').height)
  for (const column of columns)
    column.forEach(({ id }, index) => {
      expect(at(id).top).toBeGreaterThanOrEqual(0)
      expect(at(id).top + at(id).height).toBeLessThanOrEqual(240.01)
      if (index > 0)
        expect(at(id).middle - at(column[index - 1].id).middle).toBeGreaterThan(22)
    })
  expect(ribbons).toHaveLength(7)
})

it('lays out nothing when nothing was measured', () => {
  const { ribbons } = layoutFlow(
    [[{ id: 'all', value: 0 }], [{ id: 'a', value: 0 }]],
    [{ from: 'all', to: 'a', key: 'a', value: 0 }],
    200,
  )
  expect(ribbons).toEqual([])
})

it('keeps small amounts readable', () => {
  expect([money(0), money(0.004), money(1.5)]).toEqual(['$0.00', '< $0.01', '$1.50'])
  expect([exactMoney(0), exactMoney(0.0005)]).toEqual(['$0.00', '$0.0005'])
  expect([duration(400), duration(61_000)]).toEqual(['< 1s', '1m 1s'])
  expect(foldRest([['a', 3], ['b', 2], ['c', 1]], 2, 'rest')).toEqual([['a', 3], ['rest', 3]])
})

import { expect, test } from 'vite-plus/test'
import { splitSelectionRoute } from '../../lib/graph/routing/selection-route-sections'

test('splits a bent wire at both selection boundaries and preserves the bend', () => {
  const start = { x: 0, y: 20 }
  const bend = { x: 20, y: 20 }
  const end = { x: 20, y: 40 }
  const entry = { x: 10, y: 20 }
  const exit = { x: 20, y: 30 }

  expect(
    splitSelectionRoute([start, bend, end], {
      x: 30,
      y: 30,
      width: -20,
      height: -20,
    }),
  ).toEqual([
    { inside: false, points: [start, entry] },
    { inside: true, points: [entry, bend, exit] },
    { inside: false, points: [exit, end] },
  ])
})

import { describe, expect, it } from 'vite-plus/test'
import {
  repairManualRoute,
  routeHitsNodes,
  scoreFixedPaths,
  validRoute,
} from '@/services/routing-geometry'

const port = (
  x: number,
  y: number,
  direction: string,
  stubX: number,
  stubY: number,
) => ({
  point: { x, y },
  stubPoint: { x: stubX, y: stubY },
  hasStub: true,
  direction,
})
const snapshot = {
  source: port(0, 0, 'right', 20, 0),
  target: port(200, 0, 'left', 180, 0),
  points: [
    { x: 0, y: 0 },
    { x: 20, y: 0 },
    { x: 60, y: 0 },
    { x: 60, y: 100 },
    { x: 140, y: 100 },
    { x: 140, y: 0 },
    { x: 180, y: 0 },
    { x: 200, y: 0 },
  ],
}
const entry = {
  edge: { id: 'manual' },
  source: snapshot.source,
  target: snapshot.target,
}

describe('manual path repair geometry', () => {
  it.each([
    [30, 40],
    [-30, 40],
    [30, -40],
    [-30, -40],
    [0, 40],
    [40, 0],
  ])(
    'repairs one end by (%s, %s) without moving the retained middle',
    (dx, dy) => {
      const current = { ...entry, source: port(dx, dy, 'right', dx + 20, dy) }
      const path = repairManualRoute(
        current,
        snapshot,
        () => {
          throw new Error('Simple repair should suffice')
        },
        [],
      )
      expect(path).toContainEqual({ x: 60, y: 100 })
      expect(path).toContainEqual({ x: 140, y: 100 })
      expect(validRoute(path!, current, [])).toBe(true)
    },
  )

  it('recomputes each frame from the original snapshot, including return to origin', () => {
    const move = (x: number, y: number) =>
      repairManualRoute(
        { ...entry, source: port(x, y, 'right', x + 20, y) },
        snapshot,
        () => null,
        [],
      )
    move(20, 0)
    move(20, 40)
    move(0, 40)
    expect(move(0, 0)).toEqual(snapshot.points)
  })

  it('expands a repair only when the retained segment collides with a node', () => {
    const obstacle = { x: 50, y: 35, width: 20, height: 20 }
    const current = { ...entry, source: port(0, 20, 'right', 20, 20) }
    const connect = (partial: typeof entry) => {
      if (partial.source.hasStub)
        return [
          partial.source.point,
          partial.source.stubPoint,
          { x: 30, y: 20 },
          { x: 30, y: partial.target.point.y },
          partial.target.point,
        ]
      return [
        partial.source.point,
        { x: 140, y: partial.source.point.y },
        { x: 140, y: 0 },
        partial.target.stubPoint,
        partial.target.point,
      ]
    }
    const repaired = repairManualRoute(current, snapshot, connect, [obstacle])
    expect(repaired).not.toBeNull()
    expect(repaired).toContainEqual({ x: 60, y: 100 })
    expect(repaired).toContainEqual({ x: 140, y: 100 })
    expect(validRoute(repaired!, current, [obstacle])).toBe(true)
  })

  it('returns a full-edge fallback only when no local connection is available', () => {
    const current = { ...entry, source: port(80, 20, 'right', 100, 20) }
    expect(repairManualRoute(current, snapshot, () => null, [])).toBeNull()
  })

  it('allows only explicit port rays to be diagonal', () => {
    const current = { ...entry, source: port(0, 0, 'right', 14, 14) }
    const path = [
      { x: 0, y: 0 },
      { x: 14, y: 14 },
      { x: 140, y: 14 },
      { x: 140, y: 0 },
      { x: 180, y: 0 },
      { x: 200, y: 0 },
    ]
    expect(validRoute(path, current, [])).toBe(true)
    expect(
      routeHitsNodes(
        [
          { x: 0, y: 0 },
          { x: 50, y: 50 },
        ],
        [],
      ),
    ).toBe(true)
    expect(
      routeHitsNodes(
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        [{ x: 40, y: -10, width: 20, height: 20 }],
      ),
    ).toBe(true)
  })

  it('scores crossings and shared paths without treating them as hard node obstacles', () => {
    const path = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]
    expect(
      scoreFixedPaths(path, [
        {
          points: [
            { x: 50, y: -20 },
            { x: 50, y: 20 },
          ],
        },
      ]),
    ).toBeGreaterThan(0)
    expect(
      scoreFixedPaths(path, [
        {
          points: [
            { x: 20, y: 0 },
            { x: 80, y: 0 },
          ],
        },
      ]),
    ).toBeGreaterThan(0)
    expect(routeHitsNodes(path, [])).toBe(false)
  })
})

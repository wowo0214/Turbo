import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { AvoidLib } from '../index-node.js'
before(() => AvoidLib.load())

describe('fixed-route WASM', () => {
  it('pins the supplied polyline instead of routing just its endpoints', () => {
    const a = AvoidLib.getInstance()
    const router = new a.Router(a.RouterFlag.OrthogonalRouting.value)
    const p = new a.Point(0, 0),
      q = new a.Point(200, 0),
      m = new a.Point(0, 100),
      n = new a.Point(200, 100)
    const s = new a.ConnEnd(p),
      t = new a.ConnEnd(q)
    const connection = new a.ConnRef(router, s, t)
    const polygon = new a.Polygon(4)
    ;[p, m, n, q].forEach((point, i) => polygon.setPoint(i, point))
    connection.setFixedRoute(polygon)
    router.processTransaction()
    const result = connection.displayRoute()
    assert.equal(connection.hasFixedRoute(), true)
    const points = Array.from({ length: result.size() }, (_, i) => {
      const point = result.at(i)
      const value = { x: point.x, y: point.y }
      point.delete()
      return value
    })
    assert.deepEqual(points, [
      { x: 0, y: 0 },
      { x: 0, y: 100 },
      { x: 200, y: 100 },
      { x: 200, y: 0 },
    ])
    result.delete()
    polygon.delete()
    s.delete()
    t.delete()
    p.delete()
    q.delete()
    m.delete()
    n.delete()
    router.delete()
  })
})


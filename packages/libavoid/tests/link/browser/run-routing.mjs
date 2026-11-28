import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite-plus'
import { integrationConfig } from '../config.mjs'

const server = process.env.ROUTING_TEST_URL
  ? null
  : await createServer({
      ...await integrationConfig('browser'),
      clearScreen: false,
    })
await server?.listen()
const base = (
  process.env.ROUTING_TEST_URL ?? server.resolvedUrls.local[0]
).replace(/\/$/, '')
const browser = await chromium.launch({
  headless: true,
  ...(process.platform === 'win32' ? { channel: 'msedge' } : {}),
})
const errors = []
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
try {
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`${base}/tests/link/browser/routing.html`, {
    timeout: 120000,
    waitUntil: 'domcontentloaded',
  })
  await page.waitForFunction(() => window.routingFixtureReady, null, {
    timeout: 120000,
  })
  const evaluate = (fn, arg) => page.evaluate(fn, arg)
  const reset = async () => {
    await evaluate(async () => {
      const f = window.routingFixture
      f.reset()
      await f.ready()
      f.graph.cleanHistory()
    })
  }
  const state = () => evaluate(() => window.routingFixture.state())
  const vertices = (s, id = 'manual') =>
    s.cells.find((c) => c.id === id).vertices
  const drain = async () => {
    await evaluate(() => window.routingFixture.ready())
    await page.waitForTimeout(40)
  }
  async function drag(from, to) {
    const [a, b] = await evaluate(
      ([a, b]) => [
        window.routingFixture.position(...a),
        window.routingFixture.position(...b),
      ],
      [from, to],
    )
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 8 })
    await page.mouse.up()
    await drain()
  }
  async function test(name, run) {
    await reset()
    await run()
    assert.deepEqual(errors, [], 'Browser runtime errors')
    console.log(`PASS ${name}`)
  }

  await test('routing another edge preserves the manual path', async () => {
    const before = await state()
    await evaluate(async () => {
      const f = window.routingFixture
      await f.routing.routeEdge(f.graph.getCellById('auto'))
    })
    assert.deepEqual(vertices(await state()), vertices(before))
  })

  await test('node drag avoids an unchanged automatic edge in a feedback loop', async () => {
    await evaluate(async () => {
      const f = window.routingFixture
      f.graph.resetCells([])
      f.node('a', 120, 150).resize(90, 90)
      f.node('b', 850, 50).resize(90, 90)
      f.node('c', 760, 340).resize(90, 90)
      const edge = (id, source, target, vertices = []) =>
        f.graph.addEdge({
          id,
          source: { cell: source, port: 'out' },
          target: { cell: target, port: 'in' },
          vertices,
          data: { routingMode: 'auto' },
        })
      edge('forward', 'a', 'b')
      edge('fixed', 'b', 'c', [
        { x: 960, y: 95 },
        { x: 1010, y: 95 },
        { x: 1010, y: 245 },
        { x: 700, y: 245 },
        { x: 700, y: 385 },
        { x: 740, y: 385 },
      ])
      edge('back', 'c', 'a')
      await f.routing.routeNodeEdges(f.graph, [f.graph.getCellById('a')])
      f.graph.cleanHistory()
    })
    const before = await state()
    await drag([165, 195], [165, 215])
    const after = await state()
    assert.deepEqual(
      after.cells.find((c) => c.id === 'fixed'),
      before.cells.find((c) => c.id === 'fixed'),
    )
    const route = [
      { x: 850, y: 385 },
      ...vertices(after, 'back'),
      { x: 120, y: 215 },
    ]
    const fixed = [
      { x: 940, y: 95 },
      ...vertices(after, 'fixed'),
      { x: 760, y: 385 },
    ]
    const between = (v, a, b) => v > Math.min(a, b) && v < Math.max(a, b)
    for (let i = 1; i < route.length; i++) {
      for (let j = 1; j < fixed.length; j++) {
        const [a, b, c, d] = [route[i - 1], route[i], fixed[j - 1], fixed[j]]
        assert(
          !(
            a.y === b.y &&
            c.x === d.x &&
            between(c.x, a.x, b.x) &&
            between(a.y, c.y, d.y)
          ),
          'horizontal route crosses fixed edge',
        )
        assert(
          !(
            a.x === b.x &&
            c.y === d.y &&
            between(a.x, c.x, d.x) &&
            between(c.y, a.y, b.y)
          ),
          'vertical route crosses fixed edge',
        )
      }
    }
    assert.equal(after.undo, 1)
  })

  await test('vertex diagonal drag and one-step undo/redo', async () => {
    await evaluate(() =>
      window.routingFixture.graph
        .getCellById('manual')
        .setData({ routingMode: 'auto' }, { undo: false }),
    )
    const before = await state()
    await evaluate(() => window.routingFixture.handles())
    await drag([240, 240], [280, 280])
    const after = await state()
    assert(vertices(after).some((p) => p.x === 280 && p.y === 280))
    assert.equal(
      after.cells.find((c) => c.id === 'manual').data.routingMode,
      'manual',
    )
    assert.equal(after.undo, 1)
    await evaluate(() => window.routingFixture.graph.undo())
    await drain()
    assert.deepEqual(vertices(await state()), vertices(before))
    assert.equal(
      (await state()).cells.find((c) => c.id === 'manual').data.routingMode,
      'auto',
    )
    await evaluate(() => window.routingFixture.graph.redo())
    await drain()
    assert.deepEqual(vertices(await state()), vertices(after))
  })

  await test('segment drag remains on one axis and records one operation', async () => {
    const before = await state()
    await drag([360, 240], [400, 280])
    const after = await state()
    assert(vertices(after).some((p) => p.x === 240 && p.y === 280))
    assert(vertices(after).some((p) => p.x === 540 && p.y === 280))
    assert.equal(after.undo, 1)
    await evaluate(() => window.routingFixture.graph.undo())
    await drain()
    assert.deepEqual(vertices(await state()), vertices(before))
  })

  await test('node pointer drag preserves manual middle and restores in one undo', async () => {
    const before = await state()
    await drag([100, 100], [100, 140])
    const after = await state()
    assert(vertices(after).some((p) => p.x === 240 && p.y === 240))
    assert(vertices(after).some((p) => p.x === 540 && p.y === 240))
    assert.equal(after.undo, 1)
    await evaluate(() => window.routingFixture.graph.undo())
    await drain()
    assert.deepEqual(vertices(await state()), vertices(before))
    assert.deepEqual(
      (await state()).cells.find((c) => c.id === 'a').position,
      before.cells.find((c) => c.id === 'a').position,
    )
  })

  await test('large zoomed node drag drops old bends permanently within the gesture and undoes once', async () => {
    const before = await state()
    await evaluate(() =>
      window.routingFixture.graph.zoomTo(1.35, { center: { x: 0, y: 0 } }),
    )
    const [start, far] = await evaluate(() => [
      window.routingFixture.position(100, 100),
      window.routingFixture.position(100, 180),
    ])
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(far.x, far.y, { steps: 8 })
    await drain()
    assert.equal(
      (await state()).cells.find((c) => c.id === 'manual').data.routingMode,
      'auto',
    )
    await page.mouse.move(start.x, start.y, { steps: 8 })
    await page.mouse.up()
    await drain()
    const after = await state()
    assert.equal(
      after.cells.find((c) => c.id === 'manual').data.routingMode,
      'auto',
    )
    assert(!vertices(after).some((p) => p.y === 240))
    assert.deepEqual(vertices(after, 'auto'), vertices(before, 'auto'))
    assert.equal(after.undo, 1)
    await evaluate(() => window.routingFixture.graph.undo())
    await drain()
    assert.deepEqual(vertices(await state()), vertices(before))
    assert.equal(
      (await state()).cells.find((c) => c.id === 'manual').data.routingMode,
      'manual',
    )
    await evaluate(() => window.routingFixture.graph.redo())
    await drain()
    assert.deepEqual(vertices(await state()), vertices(after))
    assert.equal(
      (await state()).cells.find((c) => c.id === 'manual').data.routingMode,
      'auto',
    )
  })

  await test('large selection movement bypasses preservation of translated manual paths', async () => {
    const before = await state()
    await evaluate(() => {
      const f = window.routingFixture
      f.graph.resetSelection(
        ['a', 'b', 'manual'].map((id) => f.graph.getCellById(id)),
      )
    })
    await drag([100, 100], [100, 180])
    const after = await state()
    assert.equal(
      after.cells.find((c) => c.id === 'manual').data.routingMode,
      'auto',
    )
    assert(!vertices(after).some((p) => p.y === 320))
    assert.deepEqual(vertices(after, 'auto'), vertices(before, 'auto'))
    assert.equal(after.undo, 1)
    await evaluate(() => window.routingFixture.graph.undo())
    await drain()
    assert.deepEqual(vertices(await state()), vertices(before))
  })

  await test('parent edit refreshes a branch and leaves unrelated paths unchanged', async () => {
    await evaluate(async () => {
      const f = window.routingFixture
      f.node('branch-target', 760, 300)
      const child = f.graph.addEdge({
        id: 'branch',
        source: {
          cell: 'manual',
          anchor: { name: 'ratio', args: { ratio: 0.5 } },
        },
        target: { cell: 'branch-target', port: 'in' },
      })
      await f.routing.routeEdge(child)
      f.graph.cleanHistory()
      f.handles()
    })
    const source = await evaluate(() =>
      window.routingFixture.graph.findViewByCell('branch').sourcePoint.toJSON(),
    )
    await drag([240, 240], [280, 280])
    const after = await evaluate(() =>
      window.routingFixture.graph.findViewByCell('branch').sourcePoint.toJSON(),
    )
    assert.notDeepEqual(after, source)
    assert.equal((await state()).undo, 1)
  })

  await test('zoomed pointer editing uses local coordinates', async () => {
    await evaluate(() => {
      const f = window.routingFixture
      f.graph.zoomTo(1.35)
      f.handles()
    })
    await drag([240, 240], [280, 280])
    assert(vertices(await state()).some((p) => p.x === 280 && p.y === 280))
    assert.equal((await state()).undo, 1)
  })

  await test('touch vertex drag preserves diagonal geometry and one-step history', async () => {
    await evaluate(() => window.routingFixture.handles())
    const session = await page.context().newCDPSession(page)
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
    const [a, b] = await evaluate(() => [
      window.routingFixture.position(240, 240),
      window.routingFixture.position(280, 280),
    ])
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: a.x, y: a.y }],
    })
    for (let i = 1; i <= 8; i++) {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          { x: a.x + ((b.x - a.x) * i) / 8, y: a.y + ((b.y - a.y) * i) / 8 },
        ],
      })
    }
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    })
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: false })
    await session.detach()
    await drain()
    assert(vertices(await state()).some((p) => p.x === 280 && p.y === 280))
    assert.equal((await state()).undo, 1)
  })

  await test('selection moves both endpoints once and preserves unrelated paths', async () => {
    const before = await state()
    await evaluate(() => {
      const f = window.routingFixture
      f.graph.resetSelection(
        ['a', 'b', 'manual'].map((id) => f.graph.getCellById(id)),
      )
    })
    await drag([100, 100], [140, 140])
    const after = await state()
    assert.deepEqual(
      vertices(after),
      vertices(before).map((p) => ({ x: p.x + 40, y: p.y + 40 })),
    )
    assert.deepEqual(vertices(after, 'auto'), vertices(before, 'auto'))
    assert.equal(after.undo, 1)
    await evaluate(() => window.routingFixture.graph.undo())
    await drain()
    assert.deepEqual(vertices(await state()), vertices(before))
  })

  await test('insertion preview and cancellation never rewrite formal paths or history', async () => {
    await evaluate(() => {
      const f = window.routingFixture
      f.node('insert', 360, 220)
      f.graph.cleanHistory()
    })
    const before = await state()
    const hit = await evaluate(async () => {
      const f = window.routingFixture
      const result = f.insertion.updateEdgeInsertionPreview(
        f.graph,
        f.graph.getCellById('insert'),
      )
      await f.ready()
      return result
    })
    assert.equal(hit, true)
    const preview = await state()
    assert.equal(
      preview.cells.filter((c) => c.data?.edgeInsertionPreview).length,
      2,
    )
    assert.deepEqual(vertices(preview), vertices(before))
    assert.equal(preview.undo, 0)
    await evaluate(() =>
      window.routingFixture.insertion.clearEdgeInsertionPreview(
        window.routingFixture.graph,
      ),
    )
    assert.deepEqual(vertices(await state()), vertices(before))
    assert.equal((await state()).undo, 0)
  })

  await test('insertion commit routes only split edges and is one undo', async () => {
    await evaluate(() => {
      const f = window.routingFixture
      f.node('insert', 360, 220)
      f.graph.cleanHistory()
    })
    const before = await state()
    const committed = await evaluate(async () => {
      const f = window.routingFixture
      f.insertion.updateEdgeInsertionPreview(
        f.graph,
        f.graph.getCellById('insert'),
      )
      await f.ready()
      return f.insertion.commitEdgeInsertion(
        f.graph,
        f.graph.getCellById('insert'),
      )
    })
    assert.equal(committed, true)
    const after = await state()
    assert.deepEqual(vertices(after, 'auto'), vertices(before, 'auto'))
    assert.equal(
      after.cells.find((c) => c.id === 'manual').source.cell,
      'insert',
    )
    assert.equal(after.undo, 1)
    await evaluate(() => window.routingFixture.graph.undo())
    await drain()
    assert.deepEqual(vertices(await state()), vertices(before))
    assert.equal(
      (await state()).cells.find((c) => c.id === 'manual').source.cell,
      'a',
    )
  })

  await test('copy/paste and save/reload preserve manual routing mode and shape', async () => {
    const before = await state()
    await evaluate(() => {
      const f = window.routingFixture
      f.graph.resetSelection(
        ['a', 'b', 'manual'].map((id) => f.graph.getCellById(id)),
      )
      f.copySelection(f.graph)
      f.pasteAndSelect(f.graph)
    })
    await drain()
    const pasted = await state()
    assert.deepEqual(vertices(pasted), vertices(before))
    const clone = pasted.cells.find(
      (c) => c.id !== 'manual' && c.data?.routingMode === 'manual',
    )
    assert(clone)
    const delta = {
      x: clone.vertices[0].x - vertices(before)[0].x,
      y: clone.vertices[0].y - vertices(before)[0].y,
    }
    assert.deepEqual(
      clone.vertices,
      vertices(before).map((p) => ({ x: p.x + delta.x, y: p.y + delta.y })),
    )
    await evaluate(() => {
      const f = window.routingFixture
      const json = f.graph.toJSON()
      f.graph.fromJSON(json)
    })
    await drain()
    assert.deepEqual(vertices(await state(), clone.id), clone.vertices)
    assert.equal(
      (await state()).cells.find((c) => c.id === clone.id).data.routingMode,
      'manual',
    )
  })

  await test('resize handle keeps the manual middle and one-step undo', async () => {
    const before = await state()
    await evaluate(() => {
      const f = window.routingFixture
      f.graph.getPlugin('transform').createWidget(f.graph.getCellById('a'))
    })
    const handle = page.locator(
      '.x6-widget-transform [data-position="bottom-right"]',
    )
    const box = await handle.boundingBox()
    assert(box)
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(
      box.x + box.width / 2 + 40,
      box.y + box.height / 2 + 40,
      { steps: 8 },
    )
    await page.mouse.up()
    await drain()
    const after = await state()
    assert.notDeepEqual(
      after.cells.find((c) => c.id === 'a').size,
      before.cells.find((c) => c.id === 'a').size,
    )
    assert(vertices(after).some((p) => p.x === 240 && p.y === 240))
    assert.deepEqual(vertices(after, 'auto'), vertices(before, 'auto'))
    assert.equal(after.undo, 1)
    await evaluate(() => window.routingFixture.graph.undo())
    await drain()
    assert.deepEqual(vertices(await state()), vertices(before))
  })

  await test('rotation and port layout changes retain manual middle and undo atomically', async () => {
    const before = await state()
    await evaluate(async () => {
      const f = window.routingFixture,
        node = f.graph.getCellById('a')
      f.graph.startBatch('ports-and-rotation')
      f.routing.captureNodeRoutes(f.graph, [node])
      try {
        node.rotate(90)
        node.addPort({ id: 'out2', group: 'out' })
        await f.routing.routeNodeEdges(f.graph, [node], { reason: 'ports' })
      } finally {
        f.routing.finishNodeRoutes(f.graph, [node])
        f.graph.stopBatch('ports-and-rotation')
      }
    })
    const after = await state()
    assert(vertices(after).some((p) => p.x === 540 && p.y === 240))
    assert.equal(
      after.cells.find((c) => c.id === 'manual').data.routingMode,
      'manual',
    )
    assert.deepEqual(vertices(after, 'auto'), vertices(before, 'auto'))
    assert.equal(after.undo, 1)
    await evaluate(() => window.routingFixture.graph.undo())
    await drain()
    assert.deepEqual(vertices(await state()), vertices(before))
  })

  await test('new connection has a single undo', async () => {
    const before = await state()
    await evaluate(() => {
      const f = window.routingFixture
      f.graph.removeCell('auto')
      f.graph.cleanHistory()
    })
    await drag([140, 400], [640, 400])
    const created = await state()
    assert.equal(created.cells.filter((c) => c.source && c.target).length, 2)
    assert.equal(created.undo, 1)
    assert.deepEqual(vertices(created), vertices(before))
    await evaluate(() => window.routingFixture.graph.undo())
    await drain()
    assert.equal(
      (await state()).cells.filter((c) => c.source && c.target).length,
      1,
    )
  })

  await test('reverse input-port connection routes only the new edge and undoes once', async () => {
    const before = await state()
    await evaluate(() => {
      const f = window.routingFixture
      f.graph.removeCell('auto')
      f.graph.cleanHistory()
    })
    await drag([640, 400], [140, 400])
    const after = await state(),
      edge = after.cells.find((c) => c.source && c.id !== 'manual')
    assert(edge)
    assert.equal(edge.source.cell, 'c')
    assert.equal(edge.target.cell, 'd')
    assert.deepEqual(vertices(after), vertices(before))
    assert.equal(after.undo, 1)
    await evaluate(() => window.routingFixture.graph.undo())
    await drain()
    assert.equal(
      (await state()).cells.filter((c) => c.source && c.target).length,
      1,
    )
  })

  await test('fromJSON during a queued route cannot overwrite the new graph incarnation', async () => {
    const preserved = await evaluate(async () => {
      const f = window.routingFixture,
        json = f.graph.toJSON()
      const edge = json.cells.find((c) => c.id === 'auto')
      edge.vertices = [
        { x: 160, y: 400 },
        { x: 220, y: 400 },
        { x: 220, y: 500 },
        { x: 620, y: 500 },
        { x: 620, y: 400 },
      ]
      edge.data = { routingMode: 'manual' }
      const request = f.routing.routeEdge(f.graph.getCellById('auto'))
      f.graph.fromJSON(json)
      await request
      return edge.vertices
    })
    assert.deepEqual(vertices(await state(), 'auto'), preserved)
    assert.equal(
      (await state()).cells.find((c) => c.id === 'auto').data.routingMode,
      'manual',
    )
  })

  await test('endpoint pointer reconnection leaves unrelated paths unchanged and undoes once', async () => {
    await evaluate(async () => {
      const f = window.routingFixture
      f.node('new-target', 760, 520)
      const edge = f.graph.getCellById('auto')
      await f.routing.routeEdge(edge)
      edge.addTools([{ name: 'target-arrowhead' }], { undo: false })
      f.graph.cleanHistory()
    })
    const before = await state()
    await drag([640, 400], [760, 540])
    const after = await state()
    assert.equal(
      after.cells.find((c) => c.id === 'auto').target.cell,
      'new-target',
    )
    assert.deepEqual(vertices(after), vertices(before))
    assert.equal(after.undo, 1)
    await evaluate(() => window.routingFixture.graph.undo())
    await drain()
    assert.deepEqual(vertices(await state(), 'auto'), vertices(before, 'auto'))
    assert.equal(
      (await state()).cells.find((c) => c.id === 'auto').target.cell,
      'd',
    )
  })

  await test('legacy manual geometry survives pointer endpoint reconnection', async () => {
    await evaluate(() => {
      const f = window.routingFixture
      f.node('legacy-target', 760, 140)
      const edge = f.graph.getCellById('manual')
      edge.removeData({ undo: false })
      edge.addTools([{ name: 'target-arrowhead' }], { undo: false })
      f.graph.cleanHistory()
    })
    const before = await state()
    await drag([640, 100], [760, 160])
    const after = await state(),
      edge = after.cells.find((c) => c.id === 'manual')
    assert.equal(edge.target.cell, 'legacy-target')
    assert.equal(edge.data.routingMode, 'manual')
    assert(edge.vertices.some((p) => p.x === 240 && p.y === 240))
    assert.deepEqual(vertices(after, 'auto'), vertices(before, 'auto'))
    assert.equal(after.undo, 1)
    await evaluate(() => window.routingFixture.graph.undo())
    await drain()
    assert.deepEqual(vertices(await state()), vertices(before))
  })

  await test('a click and a drag returning to the original point keep auto mode', async () => {
    await evaluate(() => {
      const f = window.routingFixture
      f.graph
        .getCellById('manual')
        .setData({ routingMode: 'auto' }, { undo: false })
      f.handles()
    })
    const a = await evaluate(() => window.routingFixture.position(240, 240))
    const b = await evaluate(() => window.routingFixture.position(280, 280))
    await page.mouse.click(a.x, a.y)
    await drain()
    assert.equal(
      (await state()).cells.find((c) => c.id === 'manual').data.routingMode,
      'auto',
    )
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 4 })
    await page.mouse.move(a.x, a.y, { steps: 4 })
    await page.mouse.up()
    await drain()
    assert.equal(
      (await state()).cells.find((c) => c.id === 'manual').data.routingMode,
      'auto',
    )
  })

  await test('multi-level branches follow their parent while unrelated branches stay fixed', async () => {
    await evaluate(async () => {
      const f = window.routingFixture
      f.node('t1', 760, 200)
      f.node('t2', 880, 300)
      f.node('t3', 880, 500)
      const first = f.graph.addEdge({
        id: 'b1',
        source: {
          cell: 'manual',
          anchor: { name: 'ratio', args: { ratio: 0.5 } },
        },
        target: { cell: 't1', port: 'in' },
      })
      const second = f.graph.addEdge({
        id: 'b2',
        source: { cell: 'b1', anchor: { name: 'ratio', args: { ratio: 0.5 } } },
        target: { cell: 't2', port: 'in' },
      })
      const other = f.graph.addEdge({
        id: 'other',
        source: {
          cell: 'auto',
          anchor: { name: 'ratio', args: { ratio: 0.5 } },
        },
        target: { cell: 't3', port: 'in' },
      })
      await f.routing.routeEdges(f.graph, [first, second, other])
      f.graph.cleanHistory()
      f.handles()
    })
    const other = (await state()).cells.find((c) => c.id === 'other')
    await drag([240, 240], [280, 280])
    const valid = await evaluate(() => {
      const f = window.routingFixture
      return [
        ['manual', 'b1'],
        ['b1', 'b2'],
      ].every(([parent, child]) => {
        const expected = f.graph.findViewByCell(parent).getPointAtRatio(0.5),
          actual = f.graph.findViewByCell(child).sourcePoint
        return expected.distance(actual) < 0.1
      })
    })
    assert.equal(valid, true)
    assert.deepEqual(
      (await state()).cells.find((c) => c.id === 'other'),
      other,
    )
    assert.equal((await state()).undo, 1)
  })

  await test('branch ratio drag keeps routing and anchor changes in one undo', async () => {
    const source = await evaluate(async () => {
      const f = window.routingFixture
      f.node('ratio-target', 760, 300)
      const edge = f.graph.addEdge({
        id: 'ratio-child',
        source: {
          cell: 'manual',
          anchor: { name: 'ratio', args: { ratio: 0.5 } },
        },
        target: { cell: 'ratio-target', port: 'in' },
      })
      await f.routing.routeEdge(edge)
      edge.addTools([{ name: 'ratio-anchor' }], { undo: false })
      f.graph.cleanHistory()
      return f.graph.findViewByCell('manual').getPointAtRatio(0.5).toJSON()
    })
    const before = await state()
    await drag([source.x, source.y], [500, 240])
    const after = await state(),
      child = after.cells.find((c) => c.id === 'ratio-child')
    assert.notEqual(child.source.anchor.args.ratio, 0.5)
    assert.deepEqual(vertices(after), vertices(before))
    assert.equal(after.undo, 1)
    await evaluate(() => window.routingFixture.graph.undo())
    await drain()
    assert.deepEqual(
      (await state()).cells.find((c) => c.id === 'ratio-child').source,
      before.cells.find((c) => c.id === 'ratio-child').source,
    )
  })

  await test('batch port connection routes only the newly created edges', async () => {
    await evaluate(() => {
      const f = window.routingFixture
      f.node('p', 80, 540)
      f.node('q', 640, 540)
      f.graph.cleanHistory()
    })
    const before = await state()
    await evaluate(async () => {
      const f = window.routingFixture
      await f.connectAvailablePorts(
        f.graph,
        f.graph.getCellById('p'),
        f.graph.getCellById('q'),
      )
    })
    const after = await state()
    assert.equal(after.cells.filter((c) => c.source && c.target).length, 3)
    assert.deepEqual(vertices(after), vertices(before))
    assert.deepEqual(vertices(after, 'auto'), vertices(before, 'auto'))
    assert.equal(after.undo, 1)
  })

  await test('subsystem merge only routes crossing connections', async () => {
    const before = await state()
    await evaluate(async () => {
      const f = window.routingFixture,
        store = f.useSubGraphStore.getState()
      const root = store.currentGraphId
      f.useSubGraphStore.setState({
        subGraphs: {
          ...store.subGraphs,
          [root]: {
            ...store.subGraphs[root],
            graphJson: f.graph.toJSON(),
            childrenIds: [],
          },
        },
      })
      await f.mergeToSubsystem([f.graph.getCellById('a')], f.graph)
    })
    const after = await state()
    assert.deepEqual(vertices(after, 'auto'), vertices(before, 'auto'))
    assert.notEqual(after.cells.find((c) => c.id === 'manual').source.cell, 'a')
    assert.equal(
      after.cells.find((c) => c.id === 'manual').data.routingMode,
      'manual',
    )
    assert.equal(after.undo, 1)
    await evaluate(() => window.routingFixture.graph.undo())
    await drain()
    assert.deepEqual(vertices(await state()), vertices(before))
  })

  await test('global formatting deliberately resets manual mode and is undoable', async () => {
    const before = await state()
    await evaluate(async () => {
      const f = window.routingFixture
      f.graph.startBatch('format-diagram')
      try {
        await f.routing.routeAllEdges(f.graph)
      } finally {
        f.graph.stopBatch('format-diagram')
      }
    })
    const after = await state()
    assert.equal(
      after.cells.find((c) => c.id === 'manual').data.routingMode,
      'auto',
    )
    assert.equal(after.undo, 1)
    await evaluate(() => window.routingFixture.graph.undo())
    await drain()
    assert.deepEqual(vertices(await state()), vertices(before))
    assert.equal(
      (await state()).cells.find((c) => c.id === 'manual').data.routingMode,
      'manual',
    )
  })
} finally {
  await browser.close()
  await server?.close()
}

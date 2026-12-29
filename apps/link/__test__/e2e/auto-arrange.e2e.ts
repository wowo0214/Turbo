import { randomUUID } from 'node:crypto'
import { test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { z } from 'zod'

test('自动排列后保存并重开模型，保留反馈端口与分支来源', async ({
  app,
  browser,
  screen,
}) => {
  const [directory] = await Promise.all([
    browser.waitForRequest(
      (request) =>
        new URL(request.url).pathname === '/api/diagram-models' &&
        request.method === 'GET',
    ),
    app.open('/exchange'),
  ])
  const tools = async () =>
    (await browser.webmcp.tools()).map((tool) => tool.name)
  await expect.poll(tools).toContain('link_create_model')
  const name = 'E2E-AutoArrange-' + randomUUID()
  const created = await browser.webmcp.callTool('link_create_model', { name })
  const { modelId } = z
    .object({ modelId: z.number().int().positive() })
    .parse(created)
  const modelUrl = new URL(directory.url)
  modelUrl.pathname += '/' + modelId

  try {
    await expect.poll(tools).toContain('link_apply_edits')
    const initialState = z
      .object({ nextRequestId: z.string().min(1) })
      .parse(await browser.webmcp.callTool('link_get_model_state', {}))
    const built = await browser.webmcp.callTool('link_apply_edits', {
      modelId,
      layerId: 'root',
      requestId: initialState.nextRequestId,
      nodes: [
        {
          ref: 'error',
          type: 'SumBlock',
          label: 'Error',
          parameters: { Inputs: '+-' },
        },
        {
          ref: 'plant',
          type: 'GainBlock',
          label: 'Plant',
          parameters: { Gain: '2', Multiplication: 'Element-wise(.*)' },
        },
        { ref: 'scope', type: 'ScopeBlock', label: 'Scope' },
      ],
      connections: [
        {
          from: { node: 'error', port: 'o1' },
          to: { node: 'plant', port: 'i1' },
        },
        {
          from: { node: 'plant', port: 'o1' },
          to: { node: 'error', port: 'i2' },
        },
        {
          from: { node: 'plant', port: 'o1' },
          to: { node: 'scope', port: 'i1' },
        },
      ],
    })
    expect(built).toMatchObject({ arranged: true })
    const {
      nodes,
      edges: [forward, feedback, branch],
    } = z
      .object({
        nodes: z.object({
          error: z.string(),
          plant: z.string(),
          scope: z.string(),
        }),
        edges: z.tuple([z.string(), z.string(), z.string()]),
      })
      .parse(built)

    const positions = () =>
      browser.evaluate(() =>
        Array.from(document.querySelectorAll('.paper .x6-node[data-cell-id]'))
          .map((view) =>
            [
              view.getAttribute('data-cell-id'),
              view.getAttribute('transform'),
            ].join(':'),
          )
          .sort(),
      )
    const plant = browser.locator(
      `.paper .x6-node[data-cell-id="${nodes.plant}"]`,
    )
    await expect(plant).toBeVisible()
    const initial = await positions()
    expect(initial).toHaveLength(3)

    // link_apply_edits already arranged the graph. Move a real module before invoking the menu.
    await plant.tap()
    await browser.keyboard.press('ArrowDown')
    await expect.poll(positions).not.toEqual(initial)
    const displaced = await positions()
    await plant.secondaryTap()
    await screen.getByRole('button', '自动排列').tap()
    await expect.poll(positions).not.toEqual(displaced)
    const arranged = await positions()

    await screen.getByRole('button', /返回$/).tap()
    await browser.locator('.ant-modal-footer button.ant-btn-primary').tap()
    await browser
      .locator(`tr[data-row-key="${modelId}"] button[aria-label="打开模型"]`)
      .tap()
    await expect.poll(positions).toEqual(arranged)
    await expect.poll(tools).toContain('link_get_model_state')
    const state = await browser.webmcp.callTool('link_get_model_state')
    expect(state).toMatchObject({
      modelId,
      modelName: name,
      nodes: expect.arrayContaining([
        expect.objectContaining({
          id: nodes.error,
          type: 'SumBlock',
          label: 'Error',
          parameters: expect.objectContaining({ Inputs: '+-' }),
        }),
        expect.objectContaining({
          id: nodes.plant,
          type: 'GainBlock',
          label: 'Plant',
          parameters: expect.objectContaining({ Gain: '2' }),
        }),
        expect.objectContaining({
          id: nodes.scope,
          type: 'ScopeBlock',
          label: 'Scope',
        }),
      ]),
    })

    const { edges } = z
      .object({
        edges: z.array(
          z.object({
            id: z.string(),
            source: z.object({ cell: z.string(), port: z.string() }),
            target: z.object({ cell: z.string(), port: z.string() }),
          }),
        ),
      })
      .parse(state)
    expect(
      Object.fromEntries(
        edges.map(({ id, source, target }) => [id, { source, target }]),
      ),
    ).toEqual({
      [forward]: {
        source: { cell: nodes.error, port: 'o1' },
        target: { cell: nodes.plant, port: 'i1' },
      },
      [feedback]: {
        source: { cell: nodes.plant, port: 'o1' },
        target: { cell: nodes.error, port: 'i2' },
      },
      [branch]: {
        source: { cell: nodes.plant, port: 'o1' },
        target: { cell: nodes.scope, port: 'i1' },
      },
    })
  } finally {
    const deleted = await fetch(modelUrl, {
      method: 'DELETE',
      headers: { Origin: modelUrl.origin },
    })
    expect(deleted.ok).toBe(true)
  }
})

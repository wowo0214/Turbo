import { test } from '@e2e-dev/web'
import { expect } from 'e2e'
import catalog from '../../lib/block-catalog/seed.json'
import { DEFAULT_INTERPRETER_CONFIG } from '../../store/interpreterStore'

test('打开模型后画布显示 Gain 三角形', async ({ app, browser, screen }) => {
  const model = {
    id: 17,
    modelName: 'Visual-Gain',
    description: '',
    creatorId: 1,
    visibility: 'public',
    lastUpdate: '2026-01-01T00:00:00Z',
  }
  const triangle = catalog.templates.triangle
  const cell = {
    id: 'visual-gain',
    shape: 'polygon',
    x: 160,
    y: 100,
    width: 100,
    height: 80,
    markup: triangle.markup,
    attrs: {
      body:
        process.env.LINK_E2E_VISUAL_DEMO === '1'
          ? { ...triangle.body, fill: '#78aaff' }
          : triangle.body,
    },
  }
  const root = {
    id: 'root',
    name: 'root',
    deep: 0,
    parentId: null,
    childrenIds: [],
    graphJson: { cells: [cell] },
  }
  await browser.route(/\/api\/diagram-models(?:[/?]|$)/, async (route) => {
    if (route.request.method !== 'GET') return route.abort()
    const list = new URL(route.request.url).pathname === '/api/diagram-models'
    const data = list
      ? { publicModels: [model], privateModels: [] }
      : {
          ...model,
          config: DEFAULT_INTERPRETER_CONFIG,
          graphModel: {
            rootId: 'root',
            currentGraphId: 'root',
            subGraphs: { root },
          },
        }
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ data }),
    })
  })
  await browser.route(/\/api\/antvblocks(?:[?]|$)/, (route) =>
    route.fulfill({
      json: {
        data: {
          version: catalog.version,
          blocks: [],
          templates: {},
          memberships: [],
        },
      },
    }),
  )
  await browser.route(/\/api\/library$/, (route) =>
    route.fulfill({ json: { data: [] } }),
  )
  await app.open('/exchange')
  await screen.getByRole('button', '打开模型').click()
  const gain = browser.locator(
    '.paper .x6-node[data-cell-id="visual-gain"] polygon',
  )
  await expect(gain).toBeVisible()
  await expect(gain).toHaveScreenshot('gain.png')
})

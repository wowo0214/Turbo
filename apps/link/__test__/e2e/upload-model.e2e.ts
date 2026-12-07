import { randomUUID } from 'node:crypto'
import { test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { z } from 'zod'

test('点击上传文件，从文件选择器导入 JSON 并打开画布', async ({
  app,
  browser,
  screen,
}) => {
  await app.open('/exchange')
  await screen
    .getByRole('button', /上传文件/)
    .setInputFiles('apps/link/__test__/e2e/fixtures/upload-model.json')
  const name = screen.getByLabel('模型名称')
  await expect(name).toHaveValue('upload-model')
  await name.fill('E2E-Upload-' + randomUUID())
  const [created] = await Promise.all([
    browser.waitForResponse({
      method: 'POST',
      url: /\/api\/diagram-models(?:\?|$)/,
    }),
    screen.getByRole('button', '确认导入').click(),
  ])
  const { data } = z
    .object({ data: z.object({ id: z.coerce.number().int().positive() }) })
    .parse(await created.json())
  const model = new URL(created.url)
  model.pathname += '/' + data.id
  try {
    await browser
      .locator(`tr[data-row-key="${data.id}"] button[aria-label="打开模型"]`)
      .click()
    await expect(
      browser.locator('.paper .x6-node[data-cell-id="uploaded-rectangle"]'),
    ).toBeVisible()
  } finally {
    const response = await fetch(model, {
      method: 'DELETE',
      headers: { Origin: model.origin },
    })
    expect(response.ok).toBe(true)
  }
})

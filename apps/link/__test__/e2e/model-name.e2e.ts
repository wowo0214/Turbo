import { test } from '@e2e-dev/web'
import { expect } from 'e2e'

test(
  '创建模型时提示名称不能含空格',
  { tags: ['model'] },
  async ({ app, agent, browser, screen }) => {
    // Each provider sees the same empty directory and cannot change a real model.
    await browser.route(/\/api\/diagram-models(?:[/?]|$)/, async (route) => {
      if (route.request.method === 'GET') {
        await route.fulfill({
          json: { data: { publicModels: [], privateModels: [] } },
        })
      } else {
        await route.abort()
      }
    })
    await app.open('/exchange')
    await expect(
      screen.getByText('暂无公共模型', { exact: true }),
    ).toBeVisible()
    await screen.getByRole('button', '创建新模型').click()
    const name = screen.getByLabel('图表名称')
    await expect(name).toBeVisible()

    await agent.act('将图表名称替换为 {name}，保留表单以查看校验提示。', {
      params: { name: 'E2E invalid name' },
      maxModelCalls: 5,
    })
    await expect(name).toHaveValue('E2E invalid name')
    await expect(
      screen.getByText('仅允许英文字母、数字、下划线和短横线', { exact: true }),
    ).toBeVisible()
  },
)

import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test, type Browser } from '@e2e-dev/web'
import { gateway } from 'ai'
import { expect } from 'e2e'
import { z } from 'zod'
import { gradeTopology } from '../eval/grader'
import { summarize, type Trial } from '../eval/report'
import { EVAL_TASKS } from '../eval/tasks'
import { buildGraph } from './eval-agent'
import { parseModelState } from './eval-harness'

const models = [
  ...new Set(
    (process.env.LINK_EVAL_MODELS || process.env.E2E_VERCEL_MODEL || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  ),
]
const rounds = z.coerce
  .number()
  .int()
  .positive()
  .parse(process.env.LINK_EVAL_ROUNDS ?? 1)
const tasks = EVAL_TASKS.map((t) => t.id)

function writeReport(trials: Trial[]) {
  const dir = resolve('apps/link/.e2e')
  mkdirSync(dir, { recursive: true })
  const summary = models.map((model) => summarize(model, trials, tasks, rounds))
  writeFileSync(
    resolve(dir, 'admission.json'),
    JSON.stringify({ summary, trials }, null, 2),
  )
  const lines = [
    '| Model | 通过率 | 平均耗时 | 平均 Token | 平均工具调用 | 准入 |',
    '|---|---:|---:|---:|---:|---|',
  ]
  for (const s of summary) {
    const rate = s.complete
      ? `${Math.floor((10000 * s.passed) / s.total) / 100}% (${s.passed}/${s.total})`
      : `— (已执行 ${s.completed}/${s.total})`
    lines.push(
      `| ${s.model} | ${rate} | ${s.durationMs === null ? '—' : (s.durationMs / 1000).toFixed(1) + 's'} | ${s.tokens?.toFixed(0) ?? '—'} | ${s.tools?.toFixed(1) ?? '—'} | ${s.admitted ? '准入' : '不准入'} |`,
    )
  }
  writeFileSync(resolve(dir, 'admission.md'), lines.join('\n') + '\n')
  return summary
}

async function runTrial(
  browser: Browser,
  directoryUrl: string,
  model: string,
  round: number,
  spec: (typeof EVAL_TASKS)[number],
): Promise<Trial> {
  const tools = async () => (await browser.webmcp.tools()).map((t) => t.name)
  await expect.poll(tools).toContain('link_create_model')
  const { modelId } = z.object({ modelId: z.number().int().positive() }).parse(
    await browser.webmcp.callTool('link_create_model', {
      name: 'E2E-Eval-' + randomUUID().slice(0, 12),
    }),
  )
  const url = new URL(directoryUrl)
  url.pathname += '/' + modelId
  url.search = ''
  const trial: Trial = {
    model,
    task: spec.id,
    round,
    passed: false,
    errors: [],
    durationMs: 0,
    tokens: null,
    calls: [],
  }
  try {
    await expect.poll(tools).toContain('link_apply_edits')
    const start = performance.now()
    try {
      Object.assign(
        trial,
        await buildGraph(
          gateway(model),
          spec.prompt,
          browser.webmcp,
          trial.calls,
        ),
      )
      const state = parseModelState(
        await browser.webmcp.callTool('link_get_model_state', {}),
      )
      const grade = gradeTopology(state, spec)
      trial.passed = grade.passed
      trial.errors = grade.errors
    } catch (error) {
      trial.durationMs = performance.now() - start
      trial.errors.push(error instanceof Error ? error.message : String(error))
    }
    await browser.webmcp.callTool('link_save_model', {
      modelId,
      returnToDirectory: true,
    })
  } finally {
    const deleted = await fetch(url, {
      method: 'DELETE',
      headers: { Origin: url.origin },
    })
    expect(deleted.ok, 'Failed to remove test model ' + modelId).toBe(true)
  }

  return trial
}

test.describe('Link 模型准入', () => {
  test(
    '所有用例每轮均通过',
    {
      tags: ['eval-agent'],
      timeout: Math.max(1, models.length) * rounds * tasks.length * 180000,
    },
    async ({ app, browser }) => {
      if (!models.length)
        throw new Error('请配置 LINK_EVAL_MODELS 或 E2E_VERCEL_MODEL')
      const trials: Trial[] = []
      let summary = writeReport(trials)
      const [directory] = await Promise.all([
        browser.waitForRequest(
          (request) =>
            request.method === 'GET' &&
            new URL(request.url).pathname.endsWith('/api/diagram-models'),
        ),
        app.open('/exchange'),
      ])
      for (const model of models) {
        for (let round = 1; round <= rounds; round++) {
          for (const spec of EVAL_TASKS) {
            const trial = await runTrial(
              browser,
              directory.url,
              model,
              round,
              spec,
            )
            trials.push(trial)
            summary = writeReport(trials)
          }
        }
      }
      const failed = summary.filter((s) => !s.admitted).map((s) => s.model)
      expect(failed, '不满足 100% 准入标准的模型').toEqual([])
    },
  )
})

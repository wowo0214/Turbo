import { randomUUID } from 'node:crypto'
import { test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { z } from 'zod'
import { EVAL_TASKS } from '../../lib/eval/tasks'
import {
  createEvalModelName,
  extractCanvasGeometry,
  extractSourceKeys,
  gradeEvalSnapshot,
  parseModelState,
  writeEvalReport,
  type EvalCaseReport,
} from './eval-harness'

const createModelResultSchema = z.object({
  modelId: z.number().int().positive(),
})

const applyEditsResultSchema = z.object({
  nodes: z.record(z.string(), z.string()),
})

test(
  '确定性基线评测：5 级控制框图 WebMCP 建图 + SStream 自动排版',
  { tags: ['eval-baseline'] },
  async ({ app, browser }) => {
    const reports: EvalCaseReport[] = []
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

    for (const task of EVAL_TASKS) {
      await expect.poll(tools).toContain('link_create_model')
      const created = await browser.webmcp.callTool('link_create_model', {
        name: createEvalModelName(task.spec.id),
      })
      const { modelId } = createModelResultSchema.parse(created)
      const modelUrl = new URL(directory.url)
      modelUrl.pathname += '/' + modelId

      try {
        await expect.poll(tools).toContain('link_apply_edits')
        const start = performance.now()
        const built = await browser.webmcp.callTool('link_apply_edits', {
          modelId,
          layerId: 'root',
          requestId: randomUUID(),
          nodes: task.referenceEdit.nodes,
          connections: task.referenceEdit.connections,
        })
        const { nodes: idByRef } = applyEditsResultSchema.parse(built)

        if (task.referenceEdit.flipRefs?.length) {
          for (const flip of task.referenceEdit.flipRefs) {
            await browser.webmcp.callTool('link_flip_nodes', {
              modelId,
              layerId: 'root',
              nodeIds: [idByRef[flip.ref]],
              axis: flip.axis,
            })
          }
          await browser.webmcp.callTool('link_auto_arrange', {
            modelId,
            layerId: 'root',
          })
        }

        if (task.referenceEdit.solver) {
          const solverResult = await browser.webmcp.callTool('link_set_solver', {
            modelId,
            layerId: 'root',
            ...task.referenceEdit.solver,
          })
          expect(solverResult).toMatchObject({
            Step: task.referenceEdit.solver.step,
            SimSolver: task.referenceEdit.solver.solver,
          })
        }

        const firstNodeId = Object.values(idByRef)[0]
        await expect(
          browser.locator(`.paper .x6-node[data-cell-id="${firstNodeId}"]`),
        ).toBeVisible()

        const state = parseModelState(
          await browser.webmcp.callTool('link_get_model_state', {}),
        )
        const { boxes, polylines } = await extractCanvasGeometry(
          (fn, arg) =>
            browser.evaluate(
              fn as unknown as (arg: unknown) => never,
              arg,
            ),
          extractSourceKeys(state),
        )
        const durationMs = performance.now() - start
        const report = gradeEvalSnapshot(
          task.spec,
          state,
          boxes,
          polylines,
          durationMs,
        )
        reports.push(report)

        expect(
          report.topology.passed,
          `${task.spec.id} topology errors: ${report.topology.errors.join('; ')}`,
        ).toBe(true)
        expect(
          report.layout.passed,
          `${task.spec.id} layout details: ${report.layout.details.join('; ')}`,
        ).toBe(true)

        await browser.webmcp.callTool('link_save_model', {
          modelId,
          returnToDirectory: true,
        })
      } finally {
        await fetch(modelUrl, {
          method: 'DELETE',
          headers: { Origin: modelUrl.origin },
        })
      }
    }

    writeEvalReport(reports)
  },
)

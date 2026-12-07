import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { z } from 'zod'
import {
  gradeLayout,
  gradeTopology,
  type EdgePolyline,
  type LayoutGradeResult,
  type ModelStateSnapshot,
  type NodeBox,
  type TopologyGradeResult,
  type TopologySpec,
} from '../../lib/eval/grader'

export interface EvalCaseReport {
  id: string
  name: string
  level: string
  topology: TopologyGradeResult
  layout: LayoutGradeResult
  durationMs: number
}

const modelStateSchema = z.object({
  nodes: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      angle: z.number().optional(),
      label: z.string().optional(),
      parameters: z.record(z.string(), z.unknown()),
      ports: z
        .array(z.object({ id: z.string(), group: z.string() }))
        .optional(),
    }),
  ),
  edges: z.array(
    z.object({
      id: z.string(),
      source: z.object({ cell: z.string(), port: z.string().optional() }),
      target: z.object({ cell: z.string(), port: z.string().optional() }),
      logicalSource: z
        .object({
          cell: z.string(),
          label: z.string().optional(),
          port: z.string().optional(),
        })
        .nullable()
        .optional(),
    }),
  ),
  solver: z.record(z.string(), z.unknown()).optional(),
})

export function parseModelState(raw: unknown): ModelStateSnapshot {
  return modelStateSchema.parse(raw)
}

export function extractSourceKeys(
  state: ModelStateSnapshot,
): Record<string, string> {
  const map: Record<string, string> = {}
  for (const edge of state.edges) {
    const cell = edge.logicalSource?.cell ?? edge.source.cell
    const port = edge.logicalSource?.port ?? edge.source.port ?? ''
    map[edge.id] = `${cell}:${port}`
  }
  return map
}

const canvasGeometrySchema = z.object({
  boxes: z.array(
    z.object({
      id: z.string(),
      x: z.number(),
      y: z.number(),
      width: z.number(),
      height: z.number(),
    }),
  ),
  polylines: z.array(
    z.object({
      id: z.string(),
      sourceKey: z.string(),
      points: z.array(z.object({ x: z.number(), y: z.number() })),
    }),
  ),
})

export async function extractCanvasGeometry(
  evaluate: (
    fn: (arg: Record<string, string>) => {
      boxes: NodeBox[]
      polylines: EdgePolyline[]
    },
    arg: Record<string, string>,
  ) => Promise<unknown>,
  sourceKeyByEdge: Record<string, string>,
): Promise<{ boxes: NodeBox[]; polylines: EdgePolyline[] }> {
  const raw = await evaluate((sourceKeys) => {
    const stage = document.querySelector('.x6-graph-svg-stage')
    const screenCtm =
      stage instanceof SVGGraphicsElement ? stage.getScreenCTM() : null
    const inv = screenCtm ? screenCtm.inverse() : null

    const toStagePoint = (clientX: number, clientY: number) => {
      if (!inv) return { x: clientX, y: clientY }
      const pt = new DOMPoint(clientX, clientY).matrixTransform(inv)
      return { x: pt.x, y: pt.y }
    }

    const boxes: Array<{
      id: string
      x: number
      y: number
      width: number
      height: number
    }> = []
    for (const nodeEl of document.querySelectorAll('.paper .x6-node[data-cell-id]')) {
      const id = nodeEl.getAttribute('data-cell-id')
      if (!id) continue
      const bodyEl =
        nodeEl.querySelector('[data-selector="body"], rect, polygon, circle, ellipse') ??
        nodeEl
      const rect = bodyEl.getBoundingClientRect()
      const p1 = toStagePoint(rect.left, rect.top)
      const p2 = toStagePoint(rect.right, rect.bottom)
      boxes.push({
        id,
        x: Math.min(p1.x, p2.x),
        y: Math.min(p1.y, p2.y),
        width: Math.abs(p2.x - p1.x),
        height: Math.abs(p2.y - p1.y),
      })
    }

    function parseSvgPathPoints(d: string) {
      const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []
      const points: Array<{ x: number; y: number }> = []
      let idx = 0
      let cmd = ''
      let cx = 0
      let cy = 0
      const num = () => Number(tokens[idx++])
      while (idx < tokens.length) {
        if (/^[a-zA-Z]$/.test(tokens[idx])) {
          cmd = tokens[idx++]
          if (cmd === 'Z' || cmd === 'z') continue
        }
        switch (cmd) {
          case 'M':
          case 'L':
          case 'T':
            cx = num()
            cy = num()
            points.push({ x: cx, y: cy })
            if (cmd === 'M') cmd = 'L'
            break
          case 'm':
          case 'l':
          case 't':
            cx += num()
            cy += num()
            points.push({ x: cx, y: cy })
            if (cmd === 'm') cmd = 'l'
            break
          case 'H':
            cx = num()
            points.push({ x: cx, y: cy })
            break
          case 'h':
            cx += num()
            points.push({ x: cx, y: cy })
            break
          case 'V':
            cy = num()
            points.push({ x: cx, y: cy })
            break
          case 'v':
            cy += num()
            points.push({ x: cx, y: cy })
            break
          case 'Q':
          case 'S':
            num()
            num()
            cx = num()
            cy = num()
            points.push({ x: cx, y: cy })
            break
          case 'q':
          case 's':
            num()
            num()
            cx += num()
            cy += num()
            points.push({ x: cx, y: cy })
            break
          case 'C':
            num()
            num()
            num()
            num()
            cx = num()
            cy = num()
            points.push({ x: cx, y: cy })
            break
          case 'c':
            num()
            num()
            num()
            num()
            cx += num()
            cy += num()
            points.push({ x: cx, y: cy })
            break
          case 'A':
            num()
            num()
            num()
            num()
            num()
            cx = num()
            cy = num()
            points.push({ x: cx, y: cy })
            break
          case 'a':
            num()
            num()
            num()
            num()
            num()
            cx += num()
            cy += num()
            points.push({ x: cx, y: cy })
            break
          default:
            idx++
            break
        }
      }
      return points
    }

    const polylines: Array<{
      id: string
      sourceKey: string
      points: Array<{ x: number; y: number }>
    }> = []
    for (const edgeEl of document.querySelectorAll('.paper .x6-edge[data-cell-id]')) {
      const id = edgeEl.getAttribute('data-cell-id')
      if (!id) continue
      const pathEl =
        edgeEl.querySelector('path[data-selector="wrap"]') ??
        edgeEl.querySelector('path')
      const d = pathEl?.getAttribute('d') ?? ''
      const points = parseSvgPathPoints(d)
      if (points.length >= 2) {
        polylines.push({
          id,
          sourceKey: sourceKeys[id] ?? id,
          points,
        })
      }
    }

    return { boxes, polylines }
  }, sourceKeyByEdge)
  return canvasGeometrySchema.parse(raw)
}

export function gradeEvalSnapshot(
  spec: TopologySpec,
  state: ModelStateSnapshot,
  boxes: NodeBox[],
  polylines: EdgePolyline[],
  durationMs: number,
): EvalCaseReport {
  return {
    id: spec.id,
    name: spec.name,
    level: spec.level,
    topology: gradeTopology(state, spec),
    layout: gradeLayout(boxes, polylines),
    durationMs,
  }
}

export function writeEvalReport(reports: EvalCaseReport[]): void {
  const outDir = resolve(process.cwd(), 'apps/link/.e2e')
  mkdirSync(outDir, { recursive: true })
  const jsonPath = resolve(outDir, 'eval-baseline-report.json')
  const mdPath = resolve(outDir, 'eval-baseline-report.md')

  writeFileSync(jsonPath, JSON.stringify(reports, null, 2))

  const total = reports.length || 1
  const topoPass = reports.filter((r) => r.topology.passed).length
  const fullPass = reports.filter(
    (r) => r.topology.passed && r.layout.passed,
  ).length
  const avgMs =
    reports.reduce((acc, r) => acc + r.durationMs, 0) / total
  const avgCrossings =
    reports.reduce((acc, r) => acc + r.layout.edgeCrossings, 0) / total

  const lines = [
    '# Link Graph-Building Eval Report (baseline)',
    '',
    `- Tasks: ${reports.length}`,
    `- Topology Pass Rate: ${topoPass}/${reports.length} (${((topoPass / total) * 100).toFixed(1)}%)`,
    `- Full Pass Rate (Topology + Layout): ${fullPass}/${reports.length} (${((fullPass / total) * 100).toFixed(1)}%)`,
    `- Avg Edge Crossings: ${avgCrossings.toFixed(2)}`,
    `- Avg Duration: ${avgMs.toFixed(0)} ms`,
    '',
    '| Task | Level | Topology | Layout | Overlaps | Crossings | Collisions | Duration |',
    '| --- | :---: | :---: | :---: | ---: | ---: | ---: | ---: |',
    ...reports.map(
      (r) =>
        `| ${r.name} | ${r.level} | ${r.topology.passed ? 'PASS' : 'FAIL'} | ${r.layout.passed ? 'PASS' : 'FAIL'} | ${r.layout.nodeOverlaps} | ${r.layout.edgeCrossings} | ${r.layout.edgeNodeCollisions} | ${r.durationMs.toFixed(0)} ms |`,
    ),
  ]
  writeFileSync(mdPath, lines.join('\n') + '\n')
}

export function createEvalModelName(taskId: string): string {
  return `E2E-Eval-${taskId}-${randomUUID().slice(0, 8)}`
}

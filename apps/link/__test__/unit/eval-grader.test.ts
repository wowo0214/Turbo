import { describe, expect, test } from 'vite-plus/test'
import {
  gradeLayout,
  gradeTopology,
  type EdgePolyline,
  type ModelStateSnapshot,
  type NodeBox,
} from '../../lib/eval/grader'
import { EVAL_TASKS } from '../../lib/eval/tasks'

function buildSnapshotFromTask(
  task: (typeof EVAL_TASKS)[number],
): ModelStateSnapshot {
  const flipped = new Set(
    task.referenceEdit.flipRefs?.map((f) => f.ref) ?? [],
  )
  const nodes = task.referenceEdit.nodes.map((n, idx) => ({
    id: `uuid-${idx}-${n.ref}`,
    type: n.type,
    angle: flipped.has(n.ref) ? 180 : 0,
    label: n.label,
    parameters: n.parameters ?? {},
  }))
  const idByRef = new Map(
    task.referenceEdit.nodes.map((n, idx) => [n.ref, nodes[idx].id]),
  )

  const seenTrunk = new Map<string, string>()
  const edges = task.referenceEdit.connections.map((conn, idx) => {
    const id = `edge-${idx}`
    const sourceId = idByRef.get(conn.from.node)!
    const targetId = idByRef.get(conn.to.node)!
    const key = `${sourceId}:${conn.from.port}`
    const trunkId = seenTrunk.get(key)
    if (!trunkId) {
      seenTrunk.set(key, id)
      return {
        id,
        source: { cell: sourceId, port: conn.from.port },
        target: { cell: targetId, port: conn.to.port },
        logicalSource: { cell: sourceId, port: conn.from.port },
      }
    }
    // Branch edge attaches to trunk edge while preserving logicalSource.
    return {
      id,
      source: { cell: trunkId },
      target: { cell: targetId, port: conn.to.port },
      logicalSource: { cell: sourceId, port: conn.from.port },
    }
  })

  return {
    nodes,
    edges,
    solver: task.referenceEdit.solver
      ? {
          Step: task.referenceEdit.solver.step,
          SimSolver: task.referenceEdit.solver.solver,
          SimFixedStep: task.referenceEdit.solver.fixedStep ?? '0.01',
        }
      : undefined,
  }
}

describe('gradeTopology', () => {
  test('passes all 5 reference control topologies regardless of UUIDs and branch trunks', () => {
    for (const task of EVAL_TASKS) {
      const snapshot = buildSnapshotFromTask(task)
      const result = gradeTopology(snapshot, task.spec)
      expect(result.passed, `${task.spec.id}: ${result.errors.join('; ')}`).toBe(
        true,
      )
      expect(result.matchedNodes).toBe(task.spec.nodes.length)
      expect(result.matchedEdges).toBe(task.spec.connections.length)
    }
  })

  test('detects swapped SumBlock input ports (+ vs - feedback)', () => {
    const l2 = EVAL_TASKS.find((t) => t.spec.id === 'l2-negative-feedback')!
    const snapshot = buildSnapshotFromTask(l2)
    // Swap SumBlock i1 and i2 on incoming edges.
    for (const edge of snapshot.edges) {
      if (edge.target.cell.endsWith('-sum')) {
        edge.target.port = edge.target.port === 'i1' ? 'i2' : 'i1'
      }
    }
    const result = gradeTopology(snapshot, l2.spec)
    expect(result.passed).toBe(false)
    expect(result.errors.some((e) => e.includes('sum.i2'))).toBe(true)
  })

  test('detects unflipped feedback block angle and solver mismatch', () => {
    const l2 = EVAL_TASKS.find((t) => t.spec.id === 'l2-negative-feedback')!
    const l2Snapshot = buildSnapshotFromTask(l2)
    const fb = l2Snapshot.nodes.find((n) => n.id.endsWith('-fb'))!
    fb.angle = 0
    expect(gradeTopology(l2Snapshot, l2.spec).passed).toBe(false)

    const l5 = EVAL_TASKS.find((t) => t.spec.id === 'l5-fixed-step-solver')!
    const l5Snapshot = buildSnapshotFromTask(l5)
    l5Snapshot.solver = { Step: 'VariableStep', SimSolver: 'ode45' }
    const l5Result = gradeTopology(l5Snapshot, l5.spec)
    expect(l5Result.passed).toBe(false)
    expect(l5Result.errors.some((e) => e.includes('Solver mismatch'))).toBe(
      true,
    )
  })
})

describe('gradeLayout', () => {
  test('passes clean non-overlapping layout and ignores shared-trunk branch overlaps', () => {
    const boxes: NodeBox[] = [
      { id: 'n1', x: 0, y: 0, width: 60, height: 40 },
      { id: 'n2', x: 140, y: 0, width: 60, height: 40 },
      { id: 'n3', x: 140, y: 100, width: 60, height: 40 },
    ]
    const polylines: EdgePolyline[] = [
      {
        id: 'e1',
        sourceKey: 'n1:o1',
        points: [
          { x: 60, y: 20 },
          { x: 140, y: 20 },
        ],
      },
      {
        id: 'e2',
        sourceKey: 'n1:o1',
        points: [
          { x: 100, y: 20 },
          { x: 100, y: 120 },
          { x: 140, y: 120 },
        ],
      },
    ]
    const res = gradeLayout(boxes, polylines)
    expect(res.passed).toBe(true)
    expect(res.nodeOverlaps).toBe(0)
    expect(res.edgeCrossings).toBe(0)
    expect(res.edgeNodeCollisions).toBe(0)
  })

  test('detects node overlap, distinct-source edge crossing, and edge-node collision', () => {
    const boxes: NodeBox[] = [
      { id: 'a', x: 0, y: 0, width: 60, height: 40 },
      { id: 'b', x: 40, y: 10, width: 60, height: 40 },
      { id: 'obstacle', x: 150, y: 80, width: 60, height: 40 },
    ]
    const polylines: EdgePolyline[] = [
      {
        id: 'e1',
        sourceKey: 'src1:o1',
        points: [
          { x: 100, y: 100 },
          { x: 250, y: 100 },
        ],
      },
      {
        id: 'e2',
        sourceKey: 'src2:o1',
        points: [
          { x: 120, y: 40 },
          { x: 120, y: 160 },
        ],
      },
    ]
    const res = gradeLayout(boxes, polylines)
    expect(res.passed).toBe(false)
    expect(res.nodeOverlaps).toBe(1)
    expect(res.edgeCrossings).toBe(1)
    expect(res.edgeNodeCollisions).toBe(1)
  })
})

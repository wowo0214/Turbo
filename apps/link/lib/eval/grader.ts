export interface ModelStateNode {
  id: string
  type: string
  angle?: number
  label?: string
  parameters: Record<string, unknown>
  ports?: Array<{ id: string; group: string }>
}

export interface ModelStateEdge {
  id: string
  source: { cell: string; port?: string }
  target: { cell: string; port?: string }
  logicalSource?: { cell: string; label?: string; port?: string } | null
}

export interface ModelStateSnapshot {
  nodes: ModelStateNode[]
  edges: ModelStateEdge[]
  solver?: Record<string, unknown>
}

export interface ExpectedNodeSpec {
  ref: string
  type: string
  parameters?: Record<string, string>
  angle?: number
}

export interface ExpectedConnectionSpec {
  from: { ref: string; port: string }
  to: { ref: string; port: string }
}

export interface TopologySpec {
  id: string
  name: string
  level: 'L1' | 'L2' | 'L3' | 'L4' | 'L5'
  prompt: string
  nodes: ExpectedNodeSpec[]
  connections: ExpectedConnectionSpec[]
  solver?: Record<string, string>
  allowExtraNodes?: boolean
}

export interface NodeBox {
  id: string
  x: number
  y: number
  width: number
  height: number
}

export interface Point {
  x: number
  y: number
}

export interface EdgePolyline {
  id: string
  sourceKey: string
  points: Point[]
}

export interface TopologyGradeResult {
  passed: boolean
  nodeMapping: Record<string, string> | null
  matchedNodes: number
  expectedNodes: number
  matchedEdges: number
  expectedEdges: number
  errors: string[]
}

export interface LayoutGradeResult {
  passed: boolean
  nodeOverlaps: number
  edgeCrossings: number
  edgeNodeCollisions: number
  details: string[]
}

function normalizeAngle(angle?: number): number {
  const raw = angle ?? 0
  return ((raw % 360) + 360) % 360
}

function scalarToString(value: unknown): string {
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return String(value)
  }
  return value === undefined || value === null ? '' : JSON.stringify(value)
}

function matchesNode(node: ModelStateNode, spec: ExpectedNodeSpec): boolean {
  if (node.type !== spec.type) return false
  if (
    spec.angle !== undefined &&
    normalizeAngle(node.angle) !== normalizeAngle(spec.angle)
  ) {
    return false
  }
  if (spec.parameters) {
    for (const [key, expected] of Object.entries(spec.parameters)) {
      const actual = node.parameters[key]
      if (
        actual === undefined ||
        actual === null ||
        scalarToString(actual).trim() !== expected.trim()
      ) {
        return false
      }
    }
  }
  return true
}

function resolveLogicalEdges(edges: ModelStateEdge[]) {
  return edges.map((edge) => ({
    id: edge.id,
    fromCell: edge.logicalSource?.cell ?? edge.source.cell,
    fromPort: edge.logicalSource?.port ?? edge.source.port ?? '',
    toCell: edge.target.cell,
    toPort: edge.target.port ?? '',
  }))
}

export function gradeTopology(
  state: ModelStateSnapshot,
  spec: TopologySpec,
): TopologyGradeResult {
  const errors: string[] = []
  const logicalEdges = resolveLogicalEdges(state.edges)

  if (!spec.allowExtraNodes && state.nodes.length !== spec.nodes.length) {
    errors.push(
      `Expected ${spec.nodes.length} nodes, got ${state.nodes.length}`,
    )
  }

  const candidatesBySpec = spec.nodes.map((expected) => ({
    expected,
    candidates: state.nodes.filter((actual) => matchesNode(actual, expected)),
  }))

  // Minimum Remaining Values ordering keeps isomorphic search fast.
  const ordered = [...candidatesBySpec].sort(
    (a, b) => a.candidates.length - b.candidates.length,
  )

  const usedNodeIds = new Set<string>()
  const currentMapping = new Map<string, string>()
  let bestMapping: Map<string, string> | null = null
  let bestNodeCount = -1
  let bestEdgeCount = -1
  let exactEdgeHit = false

  function countSatisfiedEdges(mapping: Map<string, string>): number {
    let count = 0
    for (const conn of spec.connections) {
      const fromId = mapping.get(conn.from.ref)
      const toId = mapping.get(conn.to.ref)
      if (!fromId || !toId) continue
      const matched = logicalEdges.some(
        (e) =>
          e.fromCell === fromId &&
          e.fromPort === conn.from.port &&
          e.toCell === toId &&
          e.toPort === conn.to.port,
      )
      if (matched) count++
    }
    return count
  }

  function search(depth: number) {
    if (exactEdgeHit) return
    if (depth === ordered.length) {
      const edgeCount = countSatisfiedEdges(currentMapping)
      const nodeCount = currentMapping.size
      if (
        nodeCount > bestNodeCount ||
        (nodeCount === bestNodeCount && edgeCount > bestEdgeCount)
      ) {
        bestNodeCount = nodeCount
        bestEdgeCount = edgeCount
        bestMapping = new Map(currentMapping)
      }
      if (
        nodeCount === spec.nodes.length &&
        edgeCount === spec.connections.length
      ) {
        exactEdgeHit = true
      }
      return
    }

    const { expected, candidates } = ordered[depth]
    let triedAny = false
    for (const candidate of candidates) {
      if (usedNodeIds.has(candidate.id)) continue
      triedAny = true
      usedNodeIds.add(candidate.id)
      currentMapping.set(expected.ref, candidate.id)
      search(depth + 1)
      currentMapping.delete(expected.ref)
      usedNodeIds.delete(candidate.id)
      if (exactEdgeHit) return
    }
    if (!triedAny) {
      search(depth + 1)
    }
  }

  search(0)

  const finalMapping: Map<string, string> = bestMapping ?? new Map<string, string>()
  const matchedNodes = finalMapping.size
  const matchedEdges = Math.max(0, bestEdgeCount)

  for (const expected of spec.nodes) {
    if (!finalMapping.has(expected.ref)) {
      errors.push(
        `Missing node "${expected.ref}" (${expected.type}${
          expected.angle !== undefined ? `, angle=${expected.angle}` : ''
        })`,
      )
    }
  }

  for (const conn of spec.connections) {
    const fromId = finalMapping.get(conn.from.ref)
    const toId = finalMapping.get(conn.to.ref)
    const ok =
      Boolean(fromId && toId) &&
      logicalEdges.some(
        (e) =>
          e.fromCell === fromId &&
          e.fromPort === conn.from.port &&
          e.toCell === toId &&
          e.toPort === conn.to.port,
      )
    if (!ok) {
      errors.push(
        `Missing connection ${conn.from.ref}.${conn.from.port} -> ${conn.to.ref}.${conn.to.port}`,
      )
    }
  }

  if (spec.solver) {
    for (const [key, expected] of Object.entries(spec.solver)) {
      const actual = state.solver?.[key]
      const actualText = scalarToString(actual)
      if (
        actual === undefined ||
        actual === null ||
        actualText.trim() !== expected.trim()
      ) {
        errors.push(
          `Solver mismatch "${key}": expected "${expected}", got "${actualText}"`,
        )
      }
    }
  }

  return {
    passed: errors.length === 0,
    nodeMapping:
      finalMapping.size > 0 ? Object.fromEntries(finalMapping) : null,
    matchedNodes,
    expectedNodes: spec.nodes.length,
    matchedEdges,
    expectedEdges: spec.connections.length,
    errors,
  }
}

function boxesOverlap(a: NodeBox, b: NodeBox, margin = 1): boolean {
  return (
    a.x + margin < b.x + b.width &&
    b.x + margin < a.x + a.width &&
    a.y + margin < b.y + b.height &&
    b.y + margin < a.y + a.height
  )
}

function orientation(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}

function segmentsProperlyIntersect(
  a1: Point,
  a2: Point,
  b1: Point,
  b2: Point,
): boolean {
  if (
    Math.max(a1.x, a2.x) <= Math.min(b1.x, b2.x) ||
    Math.max(b1.x, b2.x) <= Math.min(a1.x, a2.x) ||
    Math.max(a1.y, a2.y) <= Math.min(b1.y, b2.y) ||
    Math.max(b1.y, b2.y) <= Math.min(a1.y, a2.y)
  ) {
    return false
  }
  const o1 = orientation(a1, a2, b1)
  const o2 = orientation(a1, a2, b2)
  const o3 = orientation(b1, b2, a1)
  const o4 = orientation(b1, b2, a2)
  return o1 * o2 < 0 && o3 * o4 < 0
}

function pointNearBox(pt: Point, box: NodeBox, pad = 4): boolean {
  return (
    pt.x >= box.x - pad &&
    pt.x <= box.x + box.width + pad &&
    pt.y >= box.y - pad &&
    pt.y <= box.y + box.height + pad
  )
}

function segmentIntersectsBoxInterior(
  p1: Point,
  p2: Point,
  box: NodeBox,
  inset = 2,
): boolean {
  const minX = box.x + inset
  const maxX = box.x + box.width - inset
  const minY = box.y + inset
  const maxY = box.y + box.height - inset
  if (minX >= maxX || minY >= maxY) return false

  // Liang-Barsky clip against inset box.
  const dx = p2.x - p1.x
  const dy = p2.y - p1.y
  let t0 = 0
  let t1 = 1
  const checks: Array<[number, number]> = [
    [-dx, p1.x - minX],
    [dx, maxX - p1.x],
    [-dy, p1.y - minY],
    [dy, maxY - p1.y],
  ]
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q <= 0) return false
      continue
    }
    const r = q / p
    if (p < 0) {
      if (r > t1) return false
      if (r > t0) t0 = r
    } else {
      if (r < t0) return false
      if (r < t1) t1 = r
    }
  }
  return t1 - t0 > 1e-4
}

export function gradeLayout(
  boxes: NodeBox[],
  polylines: EdgePolyline[],
): LayoutGradeResult {
  const details: string[] = []
  let nodeOverlaps = 0
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (boxesOverlap(boxes[i], boxes[j])) {
        nodeOverlaps++
        details.push(`Node overlap: ${boxes[i].id} <-> ${boxes[j].id}`)
      }
    }
  }

  let edgeCrossings = 0
  for (let i = 0; i < polylines.length; i++) {
    for (let j = i + 1; j < polylines.length; j++) {
      const a = polylines[i]
      const b = polylines[j]
      if (a.sourceKey && a.sourceKey === b.sourceKey) continue
      let crossed = false
      for (let sa = 0; sa + 1 < a.points.length && !crossed; sa++) {
        for (let sb = 0; sb + 1 < b.points.length && !crossed; sb++) {
          if (
            segmentsProperlyIntersect(
              a.points[sa],
              a.points[sa + 1],
              b.points[sb],
              b.points[sb + 1],
            )
          ) {
            crossed = true
          }
        }
      }
      if (crossed) {
        edgeCrossings++
        details.push(`Edge crossing: ${a.id} x ${b.id}`)
      }
    }
  }

  let edgeNodeCollisions = 0
  for (const line of polylines) {
    if (line.points.length < 2) continue
    const start = line.points[0]
    const end = line.points[line.points.length - 1]
    for (const box of boxes) {
      if (pointNearBox(start, box) || pointNearBox(end, box)) continue
      for (let s = 0; s + 1 < line.points.length; s++) {
        if (segmentIntersectsBoxInterior(line.points[s], line.points[s + 1], box)) {
          edgeNodeCollisions++
          details.push(`Edge ${line.id} collides with node ${box.id}`)
          break
        }
      }
    }
  }

  return {
    passed: nodeOverlaps === 0 && edgeNodeCollisions === 0,
    nodeOverlaps,
    edgeCrossings,
    edgeNodeCollisions,
    details,
  }
}

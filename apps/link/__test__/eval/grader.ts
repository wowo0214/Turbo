export interface ModelStateNode {
  id: string
  type: string
  parameters: Record<string, unknown>
  maskParam?: Record<string, unknown>
}

export interface ModelStateEdge {
  id: string
  source: { cell: string; port?: string } | null
  target: { cell: string; port?: string }
}

export interface LayerSnapshot {
  nodes: ModelStateNode[]
  edges: ModelStateEdge[]
}

export interface ModelStateSnapshot extends LayerSnapshot {
  subGraphs?: Record<string, LayerSnapshot>
}

export interface LayerTopologySpec {
  nodes: ExpectedNodeSpec[]
  connections: ExpectedConnectionSpec[]
}

export interface ExpectedNodeSpec {
  ref: string
  type: string
  parameters?: Record<string, string>
  maskParam?: Record<string, string>
  subGraph?: LayerTopologySpec
}

export interface ExpectedConnectionSpec {
  from: { ref: string; port: string }
  to: { ref: string; port: string }
}

export interface TopologySpec extends LayerTopologySpec {
  id: string
  name: string
  prompt: string
}

export interface TopologyGradeResult {
  passed: boolean
  errors: string[]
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

function matchesRecord(
  actual: Record<string, unknown> | undefined,
  expected: Record<string, string> | undefined,
): boolean {
  if (!expected) return true
  if (!actual) return false
  for (const [key, expectedValue] of Object.entries(expected)) {
    const actualValue = actual[key]
    if (
      actualValue === undefined ||
      actualValue === null ||
      scalarToString(actualValue).trim() !== expectedValue.trim()
    ) {
      return false
    }
  }
  return true
}

function matchesFingerprint(
  state: LayerSnapshot,
  spec: LayerTopologySpec,
): boolean {
  if (
    state.nodes.length !== spec.nodes.length ||
    state.edges.length !== spec.connections.length
  ) {
    return false
  }
  const typeCounts = new Map<string, number>()
  for (const node of state.nodes) {
    typeCounts.set(node.type, (typeCounts.get(node.type) ?? 0) + 1)
  }
  for (const expected of spec.nodes) {
    const remaining = (typeCounts.get(expected.type) ?? 0) - 1
    if (remaining < 0) return false
    typeCounts.set(expected.type, remaining)
  }
  return true
}

function matchesShallowNode(
  node: ModelStateNode,
  spec: ExpectedNodeSpec,
): boolean {
  return (
    node.type === spec.type &&
    matchesRecord(node.parameters, spec.parameters) &&
    matchesRecord(node.maskParam, spec.maskParam)
  )
}

function gradeLayer(
  state: LayerSnapshot,
  spec: LayerTopologySpec,
  subGraphs: Record<string, LayerSnapshot>,
  memo: Map<string, TopologyGradeResult>,
  pathPrefix: string,
): TopologyGradeResult {
  const errors: string[] = []

  if (state.nodes.length !== spec.nodes.length) {
    errors.push(
      `${pathPrefix}Expected ${spec.nodes.length} nodes, got ${state.nodes.length}`,
    )
  }

  function gradeChildSubGraph(
    actualId: string,
    expectedRef: string,
    childSpec: LayerTopologySpec,
  ): TopologyGradeResult {
    const childPath = `${pathPrefix}${expectedRef}/`
    const cacheKey = `${actualId}::${childPath}`
    const cached = memo.get(cacheKey)
    if (cached) return cached

    const childState = subGraphs[actualId]
    if (!childState) {
      const missingResult: TopologyGradeResult = {
        passed: false,
        errors: [`${childPath}Missing subGraph for node "${actualId}"`],
      }
      memo.set(cacheKey, missingResult)
      return missingResult
    }

    // Fingerprint pruning avoids unnecessary recursive DFS on mismatched subgraphs.
    if (!matchesFingerprint(childState, childSpec)) {
      const prunedResult: TopologyGradeResult = {
        passed: false,
        errors: [
          `${childPath}SubGraph structure mismatch (expected ${childSpec.nodes.length} nodes / ${childSpec.connections.length} edges, got ${childState.nodes.length} nodes / ${childState.edges.length} edges)`,
        ],
      }
      memo.set(cacheKey, prunedResult)
      return prunedResult
    }

    const result = gradeLayer(childState, childSpec, subGraphs, memo, childPath)
    memo.set(cacheKey, result)
    return result
  }

  const candidatesBySpec = spec.nodes.map((expected) => ({
    expected,
    candidates: state.nodes.filter((actual) => {
      if (!matchesShallowNode(actual, expected)) return false
      if (!expected.subGraph) return true
      return gradeChildSubGraph(actual.id, expected.ref, expected.subGraph)
        .passed
    }),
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

  function compareEdges(mapping: Map<string, string>) {
    const remaining = [...state.edges]
    const missing = spec.connections.filter(({ from, to }) => {
      const fromId = mapping.get(from.ref)
      const toId = mapping.get(to.ref)
      if (!fromId || !toId) return true
      const index = remaining.findIndex(
        (edge) =>
          edge.source !== null &&
          edge.source.cell === fromId &&
          (edge.source.port ?? '') === from.port &&
          edge.target.cell === toId &&
          (edge.target.port ?? '') === to.port,
      )
      if (index < 0) return true
      remaining.splice(index, 1)
      return false
    })
    return { missing, remaining }
  }

  function search(depth: number) {
    if (exactEdgeHit) return
    if (depth === ordered.length) {
      const edgeCount =
        spec.connections.length - compareEdges(currentMapping).missing.length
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

  const finalMapping: Map<string, string> =
    bestMapping ?? new Map<string, string>()
  for (const expected of spec.nodes) {
    if (!finalMapping.has(expected.ref)) {
      errors.push(
        `${pathPrefix}Missing matching node "${expected.ref}" ${JSON.stringify(expected.parameters ?? {})} (${expected.type})`,
      )
    }
  }

  const { missing, remaining } = compareEdges(finalMapping)
  for (const { from, to } of missing) {
    errors.push(
      `${pathPrefix}Missing connection ${from.ref}.${from.port} -> ${to.ref}.${to.port}`,
    )
  }
  for (const edge of remaining) {
    const from = edge.source
      ? `${edge.source.cell}.${edge.source.port ?? ''}`
      : 'null'
    errors.push(
      `${pathPrefix}Unexpected connection ${from} -> ${edge.target.cell}.${edge.target.port ?? ''}`,
    )
  }

  return {
    passed: errors.length === 0,
    errors,
  }
}

export function gradeTopology(
  state: ModelStateSnapshot,
  spec: LayerTopologySpec,
): TopologyGradeResult {
  return gradeLayer(state, spec, state.subGraphs ?? {}, new Map(), '')
}

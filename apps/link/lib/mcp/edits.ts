import { ensureRoutingReady, routeEdgesImmediately } from 'libavoid-js/x6'
import { z } from 'zod'
import { GRAPH_PAGE_WIDTH, GRAPH_PAGE_HEIGHT } from '@/assets/constant'
import { getEdgeAppearanceAttrs } from '@/assets/x6Model'
import { getCatalogBlock } from '@/lib/client/blocks'
import { arrangeGraph } from '@/lib/graph/layout/auto-arrange'
import { parseBlockParameter } from '@/lib/graph/params/block-parameter-rules'
import { setModuleLabelVisibility } from '@/lib/graph/view/module-label-visibility'
import { flushGraphRendering } from '@/lib/graph/view/rendering'
import { createCommonService } from '@/lib/services/commonService'
import { createInteractiveService } from '@/lib/services/interactiveService'
import { useConfigStore } from '@/store/configStore'
import { useSubGraphStore } from '@/store/subGraphStore'
import { pageTool } from './register'
import type { Graph, Edge, Node } from '@antv/x6'

const key = z.string().min(1).max(128)
const endpoint = z.strictObject({ node: key, port: key })
const agentChoice = z
  .strictObject({
    requested: z.string(),
    applied: z.string(),
    reason: z.string().trim().min(1),
  })
  .describe(
    '调用方根据用户意图选择的目录替代值，以及选择理由；仅在枚举缺少原值时使用。',
  )
const editSchema = z.strictObject({
  modelId: z.union([z.string(), z.number()]),
  layerId: key,
  requestId: key.describe(
    '由 link_get_model_state 或上一批成功编辑回执返回的 nextRequestId。',
  ),
  nodes: z
    .array(
      z.strictObject({
        ref: key,
        type: key,
        label: key.optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        angle: z
          .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
          .optional(),
        labelVisibility: z.enum(['auto', 'show', 'hide']).optional(),
        parameters: z
          .record(z.string(), z.union([z.string(), agentChoice]))
          .optional(),
      }),
    )
    .max(200),
  connections: z
    .array(z.strictObject({ from: endpoint, to: endpoint }))
    .max(500),
})
const { createPlacedNode } = createInteractiveService()
const { getPortGroup, isIONode } = createCommonService()

type EditInput = z.output<typeof editSchema>
type EditFallback = z.infer<typeof agentChoice> & {
  ref: string
  type: string
  parameter: string
}
type EditReceipt = {
  nodes: Record<string, string>
  edges: string[]
  fallbacks: EditFallback[]
  arranged: boolean
  nextRequestId: string
}
export type McpWriteSession = {
  isBusy: () => boolean
  getRequestId: () => string
  rotateRequestId: () => string
  trackWrite: <T>(run: () => Promise<T>) => Promise<T>
}
type PreparedConnection = {
  source: Node
  target: Node
  fromPort: string
  toPort: string
}

const portKey = (id: string, port: string) => JSON.stringify([id, port])

export function assertEditorTarget(
  graph: Graph,
  modelId: string | number,
  input: { modelId: string | number; layerId: string },
) {
  if (
    graph.disposed ||
    !graph.container.isConnected ||
    graph.container.closest('[inert]') ||
    input.modelId !== modelId ||
    input.layerId !== useSubGraphStore.getState().currentGraphId
  )
    throw new Error('EDITOR_CHANGED')
}

export function assertActiveEditor(
  graph: Graph,
  modelId: string | number,
  input: { modelId: string | number; layerId: string },
) {
  assertEditorTarget(graph, modelId, input)
  if (graph.model.hasActiveBatch()) throw new Error('EDITOR_BUSY')
}

function prepareEditNodes(graph: Graph, editNodes: EditInput['nodes']) {
  const fallbacks: EditFallback[] = []
  const pending = new Map<
    string,
    {
      refs: string[]
      type: string
      parameter: string
      requested: string
      options: string[]
      description: string
    }
  >()
  const prepared = new Map<
    string,
    NonNullable<ReturnType<typeof getCatalogBlock>>
  >()
  for (const spec of editNodes) {
    if (prepared.has(spec.ref) || graph.getCellById(spec.ref))
      throw new Error(`重复节点引用：${spec.ref}`)
    const original = getCatalogBlock(spec.type)
    if (!original) throw new Error(`未知模块：${spec.type}`)
    const block = structuredClone(original)
    for (const [name, value] of Object.entries({
      ...block.data.paramValues,
      ...spec.parameters,
    })) {
      const options = original.data.paramOptions?.[name] ?? []
      const requested = typeof value === 'string' ? value : value.requested
      if (
        typeof value === 'string' &&
        options.length &&
        !options.includes(value)
      ) {
        const group = JSON.stringify([spec.type, name, requested, options])
        const existing = pending.get(group)
        if (existing) existing.refs.push(spec.ref)
        else
          pending.set(group, {
            refs: [spec.ref],
            type: spec.type,
            parameter: name,
            requested,
            options,
            description: original.data.description,
          })
        continue
      }
      if (
        typeof value !== 'string' &&
        (!options.length || options.includes(requested))
      )
        throw new Error(`无需枚举替代：${spec.ref}.${name}`)
      block.data.paramValues[name] = parseBlockParameter(
        original.data,
        name,
        typeof value === 'string' ? value : value.applied,
      )
      if (typeof value !== 'string')
        fallbacks.push({
          ref: spec.ref,
          type: spec.type,
          parameter: name,
          ...value,
        })
    }
    prepared.set(spec.ref, block)
  }
  if (pending.size) {
    return {
      ok: false as const,
      response: {
        error: 'PARAMETER_CHOICE_REQUIRED' as const,
        choices: [...pending.values()],
      },
    }
  }
  return { ok: true as const, prepared, fallbacks }
}

function validateEditConnections(
  graph: Graph,
  nodes: Map<string, Node>,
  rawConnections: EditInput['connections'],
) {
  const resolve = (id: string) => {
    const node = nodes.get(id) ?? graph.getCellById(id)
    if (!node?.isNode()) throw new Error(`未知节点：${id}`)
    return node
  }
  const usedInputs = new Set<string>()
  const trunks = new Map<string, Edge>()
  for (const edge of graph.getEdges()) {
    const targetId = edge.getTargetCellId()
    const targetPort = edge.getTargetPortId()
    if (targetId && targetPort) usedInputs.add(portKey(targetId, targetPort))
    if (targetId && edge.getSourcePortId())
      trunks.set(portKey(edge.getSourceCellId(), edge.getSourcePortId()), edge)
  }
  const connections: PreparedConnection[] = []
  for (const { from, to } of rawConnections) {
    const source = resolve(from.node)
    const target = resolve(to.node)
    for (const [node, endpoint, direction] of [
      [source, from, 'out'],
      [target, to, 'in'],
    ] as const) {
      const available = node
        .getPorts()
        .filter(
          (port) =>
            getPortGroup(port) === direction &&
            (direction === 'out' ||
              !usedInputs.has(portKey(node.id, port.id!))),
        )
        .map((port) => port.id)
      if (!available.includes(endpoint.port)) {
        return {
          ok: false as const,
          response: {
            error:
              direction === 'in' &&
              usedInputs.has(portKey(node.id, endpoint.port))
                ? ('INPUT_OCCUPIED' as const)
                : ('INVALID_PORT' as const),
            ref: endpoint.node,
            port: endpoint.port,
            direction,
            available,
          },
        }
      }
    }
    usedInputs.add(portKey(target.id, to.port))
    connections.push({ source, target, fromPort: from.port, toPort: to.port })
  }
  return { ok: true as const, connections, trunks }
}

function commitEditBatch(
  graph: Graph,
  nodes: Map<string, Node>,
  connections: PreparedConnection[],
  trunks: Map<string, Edge>,
) {
  const edges: Edge[] = []
  graph.startBatch('link-apply-edits')
  try {
    for (const node of nodes.values())
      graph.addNode(node, { defaultSubsystem: true })
    for (const { source, target, fromPort, toPort } of connections) {
      const trunkKey = portKey(source.id, fromPort)
      const trunk = trunks.get(trunkKey)
      const edge = graph.addEdge({
        source: trunk
          ? {
              cell: trunk.id,
              anchor: { name: 'ratio', args: { ratio: 0.5 } },
            }
          : { cell: source.id, port: fromPort },
        target: { cell: target.id, port: toPort },
        attrs: getEdgeAppearanceAttrs(true, true),
      })
      if (!trunk) trunks.set(trunkKey, edge)
      edges.push(edge)
    }
    flushGraphRendering(graph)
    if (edges.length)
      routeEdgesImmediately(graph, edges, {
        reason: 'connect',
        force: true,
        normalizeBranch: true,
      })
  } catch (error) {
    if (!graph.disposed) {
      graph.removeCells(
        [...edges.reverse(), ...nodes.values()].filter((cell) =>
          graph.hasCell(cell),
        ),
      )
    }
    throw error
  } finally {
    if (!graph.disposed) graph.stopBatch('link-apply-edits')
  }
  return edges
}

export function editTool(
  graph: Graph,
  modelId: string | number,
  session: McpWriteSession,
) {
  type EditResult =
    | EditReceipt
    | (EditReceipt & { layoutError: string })
    | { error: string; [key: string]: unknown }
  const applied = new Map<
    string,
    { fingerprint: string; promise: Promise<EditResult> | null }
  >()
  return pageTool(
    'link_apply_edits',
    '在当前可编辑图层批量添加模块和指定端口的连线。requestId 必须使用 link_get_model_state 或上一批成功回执返回的 nextRequestId（预检未写入时可修正参数后继续使用原 requestId；超时重发原请求会幂等返回原回执）。建图后自动排列整个活动图层；可省略初始中心坐标 x/y。angle 为绝对角度。node 可引用本批 ref 或已有节点 ID。重复输出生成分支线。无效端口会返回 ref、port、direction、available。PARAMETER_CHOICE_REQUIRED 的 choices 按等价冲突列出 refs，本批尚未写入。枚举缺少请求值（含默认值）时，结合模块说明、用户意图和候选项判断是否可以近似替代。能说明语义依据时通过 parameters 对应字段提交 {requested, applied, reason}；语义不清或影响运算结果时向用户确认。完成后逐项说明回执 fallbacks。arranged 为 false 时编辑已提交，可单独调用 link_auto_arrange。',
    editSchema,
    false,
    async (edit, signal) => {
      assertEditorTarget(graph, modelId, edit)
      const fingerprint = JSON.stringify(edit)
      const previous = applied.get(edit.requestId)
      if (previous?.promise) {
        if (previous.fingerprint !== fingerprint)
          throw new Error('REQUEST_ID_CONFLICT')
        const result = await previous.promise
        assertEditorTarget(graph, modelId, edit)
        if (!('error' in result)) {
          if (result.nextRequestId !== session.getRequestId()) {
            if (applied.get(edit.requestId) === previous)
              applied.delete(edit.requestId)
            throw new Error('STALE_OR_INVALID_REQUEST_ID')
          }
          if (
            ![...Object.values(result.nodes), ...result.edges].every((id) =>
              graph.getCellById(id),
            )
          )
            throw new Error('PREVIOUS_EDIT_CHANGED')
        }
        return result
      }
      if (session.isBusy() || graph.model.hasActiveBatch())
        throw new Error('EDITOR_BUSY')
      if (edit.requestId !== session.getRequestId())
        throw new Error('STALE_OR_INVALID_REQUEST_ID')

      for (const id of applied.keys()) {
        if (id !== edit.requestId) applied.delete(id)
      }
      let committed = false
      const entry = { fingerprint, promise: null as Promise<EditResult> | null }
      applied.set(edit.requestId, entry)
      const promise: Promise<EditResult> = session.trackWrite(async () => {
        try {
          if (edit.connections.length) await ensureRoutingReady()
          signal?.throwIfAborted()
          assertActiveEditor(graph, modelId, edit)
          const nodePrep = prepareEditNodes(graph, edit.nodes)
          if (!nodePrep.ok) return nodePrep.response
          const nodes = new Map<string, Node>()
          const batchIOLabels: string[] = []
          for (const spec of edit.nodes) {
            const block = nodePrep.prepared.get(spec.ref)!
            const node = createPlacedNode(
              graph,
              block,
              spec.x ?? GRAPH_PAGE_WIDTH / 2 + (nodes.size % 8) * 100,
              spec.y ??
                GRAPH_PAGE_HEIGHT / 2 + Math.floor(nodes.size / 8) * 100,
              batchIOLabels,
            )
            if (spec.angle) node.rotate(spec.angle, { absolute: true })
            if (spec.labelVisibility)
              setModuleLabelVisibility(node, spec.labelVisibility)
            if (spec.label) node.attr('label/text', spec.label)
            if (isIONode(node)) {
              const ioLabel = node.attr<string>('label/text')
              if (ioLabel) batchIOLabels.push(ioLabel)
            }
            nodes.set(spec.ref, node)
          }
          const connCheck = validateEditConnections(
            graph,
            nodes,
            edit.connections,
          )
          if (!connCheck.ok) return connCheck.response
          const edges = commitEditBatch(
            graph,
            nodes,
            connCheck.connections,
            connCheck.trunks,
          )
          let arranged = false
          let layoutError: string | undefined
          if (nodes.size || edges.length) {
            try {
              arranged = await arrangeGraph(
                graph,
                useConfigStore.getState().autoLayoutAlgorithm,
              )
            } catch (error) {
              layoutError =
                error instanceof Error ? error.message : String(error)
            }
          }
          assertEditorTarget(graph, modelId, edit)
          const receipt: EditReceipt = {
            nodes: Object.fromEntries(
              [...nodes].map(([ref, node]) => [ref, node.id]),
            ),
            edges: edges.map((edge) => edge.id),
            fallbacks: nodePrep.fallbacks,
            arranged,
            nextRequestId: session.rotateRequestId(),
          }
          committed = true
          return layoutError !== undefined
            ? { ...receipt, layoutError }
            : receipt
        } finally {
          if (!committed && applied.get(edit.requestId) === entry)
            applied.delete(edit.requestId)
        }
      })
      entry.promise = promise
      const result = await promise
      signal?.throwIfAborted()
      return result
    },
  )
}

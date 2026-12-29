import { ensureRoutingReady, routeEdgesImmediately } from 'libavoid-js/x6'
import { z } from 'zod'
import { fetchBlockResources, getCatalogBlock } from '@/lib/client/blocks'
import { captureCommittedGraph } from '@/lib/graph/edge/committed-graph'
import { arrangeGraph } from '@/lib/graph/layout/auto-arrange'
import {
  updateBlockParameters,
  syncBlockParameterView,
} from '@/lib/graph/params/block-param'
import {
  parameterRules,
  parseBlockParameter,
} from '@/lib/graph/params/block-parameter-rules'
import { FIXED_SOLVERS, VARIABLE_SOLVERS } from '@/lib/graph/params/solvers'
import {
  canSetModuleLabelVisibility,
  getModuleLabelVisibility,
  setModuleLabelVisibility,
} from '@/lib/graph/view/module-label-visibility'
import { addTextAnnotation } from '@/lib/interaction/annotation'
import {
  getNodeFlipAxis,
  rotateNodesWithRouting,
} from '@/lib/interaction/context-menu'
import { createCommonService } from '@/lib/services/commonService'
import { createInteractiveService } from '@/lib/services/interactiveService'
import { useConfigStore } from '@/store/configStore'
import { useInterpreterStore } from '@/store/interpreterStore'
import { useSubGraphStore } from '@/store/subGraphStore'
import { assertActiveEditor, assertEditorTarget, editTool } from './edits'
import { pageTool, registerPageTools } from './register'
import type { BlockData } from '@/lib/schemas/stencil'
import type { Graph, Scroller } from '@antv/x6'

const commonService = createCommonService()
const { createCatalogNode, zoomToFitWithVirtual } = createInteractiveService()

export function registerModelState(
  graph: Graph,
  modelId: string | number,
  modelName: string,
  writable: boolean,
) {
  let revision = 0
  function mintRequestId() {
    revision += 1
    const suffix = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('')
    return `req_${revision}_${suffix}`
  }
  let currentRequestId = mintRequestId()
  let writing = false
  let mutatedDuringWrite = false
  let activeWrite: Promise<unknown> | null = null

  function rotateRequestId() {
    mutatedDuringWrite = false
    currentRequestId = mintRequestId()
    return currentRequestId
  }
  function onGraphMutation() {
    if (writing) mutatedDuringWrite = true
    else rotateRequestId()
  }
  graph.on('history:change', onGraphMutation)
  const unsubLayer = useSubGraphStore.subscribe((state, prev) => {
    if (state.currentGraphId !== prev.currentGraphId) onGraphMutation()
  })

  function trackWrite<T>(run: () => Promise<T>): Promise<T> {
    writing = true
    mutatedDuringWrite = false
    const task = (async () => {
      try {
        return await run()
      } finally {
        if (mutatedDuringWrite) rotateRequestId()
        writing = false
        activeWrite = null
      }
    })()
    activeWrite = task
    return task
  }

  const tools = [
    pageTool(
      'link_get_model_state',
      '读取当前模型及活动图层的节点、参数、端口、实际连线及下一次编辑所需的 nextRequestId。',
      z.strictObject({}),
      true,
      async () => {
        while (activeWrite) await activeWrite.catch(() => undefined)
        if (
          graph.disposed ||
          !graph.container.isConnected ||
          graph.container.closest('[inert]')
        )
          return { error: 'EDITOR_INACTIVE' }
        const { currentGraphId, subGraphs } = useSubGraphStore.getState()
        const { cells } = captureCommittedGraph(graph)
        const nodes = []
        const edges = []
        for (const cell of cells) {
          const view = cell.id && graph.getCellById(cell.id)
          if (view && view.isEdge()) {
            const upstream = commonService.resolveSourceFromUpstreamEdge(view)
            edges.push({
              id: cell.id,
              source: upstream
                ? { cell: upstream.cell.id, port: upstream.portId }
                : null,
              target: cell.target,
            })
          } else {
            nodes.push({
              id: cell.id,
              type: commonService.getNodeType(cell),
              angle: view && view.isNode() ? view.getAngle() : undefined,
              label: cell.attrs?.label?.text,
              labelVisibility:
                view && view.isNode() && canSetModuleLabelVisibility(view)
                  ? getModuleLabelVisibility(view)
                  : undefined,
              parameters: cell.data?.paramValues ?? {},
              ports:
                view && view.isNode()
                  ? view.getPorts().map(({ id, group }) => ({ id, group }))
                  : [],
            })
          }
        }
        return {
          modelId,
          modelName,
          layerId: currentGraphId,
          nextRequestId: currentRequestId,
          solver: useInterpreterStore.getState().config,
          zoomPercent: Math.round(graph.zoom() * 100),
          canUndo: graph.canUndo(),
          canRedo: graph.canRedo(),
          layerName: subGraphs[currentGraphId]?.name,
          nodes,
          edges,
        }
      },
    ),
    pageTool(
      'link_search_blocks',
      '按目录类型或标题查找模块、默认参数和初始端口。',
      z.strictObject({ query: z.string().max(100) }),
      true,
      async ({ query }, signal) => {
        const { blocks } = await fetchBlockResources(
          signal ?? new AbortController().signal,
          useSubGraphStore.getState().catalogVersion,
        )
        const types = new Map(blocks.map((entry) => [entry.type, entry.block]))
        const search = query.toLowerCase()
        return [...types]
          .filter(([type, block]) =>
            [type, block.data.title].some((text) =>
              text.toLowerCase().includes(search),
            ),
          )
          .map(([type, block]) => ({
            type,
            label: block.data.title,
            description: block.data.description,
            parameters: block.data.paramValues,
            options: block.data.paramOptions,
            rules: Object.fromEntries(
              Object.keys(block.data.paramValues).map((key) => [
                key,
                parameterRules(block.data, key),
              ]),
            ),
            ports: createCatalogNode(block)
              .getPorts()
              .map(({ id, group }) => ({ id, group })),
          }))
      },
    ),
  ]
  const target = z.strictObject({
    modelId: z.union([z.number(), z.string()]),
    layerId: z.string(),
  })
  function checkTarget(input: z.infer<typeof target>) {
    assertActiveEditor(graph, modelId, input)
    if (writing) throw new Error('EDITOR_BUSY')
  }
  function runExclusiveWrite<T>(
    input: z.infer<typeof target>,
    fn: () => Promise<T>,
  ): Promise<T> {
    checkTarget(input)
    return trackWrite(fn)
  }
  tools.push(
    pageTool(
      'link_viewport',
      '调整当前画布视图。zoom_in 放大、zoom_out 缩小、fit 完整显示图。返回实际缩放百分比。',
      target.extend({ action: z.enum(['zoom_in', 'zoom_out', 'fit']) }),
      false,
      (input) => {
        checkTarget(input)
        if (input.action === 'fit') zoomToFitWithVirtual(graph, { padding: 16 })
        else graph.zoom(input.action === 'zoom_in' ? 0.1 : -0.1)
        return { zoomPercent: Math.round(graph.zoom() * 100) }
      },
    ),
  )
  if (writable) {
    tools.push(
      editTool(graph, modelId, {
        isBusy: () => writing,
        getRequestId: () => currentRequestId,
        rotateRequestId,
        trackWrite,
      }),
      pageTool(
        'link_history',
        '撤销或重做当前画布的上一步编辑，返回是否执行及当前可撤销、可重做状态。',
        target.extend({ action: z.enum(['undo', 'redo']) }),
        false,
        (input) => {
          checkTarget(input)
          const changed =
            input.action === 'undo' ? graph.canUndo() : graph.canRedo()
          if (changed) graph[input.action]()
          return { changed, canUndo: graph.canUndo(), canRedo: graph.canRedo() }
        },
      ),
      pageTool(
        'link_add_annotation',
        '在当前图层添加可撤销的文字注解。nearNodeId 将注解放在指定模块下方；也可传 position 指定画布坐标，两者省略则放在当前视口中心。注解可在模型状态中按 ID 和 label 读回。',
        target.extend({
          text: z.string().trim().min(1),
          nearNodeId: z.string().optional(),
          position: z.strictObject({ x: z.number(), y: z.number() }).optional(),
        }),
        false,
        (input) => {
          checkTarget(input)
          if (input.nearNodeId && input.position)
            throw new Error('AMBIGUOUS_POSITION')
          let point = input.position
          if (input.nearNodeId) {
            const anchor = graph.getCellById(input.nearNodeId)
            if (!anchor?.isNode()) throw new Error('UNKNOWN_NODE')
            const box = anchor.getBBox().bbox(anchor.getAngle())
            point = { x: box.x, y: box.bottom + 24 }
          }
          if (!point) {
            const viewport =
              graph.getPlugin<Scroller>('scroller')?.container ??
              graph.container
            const rect = viewport.getBoundingClientRect()
            point = graph.clientToLocal(
              rect.left + rect.width / 2,
              rect.top + rect.height / 2,
            )
          }
          const note = addTextAnnotation(graph, point, input.text)
          return {
            nodeId: note.id,
            text: input.text,
            position: note.getPosition(),
          }
        },
      ),
      pageTool(
        'link_update_parameters',
        '按节点 ID 修改指定参数，保留其他参数和连线。移除已连接端口时返回 CONNECTED_PORT_IN_USE。',
        target.extend({
          nodeId: z.string(),
          parameters: z.record(z.string(), z.string()),
        }),
        false,
        async (input, signal) =>
          runExclusiveWrite(input, async () => {
            await ensureRoutingReady()
            signal?.throwIfAborted()
            assertActiveEditor(graph, modelId, input)
            const node = graph.getCellById(input.nodeId)
            if (!node?.isNode()) throw new Error('UNKNOWN_NODE')
            const data = node.getData<BlockData>()
            const catalog =
              typeof data?.type === 'string' && getCatalogBlock(data.type)
            if (!catalog) throw new Error('UNKNOWN_BLOCK')
            const next = { ...data.paramValues }
            for (const [key, value] of Object.entries(input.parameters))
              next[key] = parseBlockParameter(
                { ...data, paramOptions: catalog.data.paramOptions },
                key,
                value,
              )
            const candidate = node.clone()
            candidate.setData({ paramValues: next })
            syncBlockParameterView(candidate)
            for (const edge of graph.getConnectedEdges(node)) {
              for (const end of ['source', 'target'] as const) {
                const terminal = edge.getTerminal(end)
                if (
                  'cell' in terminal &&
                  terminal.cell === node.id &&
                  terminal.port &&
                  !candidate.getPort(terminal.port)
                )
                  return {
                    error: 'CONNECTED_PORT_IN_USE',
                    nodeId: node.id,
                    port: terminal.port,
                    edgeId: edge.id,
                  }
              }
            }
            await updateBlockParameters(graph, node, next)
            signal?.throwIfAborted()
            assertEditorTarget(graph, modelId, input)
            return {
              nodeId: node.id,
              parameters: node.getData<BlockData>().paramValues,
            }
          }),
      ),
      pageTool(
        'link_reconnect_edge',
        '按现有连线 ID 将目标改接到指定节点的空闲输入端口。保持原信号源、分支及连线 ID。',
        target.extend({
          edgeId: z.string(),
          to: z.strictObject({ node: z.string(), port: z.string() }),
        }),
        false,
        async (input, signal) =>
          runExclusiveWrite(input, async () => {
            await ensureRoutingReady()
            signal?.throwIfAborted()
            assertActiveEditor(graph, modelId, input)
            const edge = graph.getCellById(input.edgeId)
            const node = graph.getCellById(input.to.node)
            if (
              !edge?.isEdge() ||
              !commonService.resolveSourceFromUpstreamEdge(edge)
            )
              throw new Error('UNKNOWN_SIGNAL_EDGE')
            if (!node?.isNode()) throw new Error('UNKNOWN_NODE')
            const occupied = new Set(
              graph
                .getIncomingEdges(node)
                ?.filter((other) => other.id !== edge.id)
                .map((other) => other.getTargetPortId()),
            )
            const available = node
              .getPorts()
              .filter(
                (p) =>
                  commonService.getPortGroup(p) === 'in' &&
                  p.id &&
                  !occupied.has(p.id),
              )
              .map((p) => p.id)
            if (!available.includes(input.to.port))
              return {
                error: occupied.has(input.to.port)
                  ? 'INPUT_OCCUPIED'
                  : 'INVALID_PORT',
                ...input.to,
                available,
              }
            const previous = edge.getTarget()
            graph.startBatch('link-reconnect')
            try {
              edge.setTarget({ cell: node.id, port: input.to.port })
              routeEdgesImmediately(graph, graph.getEdges(), {
                reason: 'connect',
                force: true,
              })
            } catch (error) {
              if (!graph.disposed && graph.hasCell(edge))
                edge.setTarget(previous)
              throw error
            } finally {
              if (!graph.disposed) graph.stopBatch('link-reconnect')
            }
            return { edgeId: edge.id, previous, target: edge.getTarget() }
          }),
      ),
      pageTool(
        'link_flip_nodes',
        '沿指定轴将当前图层的模块翻转一次并重排连线。水平朝向模块用 horizontal，垂直朝向模块用 vertical。重复调用会翻回，先读取 angle。',
        target.extend({
          nodeIds: z.array(z.string()).min(1).max(200),
          axis: z.enum(['horizontal', 'vertical']),
        }),
        false,
        async (input, signal) =>
          runExclusiveWrite(input, async () => {
            await ensureRoutingReady()
            signal?.throwIfAborted()
            assertActiveEditor(graph, modelId, input)
            const nodes = [...new Set(input.nodeIds)].map((id) => {
              const node = graph.getCellById(id)
              if (!node?.isNode() || getNodeFlipAxis(node) !== input.axis)
                throw new Error('INVALID_FLIP_AXIS: ' + id)
              return node
            })
            await rotateNodesWithRouting(graph, nodes, 180)
            signal?.throwIfAborted()
            assertEditorTarget(graph, modelId, input)
            return {
              nodes: nodes.map((node) => ({
                id: node.id,
                angle: node.getAngle(),
              })),
            }
          }),
      ),
      pageTool(
        'link_set_label_visibility',
        '将指定模块名称设为自动、显示或隐藏。nodeIds 使用当前图层的节点 ID。',
        target.extend({
          nodeIds: z.array(z.string()).min(1).max(200),
          visibility: z.enum(['auto', 'show', 'hide']),
        }),
        false,
        (input) => {
          checkTarget(input)
          const nodes = [...new Set(input.nodeIds)].map((id) => {
            const node = graph.getCellById(id)
            if (!node?.isNode() || !canSetModuleLabelVisibility(node))
              throw new Error('INVALID_MODULE: ' + id)
            return node
          })
          for (const node of nodes)
            setModuleLabelVisibility(node, input.visibility)
          return { updated: nodes.length, visibility: input.visibility }
        },
      ),
      pageTool(
        'link_auto_arrange',
        '按编辑器配置自动排列当前图层模块并重新布线，等待排列完成。',
        target,
        false,
        async (input, signal) =>
          runExclusiveWrite(input, async () => {
            await ensureRoutingReady()
            signal?.throwIfAborted()
            assertActiveEditor(graph, modelId, input)
            const method = useConfigStore.getState().autoLayoutAlgorithm
            const arranged = await arrangeGraph(graph, method)
            signal?.throwIfAborted()
            assertEditorTarget(graph, modelId, input)
            if (!arranged) throw new Error('ARRANGE_INCOMPLETE')
            return { arranged: true, method }
          }),
      ),
      pageTool(
        'link_set_solver',
        '设置当前模型的步长类型和仿真求解器。fixedStep 可选。',
        target.extend({
          step: z.enum(['VariableStep', 'FixedStep']),
          solver: z.string(),
          fixedStep: z.string().min(1).optional(),
        }),
        false,
        (input) => {
          checkTarget(input)
          const fixed = input.step === 'FixedStep'
          const choices = fixed ? FIXED_SOLVERS : VARIABLE_SOLVERS
          if (!choices.some(([value]) => value === input.solver))
            throw new Error('INVALID_SOLVER')
          if (!fixed && input.fixedStep !== undefined)
            throw new Error('FIXED_STEP_REQUIRES_FIXED_SOLVER')
          const { config, setConfig } = useInterpreterStore.getState()
          const SimFixedStep = fixed
            ? (input.fixedStep ??
              (config.Step === 'FixedStep' ? config.SimFixedStep : '0.01'))
            : 'auto'
          setConfig({
            ...config,
            Step: input.step,
            SimSolver: input.solver,
            SimFixedStep,
          })
          return { Step: input.step, SimSolver: input.solver, SimFixedStep }
        },
      ),
    )
  }
  const unregister = registerPageTools(tools)
  return () => {
    graph.off('history:change', onGraphMutation)
    unsubLayer()
    unregister()
  }
}

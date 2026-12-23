import {
  captureNodeRoutes,
  ensureRoutingReady,
  finishNodeRoutes,
  isRoutingReplay,
  routeNodeEdges,
} from 'libavoid-js/x6'
import { isEqual } from 'lodash-es'
import { getCatalogBlock } from '@/lib/client/blocks'
import { blockParameterErrors } from '@/lib/graph/params/block-parameter-rules'
import { resizeBlockByParamValues } from '@/lib/graph/view/resize'
import type { BlockData } from '@/lib/schemas/stencil'
import type { EventArgs, Graph, Node } from '@antv/x6'

const UPDATE_BLOCK_PARAMS = 'update-block-params'
const DISPLAY_PARAM_BY_BLOCK_TYPE: Record<string, string> = {
  Constant: 'Value',
  Gain: 'Gain',
  Bias: 'Bias',
}

function syncBlockDisplayByParamValues(
  node: Node,
  paramValues: BlockData['paramValues'],
): void {
  const blockType = node.getData()?.blockType
  const paramName = DISPLAY_PARAM_BY_BLOCK_TYPE[blockType]
  if (!paramName) return
  const value = paramValues[paramName]
  if (value === undefined) {
    throw new Error(`${blockType}.${paramName} parameter is required`)
  }
  const text =
    blockType === 'Bias' ? `u${/^[+-]/.test(value) ? '' : '+'}${value}` : value
  node.attr('label_middle/text', text)
}

function syncBlockParameterView(node: Node) {
  const paramValues = node.getData<BlockData>()?.paramValues
  if (!paramValues || Array.isArray(paramValues)) return
  resizeBlockByParamValues(node, paramValues)
  syncBlockDisplayByParamValues(node, paramValues)
}

function createBlockParameterHandlers(graph: Graph) {
  function onAdd({ node, options }: EventArgs['node:added']) {
    if (options.groupCopy) return
    if (node.getData()?.type) syncBlockParameterView(node)
  }

  function onChange({
    node,
    previous,
    current,
  }: EventArgs['node:change:data']) {
    if (isRoutingReplay(graph)) return
    if (isEqual(previous?.paramValues, current?.paramValues)) return
    syncBlockParameterView(node)
  }

  return { onAdd, onChange }
}

export {
  createBlockParameterHandlers,
  syncBlockParameterView,
  UPDATE_BLOCK_PARAMS,
}

function getNodeRouteSignature(node: Node): string {
  return JSON.stringify({
    size: node.getSize(),
    ports: node.getPorts().map((port) => ({
      id: port.id ?? '',
      group: port.group ?? '',
      args: port.args ?? null,
    })),
  })
}

export async function updateBlockParameters(
  graph: Graph,
  node: Node,
  nextParamValues: BlockData['paramValues'],
) {
  const data = node.getData<BlockData>()
  const catalog =
    typeof data.type === 'string' ? getCatalogBlock(data.type) : undefined
  const errors = blockParameterErrors(
    {
      ...data,
      paramOptions: { ...data.paramOptions, ...catalog?.data.paramOptions },
    },
    nextParamValues,
  )
  if (errors.length) throw new Error(errors.join('；'))
  await ensureRoutingReady()
  if (graph.disposed || graph.getCellById(node.id) !== node) return
  const beforeRouteSignature = getNodeRouteSignature(node)
  graph.startBatch(UPDATE_BLOCK_PARAMS)
  captureNodeRoutes(graph, [node])
  try {
    node.setData(
      { paramValues: nextParamValues },
      { historyAction: UPDATE_BLOCK_PARAMS },
    )
    if (getNodeRouteSignature(node) !== beforeRouteSignature) {
      await routeNodeEdges(graph, [node], { reason: 'ports' })
    }
  } finally {
    if (!graph.disposed) {
      finishNodeRoutes(graph, [node])
      graph.stopBatch(UPDATE_BLOCK_PARAMS)
    }
  }
}

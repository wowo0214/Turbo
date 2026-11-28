import { isRoutingReplay } from 'libavoid-js/x6'
import { isEqual } from 'lodash-es'
import { resizeBlockByParamValues } from './resize'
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

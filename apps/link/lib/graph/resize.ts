import {
  MAX_MODULE_RESIZE_SIZE,
  STENCIL_BASE_NODE_SIZE,
} from '@/assets/constant'
import { detachRemovedPortEdges } from '@/plugin/X6patch'
import type { BlockData } from '@/lib/schemas/stencil'
import type { Node } from '@antv/x6'
import type { PortMetadata } from '@antv/x6/lib/model/port'

const SUM_PORT_SPACING = 24
const SUM_BODY_SIZE_STEP = 15
const RECT_PORT_SPACING = 20
const RECT_PORT_PADDING = 10

function resizeSumPorts(node: Node, input: string): void {
  const chars = Array.from(input)
  const gaps = Math.max(0, chars.length - 1)
  const range = Math.min(180, gaps * 90)
  const angleStep = gaps ? -range / gaps : 0
  const outputPorts = node
    .getPorts()
    .filter((port) => !port.group?.toLowerCase().startsWith('in'))
  const inputPorts: PortMetadata[] = chars.map((text, index) => {
    return {
      id: `i${index + 1}`,
      group: 'in',
      attrs: { portLabel: { text } },
      label: { position: { args: { offset: -15 } } },
    }
  })

  const ports = [...inputPorts, ...outputPorts]
  detachRemovedPortEdges(node, ports)
  node.setData({ portTexts: chars }, { deep: false })
  node.setPropByPath('ports/groups/in/position/args', {
    start: 180 + range / 2,
    step: angleStep,
    compensateRotate: true,
  })
  node.setPropByPath('ports/items', ports, {
    rewrite: true,
  })

  // 根据相邻端口的圆弧长度计算所需直径，以基础尺寸为扩容起点。
  const requiredDiameter = angleStep
    ? (360 * SUM_PORT_SPACING) / (Math.PI * Math.abs(angleStep))
    : 0
  const growth = Math.max(0, requiredDiameter - STENCIL_BASE_NODE_SIZE)
  const requiredBodySize =
    STENCIL_BASE_NODE_SIZE +
    Math.ceil(growth / SUM_BODY_SIZE_STEP) * SUM_BODY_SIZE_STEP
  const currentSize = node.getSize()
  const width = Math.max(currentSize.width, requiredBodySize)
  const height = Math.max(currentSize.height, requiredBodySize)
  if (width > currentSize.width || height > currentSize.height) {
    node.resize(width, height)
  }
}

function resizeRectMathPorts(
  node: Node,
  input: string,
  formatText: (value: string) => string,
): void {
  const portTexts = Array.from(input, formatText)
  const outputPorts = node
    .getPorts()
    .filter((port) => !port.group?.toLowerCase().startsWith('in'))
  const inputPorts: PortMetadata[] = portTexts.map((text, index) => ({
    id: `i${index + 1}`,
    group: 'in',
    attrs: { portLabel: { text } },
  }))
  const ports = [...inputPorts, ...outputPorts]
  detachRemovedPortEdges(node, ports)
  node.setData({ portTexts }, { deep: false })
  node.setPropByPath('ports/items', ports, {
    rewrite: true,
  })

  const requiredHeight =
    portTexts.length * RECT_PORT_SPACING + RECT_PORT_PADDING * 2
  const currentSize = node.getSize()
  if (requiredHeight > currentSize.height) {
    node.resize(currentSize.width, requiredHeight)
  }
}

function formatProductPortText(value: string): string {
  if (value === '*') return '×'
  if (value === '/') return '÷'
  return value
}

function resizeSignalPorts(node: Node, group: 'in' | 'out', value: string) {
  if (!/^\d+$/.test(value)) return
  const count = Number(value)
  if (count < 1 || count > MAX_MODULE_RESIZE_SIZE) return
  const currentPorts = node.getPorts()
  if (currentPorts.filter((port) => port.group === group).length === count)
    return

  const ports = [
    ...currentPorts.filter((port) => port.group !== group),
    ...Array.from({ length: count }, (_, index) => {
      const id = `${group[0]}${index + 1}`
      return node.getPort(id) ?? { id, group }
    }),
  ]
  detachRemovedPortEdges(node, ports)
  node.setPropByPath('ports/items', ports, { rewrite: true })
  const { width, height } = node.getSize()
  const requiredHeight = count * RECT_PORT_SPACING + RECT_PORT_PADDING * 2
  if (requiredHeight > height) node.resize(width, requiredHeight)
}

function resizeBlockByParamValues(
  node: Node,
  paramValues: BlockData['paramValues'],
): void {
  const blockType = node.getData()?.blockType
  if (blockType === 'Mux')
    resizeSignalPorts(node, 'in', paramValues.Inputs ?? '')
  if (blockType === 'Demux')
    resizeSignalPorts(node, 'out', paramValues.Outputs ?? '')
  const positionName = node.getPropByPath<string>(
    'ports/groups/in/position/name',
  )
  const input = paramValues.Inputs ?? ''
  if (positionName === 'ellipse') {
    resizeSumPorts(node, input)
    return
  }
  if (positionName !== 'left') return
  if (blockType === 'Add') {
    resizeRectMathPorts(node, input, (value) => value)
  }
  if (blockType === 'Product') {
    resizeRectMathPorts(node, input, formatProductPortText)
  }
}

export { resizeBlockByParamValues }

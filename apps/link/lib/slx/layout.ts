import { GRAPH_PAGE_HEIGHT, GRAPH_PAGE_WIDTH } from '@/assets/constant'
import type { SlxBlock } from './read-model'
import type { Node } from '@antv/x6'

const NODE_GAP = 32
const MAX_LAYOUT_SCALE = 3

type Point = { x: number; y: number }
type Bounds = Point & { width: number; height: number }
type LayoutEntry = {
  node: Node
  position: NonNullable<SlxBlock['position']>
}

export function applySlxOrientation(
  node: Node,
  { rotation = 0, flip }: Pick<SlxBlock, 'rotation' | 'flip'>,
) {
  if (flip) {
    const ports = node.getPorts()
    const groups = new Map<string, typeof ports>()
    for (const port of ports) {
      if (!port.group) continue
      const group = groups.get(port.group) ?? []
      group.push(port)
      groups.set(port.group, group)
    }

    // Link flips the node by 180°. Reverse vertical port order to preserve Simulink numbering.
    for (const name of groups.keys()) {
      const positions = node.getPortsPosition(name)
      if (
        new Set(Object.values(positions).map(({ position }) => position.y))
          .size < 2
      ) {
        groups.delete(name)
      }
    }
    if (groups.size) {
      node.setPropByPath(
        'ports/items',
        ports.map(
          (port) => (port.group && groups.get(port.group)?.pop()) || port,
        ),
        { rewrite: true },
      )
    }
  }

  const angle = (((rotation + (flip ? 180 : 0)) % 360) + 360) % 360
  if (angle) node.rotate(angle, { absolute: true })
}

export function layoutSlxNodes(entries: LayoutEntry[]) {
  const boxes = entries.map(({ node, position }) => {
    const body = node.getSize()
    const { width, height } = node.getBBox().bbox(node.getAngle())
    return {
      node,
      body,
      width,
      height,
      center: {
        x: position.x + (position.width ?? width) / 2,
        y: position.y + (position.height ?? height) / 2,
      },
    }
  })

  let scale = 1
  for (const [index, box] of boxes.entries()) {
    for (let next = index + 1; next < boxes.length; next++) {
      const other = boxes[next]
      const horizontal =
        ((box.width + other.width) / 2 + NODE_GAP) /
        Math.abs(box.center.x - other.center.x)
      const vertical =
        ((box.height + other.height) / 2 + NODE_GAP) /
        Math.abs(box.center.y - other.center.y)
      scale = Math.max(scale, Math.min(horizontal, vertical, MAX_LAYOUT_SCALE))
    }
  }

  function project(point: Point): Point {
    return {
      x: GRAPH_PAGE_WIDTH / 2 + point.x * scale,
      y: GRAPH_PAGE_HEIGHT / 2 + point.y * scale,
    }
  }

  const placed: Bounds[] = []
  boxes.sort((a, b) => a.center.x - b.center.x)
  for (const { node, body, width, height, center } of boxes) {
    const projected = project(center)
    const bounds = {
      x: projected.x - width / 2,
      y: projected.y - height / 2,
      width,
      height,
    }
    for (const previous of placed) {
      if (
        bounds.x >= previous.x + previous.width + NODE_GAP ||
        bounds.x + bounds.width + NODE_GAP <= previous.x ||
        bounds.y >= previous.y + previous.height + NODE_GAP ||
        bounds.y + bounds.height + NODE_GAP <= previous.y
      ) {
        continue
      }
      bounds.x = previous.x + previous.width + NODE_GAP
    }
    node.setPosition(
      bounds.x + (width - body.width) / 2,
      bounds.y + (height - body.height) / 2,
    )
    const next = placed.findIndex((previous) => previous.x > bounds.x)
    placed.splice(next < 0 ? placed.length : next, 0, bounds)
  }

  return { scale, project }
}

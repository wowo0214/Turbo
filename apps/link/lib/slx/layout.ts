import type { SlxBlock } from './read-model'
import type { Node } from '@antv/x6'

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

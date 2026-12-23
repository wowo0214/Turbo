import { Dom } from '@antv/x6'
import { getPortRouteGeometry } from 'libavoid-js/x6'
import type { OnPortRenderedArgs } from '@antv/x6/lib/graph/options'

const sideAngles = new Map([
  ['right', 0],
  ['bottom', 90],
  ['left', 180],
  ['top', -90],
])

export function renderPortHitArea({
  node,
  port,
  contentContainer,
}: OnPortRenderedArgs) {
  const magnet = port.attrs?.portBody?.magnet
  if (magnet !== true && magnet !== 'true' && magnet !== 'passive') return

  const sideAngle = sideAngles.get(port.position.name ?? '')
  let angle: number
  if (sideAngle != null) {
    const args = port.position.args
    angle = sideAngle - (args && 'angle' in args ? Number(args.angle) : 0)
  } else {
    const geometry = getPortRouteGeometry(node, port.id)
    if (!geometry || !port.group) return
    const layout = node.getPortsPosition(port.group)[port.id]
    const { x, y } = geometry.normal
    // 热区随端口容器旋转，扣除节点和端口布局已经施加的角度。
    angle = (Math.atan2(y, x) * 180) / Math.PI - node.getAngle() - layout.angle
  }

  const hit = Dom.createSvgElement('rect')
  Dom.attr(hit, {
    class: 'link-port-hit-area',
    port: port.id,
    'port-group': port.group,
    magnet: String(magnet),
    x: 0,
    y: -8,
    width: 16,
    height: 16,
    transform: `rotate(${angle})`,
    fill: 'transparent',
    stroke: 'none',
  })
  // 同级热区共享端口 ID，X6 仍用原图形计算连线锚点。
  contentContainer.after(hit)
}

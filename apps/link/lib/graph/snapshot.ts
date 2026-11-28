import { Export, Graph } from '@antv/x6'
import { EDGE_TARGET_CP_OFFSET } from '@/assets/constant'
import type { GraphJSON } from '@/lib/schemas/graph-model'
import type { ExportToImageOptions } from '@antv/x6/lib/plugin/export/type'
import '@antv/x6/es/plugin/export/api'

const SNAPSHOT_WIDTH = 800
const SNAPSHOT_HEIGHT = 600
const SNAPSHOT_PADDING = 8

type SnapshotSize = {
  width: number
  height: number
}

type SnapshotViewBox = SnapshotSize & {
  x: number
  y: number
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()))
}

function applySnapshotSimpleView(graph: Graph) {
  // 持久化的缩略图仅显示图形。
  const hiddenSelectors = [
    '.x6-node text',
    '.x6-node image',
    '.x6-node foreignObject',
    '.x6-edge text',
    '.x6-edge foreignObject',
    '.x6-port-label',
  ]

  const nodeBodies = new Set(
    graph.getNodes().map((node) => graph.findViewByCell(node)?.findOne('body')),
  )
  graph.container
    .querySelectorAll<Element>(hiddenSelectors.join(','))
    .forEach((elem) => {
      if (!nodeBodies.has(elem)) elem.setAttribute('display', 'none')
    })
}

function getSnapshotViewBox(contentArea: SnapshotViewBox): SnapshotViewBox {
  return {
    x: contentArea.x - SNAPSHOT_PADDING,
    y: contentArea.y - SNAPSHOT_PADDING,
    width: Math.max(1, contentArea.width + SNAPSHOT_PADDING * 2),
    height: Math.max(1, contentArea.height + SNAPSHOT_PADDING * 2),
  }
}

function getExportSize(viewBox: SnapshotSize): SnapshotSize {
  const ratio = viewBox.width / viewBox.height
  return ratio >= 1
    ? {
        width: SNAPSHOT_WIDTH,
        height: Math.max(1, Math.round(SNAPSHOT_WIDTH / ratio)),
      }
    : {
        width: Math.max(1, Math.round(SNAPSHOT_HEIGHT * ratio)),
        height: SNAPSHOT_HEIGHT,
      }
}

function decorateSnapshot(svg: SVGSVGElement) {
  svg
    .querySelectorAll<SVGElement>(
      '.x6-node [data-selector="body"], .x6-node [data-selector="portBody"]',
    )
    .forEach((element) => {
      element.setAttribute('stroke', '#777777')
      element.setAttribute('stroke-width', '1')
    })
}

/**
 * 离屏渲染 graphJson，返回 PNG data URL
 * 用于子系统 Block 的缩略图预览
 */
export async function snapshotToDataURL(
  graphJson: GraphJSON,
  _targetSize: SnapshotSize,
): Promise<string> {
  const container = document.createElement('div')
  container.style.cssText = `position:fixed;left:-10000px;top:-10000px;width:${SNAPSHOT_WIDTH}px;height:${SNAPSHOT_HEIGHT}px;pointer-events:none;z-index:-1;`
  document.body.appendChild(container)

  const graph = new Graph({
    container,
    width: SNAPSHOT_WIDTH,
    height: SNAPSHOT_HEIGHT,
    // 导出前同步挂载所有图元。
    async: false,
    interacting: false,
    connecting: {
      allowNode: false,
      allowEdge: false,
      allowMulti: 'withPort',
      allowLoop: true,
      sourceConnectionPoint: 'anchor',
      targetConnectionPoint: {
        name: 'anchor',
        args: {
          offset: EDGE_TARGET_CP_OFFSET,
        },
      },
    },
  })
  graph.use(new Export())

  try {
    graph.fromJSON(graphJson)

    // 等待 foreignObject 文本落位后计算导出范围。
    await nextFrame()
    await nextFrame()
    applySnapshotSimpleView(graph)

    const viewBox = getSnapshotViewBox(graph.getContentBBox())
    const exportSize = getExportSize(viewBox)

    const options: ExportToImageOptions = {
      ...exportSize,
      backgroundColor: 'transparent',
      copyStyles: false,
      viewBox,
      beforeSerialize(svg) {
        decorateSnapshot(svg)
      },
    }

    return await graph.toPNGAsync(options)
  } finally {
    graph.dispose()
    container.remove()
  }
}

export type { SnapshotSize }

import { NodeView } from '@antv/x6'
import { message } from 'antd'
import {
  createSubsystemBackgroundFill,
  moduleIconAttrs,
} from '@/assets/x6Model'
import { getCatalogBlock } from '@/lib/client/blocks'
import { createCommonService } from '@/lib/services/commonService'
import type { CellAttrs, Graph, Node, NodeMetadata } from '@antv/x6'
import type { MarkupJSONMarkup } from '@antv/x6/lib/view/markup'

const IMAGE_PLACEHOLDER_ICON = `data:image/svg+xml,${encodeURIComponent(`
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#64748b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <circle cx="8.5" cy="8.5" r="1.5" />
    <path d="m21 15-5-5L5 21" />
  </svg>
`)}`

export const ImageNode: NodeMetadata = {
  shape: 'rect',
  size: { width: 128, height: 128 },
  markup: [
    { tagName: 'rect', selector: 'body' },
    { tagName: 'image', selector: 'image' },
    { tagName: 'image', selector: 'placeholder' },
  ],
  attrs: {
    body: {
      refWidth: '100%',
      refHeight: '100%',
      fill: createSubsystemBackgroundFill(),
      stroke: '#8c8c8c',
      strokeWidth: 1,
      strokeDasharray: '4 4',
    },
    image: {
      x: 0,
      y: 0,
      refWidth: '100%',
      refHeight: '100%',
      xlinkHref: '',
      preserveAspectRatio: 'none',
      visibility: 'hidden',
    },
    placeholder: {
      refX: '50%',
      refY: '50%',
      x: -14,
      y: -14,
      width: 28,
      height: 28,
      xlinkHref: IMAGE_PLACEHOLDER_ICON,
      preserveAspectRatio: 'xMidYMid meet',
    },
  },
  data: {
    title: 'Image',
    blockType: 'ImageNode',
  },
}

const activePlacements = new WeakMap<Graph, () => void>()

function startImageNodePlacement(graph: Graph, onPlacementEnd?: () => void) {
  activePlacements.get(graph)?.()

  // 预览只挂到 SVG 层，确认放置后才加入图模型。
  const preview = graph.createNode(structuredClone(ImageNode))
  const previewView = new NodeView(preview, { graph }).render()
  const previewElement = previewView.container
  previewElement.setAttribute('visibility', 'hidden')
  previewElement.setAttribute('pointer-events', 'none')
  previewElement.setAttribute('aria-hidden', 'true')
  graph.view.overlay.appendChild(previewElement)

  const previousCursor = graph.container.style.cursor
  graph.container.style.cursor = 'crosshair'
  let placementActive = true

  function movePreview(clientX: number, clientY: number) {
    const rect = graph.container.getBoundingClientRect()
    const inside =
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    previewElement.setAttribute('visibility', inside ? 'visible' : 'hidden')
    if (!inside) return false

    const point = graph.clientToLocal(clientX, clientY)
    const size = preview.getSize()
    preview.position(point.x - size.width / 2, point.y - size.height / 2)
    previewView.translate()
    return true
  }

  function cleanup() {
    if (!placementActive) return
    placementActive = false
    document.removeEventListener('pointermove', onPreviewMove, true)
    graph.container.style.cursor = previousCursor
    previewView.dispose()
    if (activePlacements.get(graph) === cleanup) activePlacements.delete(graph)
    onPlacementEnd?.()
  }

  function onPreviewMove(event: PointerEvent) {
    if (event.pointerType !== 'touch') movePreview(event.clientX, event.clientY)
  }

  function placePreview(clientX: number, clientY: number) {
    if (!movePreview(clientX, clientY)) {
      cleanup()
      return
    }

    cleanup()
    graph.addNode(preview)
    // 等 X6 处理完本次释放后，再显示新图片的选中状态。
    requestAnimationFrame(() => {
      if (graph.getCellById(preview.id) === preview)
        graph.resetSelection([preview])
    })
  }

  document.addEventListener('pointermove', onPreviewMove, true)
  activePlacements.set(graph, cleanup)
  return placePreview
}

function cancelImageNodePlacement(graph: Graph) {
  activePlacements.get(graph)?.()
}

function getRectangleMarkup(node: Node) {
  if (node.getData()?.blockType === 'Annotation') return
  const markup = node.getMarkup()
  const items = Array.isArray(markup)
    ? markup
    : markup && typeof markup !== 'string'
      ? [markup]
      : []
  if (
    items.some((part) => part.selector === 'body' && part.tagName === 'rect')
  ) {
    return items
  }
}

function canSetNodeIcon(node: Node) {
  return getRectangleMarkup(node) !== undefined
}

function readImageHref(attrs?: CellAttrs[string]) {
  if (typeof attrs?.href === 'string' && attrs.href) return attrs.href
  if (typeof attrs?.xlinkHref === 'string' && attrs.xlinkHref)
    return attrs.xlinkHref
  return ''
}

function canRemoveNodeIcon(node: Node) {
  if (node.getData()?.blockType === 'ImageNode') {
    return Boolean(readImageHref(node.getAttrs().image))
  }
  const markup = getRectangleMarkup(node)
  const imagePart = markup?.find(
    (part) => part.tagName === 'image' && part.selector,
  )
  if (!imagePart?.selector) return false

  const currentHref = readImageHref(node.getAttrs()[imagePart.selector])
  if (!currentHref) return false

  const type = node.getData<{ type?: string }>()?.type
  const defaultBlock = type ? getCatalogBlock(type) : undefined
  if (defaultBlock) {
    return currentHref !== readImageHref(defaultBlock.attrs[imagePart.selector])
  }
  return currentHref.startsWith('data:image/')
}

function removeNodeIcon(node: Node, graph: Graph) {
  if (graph.getCellById(node.id) !== node || !canRemoveNodeIcon(node)) return
  if (node.getData()?.blockType === 'ImageNode') {
    node.batchUpdate('update', () => {
      node.setAttrs({
        image: {
          xlinkHref: '',
          visibility: 'hidden',
        },
        placeholder: {
          visibility: 'visible',
        },
      })
    })
    return
  }

  const markup = getRectangleMarkup(node)
  const imagePart = markup?.find(
    (part) => part.tagName === 'image' && part.selector,
  )
  if (!markup || !imagePart?.selector) return

  const selector = imagePart.selector
  const type = node.getData<{ type?: string }>()?.type
  const defaultBlock = type ? getCatalogBlock(type) : undefined
  const defaultAttrs = defaultBlock?.attrs[selector]
  const defaultMarkup = Array.isArray(defaultBlock?.markup)
    ? defaultBlock.markup
    : undefined
  const hasDefaultImageSlot =
    defaultMarkup?.some(
      (part) => part.tagName === 'image' && part.selector === selector,
    ) ?? true

  node.batchUpdate('update', () => {
    if (!hasDefaultImageSlot) {
      node.setMarkup(markup.filter((part) => part !== imagePart))
    }
    const nextAttrs = { ...node.getAttrs() }
    if (defaultAttrs) nextAttrs[selector] = structuredClone(defaultAttrs)
    else delete nextAttrs[selector]
    node.replaceAttrs(nextAttrs)
    if (node.getData()?.imageMode === 'custom') {
      node.removePropByPath('data/imageMode')
    }
  })
}

function setRectangleIcon(
  node: Node,
  markup: MarkupJSONMarkup[],
  dataUrl: string,
) {
  const image = markup.find((part) => part.tagName === 'image' && part.selector)
  const selector = image?.selector ?? 'image'
  const attrs = node.getAttrs()[selector]
  const href = typeof attrs?.href === 'string' ? 'href' : 'xlinkHref'
  node.batchUpdate('update', () => {
    if (!image) {
      const bodyIndex = markup.findIndex((part) => part.selector === 'body')
      node.setMarkup([
        ...markup.slice(0, bodyIndex + 1),
        { tagName: 'image', selector },
        ...markup.slice(bodyIndex + 1),
      ])
    }
    node.setAttrs({
      [selector]: {
        ...(attrs ?? moduleIconAttrs),
        [href]: dataUrl,
        preserveAspectRatio: 'none',
      },
    })
  })
}

async function selectImageForNode(node: Node, graph: Graph) {
  if (!canSetNodeIcon(node)) return

  try {
    const dataUrl = await createCommonService().selectImageDataUrl(
      (text) => void message.error(text),
    )
    if (dataUrl === null || graph.getCellById(node.id) !== node) return
    if (node.getData()?.blockType !== 'ImageNode') {
      const markup = getRectangleMarkup(node)
      if (markup) setRectangleIcon(node, markup, dataUrl)
      return
    }
    node.attr(
      {
        image: {
          xlinkHref: dataUrl,
          visibility: 'visible',
        },
        placeholder: {
          visibility: 'hidden',
        },
      },
      { ignore: true },
    )
  } catch (error) {
    console.error(error)
    void message.error('图片读取失败')
  }
}

export {
  canRemoveNodeIcon,
  canSetNodeIcon,
  cancelImageNodePlacement,
  removeNodeIcon,
  selectImageForNode,
  startImageNodePlacement,
}

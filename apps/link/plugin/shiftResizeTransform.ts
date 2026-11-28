import { Transform } from '@antv/x6'
import { TransformImpl } from '@antv/x6/es/plugin/transform/transform'
import type { Dom, Graph, Node } from '@antv/x6'
import type {
  TransformImpl as TransformWidgetType,
  TransformImplOptions,
} from '@antv/x6/lib/plugin/transform/transform'

const TransformWidget = TransformImpl as unknown as typeof TransformWidgetType

class ShiftResizeWidget extends TransformWidget {
  private startSize?: ReturnType<Node['getSize']>
  private applyingAspectRatio = false

  constructor(
    private readonly resizeOptions: TransformImplOptions,
    private readonly resizeNode: Node,
    private readonly resizeGraph: Graph,
  ) {
    super(resizeOptions, resizeNode, resizeGraph)
  }

  protected override startHandle(handle?: Element | null) {
    super.startHandle(handle)
    const prefix = `${this.containerClassName}-cursor-`
    const direction = Array.from(this.container.classList)
      .find((name) => name.startsWith(prefix))
      ?.slice(prefix.length)
    if (!direction) return

    const { body } = this.container.ownerDocument
    body.style.setProperty('--link-resize-cursor', `${direction}-resize`)
    body.classList.add('link-resizing')
  }

  protected override stopHandle() {
    const resizing = this.handle?.classList.contains(this.resizeClassName)
    super.stopHandle()
    if (!resizing) return

    const { body } = this.container.ownerDocument
    body.classList.remove('link-resizing')
    body.style.removeProperty('--link-resize-cursor')
  }

  override remove() {
    if (this.handle) this.stopHandle()
    return super.remove()
  }

  protected override startResizing(event: Dom.MouseDownEvent) {
    const size = this.resizeNode.getSize()
    this.startSize = size.width > 0 && size.height > 0 ? size : undefined
    super.startResizing(event)
  }

  protected override onMouseMove(event: Dom.MouseMoveEvent) {
    const size = this.startSize
    if (!size || !event.shiftKey || this.applyingAspectRatio) {
      super.onMouseMove(event)
      return
    }

    const { minWidth, minHeight, maxWidth, maxHeight } = this.resizeOptions
    const grid = this.resizeGraph.getGridSize()
    const minScale = Math.max(
      (minWidth || grid) / size.width,
      (minHeight || grid) / size.height,
    )
    const maxScale = Math.min(
      (maxWidth || Infinity) / size.width,
      (maxHeight || Infinity) / size.height,
    )
    if (minScale > maxScale) {
      super.onMouseMove(event)
      return
    }

    const node = this.resizeNode
    const resize = node.resize
    const hasOwnResize = Object.hasOwn(node, 'resize')
    this.applyingAspectRatio = true
    // 仅调整当前手势的尺寸，沿用 X6 的锚点和事件。
    node.resize = (width, height, options) => {
      const projectedScale =
        (width * size.width + height * size.height) /
        (size.width ** 2 + size.height ** 2)
      const scale = Math.max(minScale, Math.min(maxScale, projectedScale))
      return resize.call(node, size.width * scale, size.height * scale, {
        ...options,
        preserveAspectRatio: true,
      })
    }
    try {
      super.onMouseMove(event)
    } finally {
      if (hasOwnResize) node.resize = resize
      else Reflect.deleteProperty(node, 'resize')
      this.applyingAspectRatio = false
    }
  }

  protected override onMouseUp(event: Dom.MouseUpEvent) {
    this.startSize = undefined
    super.onMouseUp(event)
  }
}

class ShiftResizeTransform extends Transform {
  constructor(
    private readonly owner: Graph,
    options: ConstructorParameters<typeof Transform>[0],
  ) {
    super(options)
  }

  protected override createTransform(node: Node) {
    const options = this.getTransformOptions(node)
    if (options.resizable) {
      return new ShiftResizeWidget(options, node, this.owner)
    }
    return super.createTransform(node)
  }
}

export { ShiftResizeTransform }

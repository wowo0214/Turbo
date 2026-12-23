import { Dom, Graph, ToolItem } from '@antv/x6'
import { getTextBlockMarkup } from '@antv/x6/es/shape/text-block'
import { applyLabelFont } from '@/lib/graph/view/canvas-font'
import { readLabelFont } from '@/lib/interaction/cell-format'
import { isComposingKey } from '@/lib/interaction/input-events'
import { useConfigStore } from '@/store/configStore'
import type { Edge, EdgeView } from '@antv/x6'
import type { ToolItemOptions } from '@antv/x6/lib/view/tool/tool-item'

const EDGE_LABEL_MARKUP = getTextBlockMarkup(true)
const EDGE_LABEL_INDEX = 'data-link-edge-label-index'

interface EdgeEditToolOptions extends ToolItemOptions {
  labelIndex?: number
  gap?: number
  backgroundColor?: string
}

type EdgeViewWithLabels = EdgeView & {
  labelCache?: Record<number, SVGElement>
}
/**
 * @description 自定义边工具：编辑 edge label 文本内容
 * 1. 双击 edge 编辑 label，首次提交有效文本时才创建 label
 * 2. 编辑器失焦时保存文本内容，恢复原始 label 显示
 * 3. 按下 Enter 键时保存文本内容并失焦，按下 Shift + Enter 键时换行
 * 4. 编辑器内容为空时，失焦后自动移除 label
 * 5. 编辑器位置随 edge label 的位置变化而变化
 * @author codex
 */
class EdgeEditTool extends ToolItem<EdgeView, EdgeEditToolOptions> {
  static defaults: EdgeEditToolOptions = {
    ...ToolItem.getDefaults<EdgeEditToolOptions>(),
    name: 'edge-edit',
    tagName: 'div',
    isSVGElement: false,
    labelIndex: 0,
    gap: 6,
    backgroundColor: 'transparent',
    events: {
      mousedown: 'onMouseDown',
      touchstart: 'onMouseDown',
      contextmenu: 'onContextMenu',
      input: 'onInput',
      focus: 'onFocus',
      blur: 'onBlur',
      keydown: 'onKeyDown',
    },
  }

  private updateFrame: number | null = null
  private readonly labelResize = new ResizeObserver(() => this.scheduleUpdate())
  private unsubscribeTheme?: () => void
  private cellDblClick = ({ e }: { e: Dom.DoubleClickEvent }) => {
    e.stopPropagation()
    const text = this.getLabel()?.attrs?.label?.text
    const editor = this.container as HTMLDivElement
    editor.textContent = typeof text === 'string' ? text : ''
    this.show()
    editor.focus({ preventScroll: true })
    this.update()
  }
  protected init() {
    const editor = this.container as HTMLDivElement
    editor.setAttribute(EDGE_LABEL_INDEX, String(this.options.labelIndex ?? 0))
    editor.contentEditable = 'plaintext-only'
    Object.assign(editor.style, {
      position: 'absolute',
      display: 'inline-block',
      minWidth: '20px',
      minHeight: '1em',
      padding: '1px 3px',
      lineHeight: '1.2',
      whiteSpace: 'pre',
      textAlign: 'center',
      outline: 'none',
      transformOrigin: '0 0',
      cursor: 'text',
      color: '#333',
      backgroundColor: this.options.backgroundColor ?? 'transparent',
    })
  }

  protected onRender() {
    this.cellView.on('cell:dblclick', this.cellDblClick)
    this.graph.on('scale', this.scheduleUpdate)
    this.cell.on('change:labels', this.scheduleUpdate)
    this.cell.on('change:data', this.scheduleUpdate)
    this.cell.on('change:defaultLabel', this.scheduleUpdate)
    this.labelResize.observe(this.container)
    this.unsubscribeTheme = useConfigStore.subscribe(
      (state) => state.canvasFonts,
      this.scheduleUpdate,
    )
    const text = this.getLabel()?.attrs?.label?.text
    if (typeof text !== 'string' || !text) {
      this.hide()
      return
    }

    this.container.textContent = text
    this.scheduleUpdate()
  }

  update() {
    if (this.graph.disposed || !this.graph.hasCell(this.cell)) return this
    const editor = this.container as HTMLDivElement
    const label = this.getLabel()
    const editing = document.activeElement === editor
    const text = label?.attrs?.label?.text
    if (!editing && (typeof text !== 'string' || !text)) {
      super.hide()
      this.restoreOriginalLabel()
      return this
    }

    if (!editing && typeof text === 'string' && editor.textContent !== text) {
      editor.textContent = text
    }
    this.show()
    this.hideOriginalLabel()

    const labelPosition = label?.position
    const distance =
      typeof labelPosition === 'number'
        ? labelPosition
        : (labelPosition?.distance ?? 0.5)
    if (!this.cellView.path) return this
    const pathLength = this.cellView.path.length()
    const distanceFromSource =
      distance > 0 && distance <= 1 ? pathLength * distance : distance
    const tangent = this.cellView.path.tangentAtLength(distanceFromSource)
    if (!tangent) return this

    const tangentLength = tangent.length()
    if (tangentLength === 0) return this

    applyLabelFont(editor, readLabelFont(this.cell))
    const scale = this.graph.scale()
    const rect = editor.getBoundingClientRect()
    const width = Math.max(rect.width / Math.abs(scale.sx), 20)
    const height = Math.max(rect.height / Math.abs(scale.sy), 18)
    const normalX = -(tangent.end.y - tangent.start.y) / tangentLength
    const normalY = (tangent.end.x - tangent.start.x) / tangentLength
    const gap = this.options.gap ?? 6
    const offset =
      (Math.abs(normalX) * width) / 2 + (Math.abs(normalY) * height) / 2 + gap

    const position = this.graph.localToGraph({
      x: tangent.start.x + normalX * offset,
      y: tangent.start.y + normalY * offset,
    })
    editor.style.left = `${position.x}px`
    editor.style.top = `${position.y}px`
    editor.style.transform = `scale(${scale.sx}, ${scale.sy}) translate(-50%, -50%)`

    return this
  }

  /**
   * Arrowhead 等兄弟 Tool 获得焦点时，X6 会隐藏其余 Tool。
   * Edge label 是常驻内容，拖线预览期间也必须继续显示并跟随路径更新。
   */
  hide() {
    if (
      this.getLabel()?.attrs?.label?.text ||
      document.activeElement === this.container
    ) {
      return this
    }
    return super.hide()
  }

  protected onMouseDown(event: MouseEvent) {
    event.stopPropagation()
  }

  protected onContextMenu(event: Dom.ContextMenuEvent) {
    if (document.activeElement === this.container) event.stopPropagation()
  }

  protected onInput() {
    this.update()
  }

  protected onFocus() {
    this.container.style.outline = '2px solid #20cde3'
    this.focus()
  }

  protected onBlur() {
    this.container.style.outline = 'none'
    this.saveText()
    this.blur()
    this.scheduleUpdate()
    // 失焦后清除浏览器文本选区，避免 Label 保留蓝色选中高亮。
    window.getSelection()?.removeAllRanges()
  }

  protected onKeyDown(event: Dom.KeyDownEvent) {
    if (
      event.key !== 'Enter' ||
      event.shiftKey ||
      isComposingKey(event.originalEvent)
    )
      return
    event.preventDefault()
    ;(this.container as HTMLDivElement).blur()
  }

  protected onRemove() {
    this.cellView.off('cell:dblclick', this.cellDblClick)
    this.graph.off('scale', this.scheduleUpdate)
    this.cell.off('change:labels', this.scheduleUpdate)
    this.cell.off('change:data', this.scheduleUpdate)
    this.cell.off('change:defaultLabel', this.scheduleUpdate)
    this.labelResize.disconnect()
    this.unsubscribeTheme?.()
    if (this.updateFrame != null) {
      cancelAnimationFrame(this.updateFrame)
      this.updateFrame = null
    }
    if (
      !this.graph.disposed &&
      this.graph.hasCell(this.cell) &&
      document.activeElement === this.container
    ) {
      this.saveText()
    }
    this.restoreOriginalLabel()
  }

  private scheduleUpdate = () => {
    if (this.updateFrame != null) cancelAnimationFrame(this.updateFrame)
    this.updateFrame = requestAnimationFrame(() => {
      this.updateFrame = null
      this.update()
    })
  }

  private getLabel() {
    const edge = this.cell as Edge
    const labelIndex = this.options.labelIndex ?? 0
    return edge.getLabels()[labelIndex]
  }

  private appendLabel(text: string) {
    const edge = this.cell as Edge
    edge.appendLabel({
      markup: EDGE_LABEL_MARKUP,
      size: { width: 160, height: 24 },
      position: { distance: 0.5, offset: 0 },
      attrs: {
        foreignObject: {
          refWidth: '100%',
          refHeight: '100%',
          style: { overflow: 'visible', display: 'block' },
          x: -80,
          y: -12,
        },
        label: {
          text,
        },
      },
    })
  }

  private saveText() {
    const edge = this.cell as Edge
    const labelIndex = this.options.labelIndex ?? 0
    const label = edge.getLabels()[labelIndex]
    const text = (this.container as HTMLDivElement).innerText.replace(/\n$/, '')
    if (text === (label?.attrs?.label?.text ?? '')) return
    if (text === '') {
      edge.removeLabelAt(labelIndex)
    } else if (label) {
      edge.prop(`labels/${labelIndex}/attrs/label/text`, text)
    } else {
      this.appendLabel(text)
    }
  }

  private hideOriginalLabel() {
    const labelIndex = this.options.labelIndex ?? 0
    const view = this.cellView as EdgeViewWithLabels
    const label = view.labelCache?.[labelIndex]
    if (label) label.style.visibility = 'hidden'
  }

  private restoreOriginalLabel() {
    const labelIndex = this.options.labelIndex ?? 0
    const view = this.cellView as EdgeViewWithLabels
    const label = view.labelCache?.[labelIndex]
    if (label) label.style.visibility = ''
  }
}

function captureEdgeLabelsForExport(graph: Graph) {
  const labels = new Map<string, { index: string; text: SVGTextElement }>()
  // 在 X6 异步处理导出图片前，固定已提交的文字和当前显示位置。
  for (const editor of graph.container.querySelectorAll<HTMLElement>(
    `[${EDGE_LABEL_INDEX}]`,
  )) {
    const id = editor.parentElement?.getAttribute('data-cell-id')
    const index = editor.getAttribute(EDGE_LABEL_INDEX)!
    const edge = id ? graph.getCellById(id) : null
    if (!id || !edge?.isEdge()) continue
    const value = edge.getLabelAt(Number(index))?.attrs?.label?.text
    const left = Number.parseFloat(editor.style.left)
    const top = Number.parseFloat(editor.style.top)
    if (
      typeof value !== 'string' ||
      !value ||
      !Number.isFinite(left) ||
      !Number.isFinite(top)
    )
      continue

    const { x, y } = graph.graphToLocal(left, top)
    const font = getComputedStyle(editor)
    const text = Dom.createSvgElement<SVGTextElement>('text')
    Dom.attr(text, {
      x,
      y,
      fill: font.color,
      'text-anchor': 'middle',
      'font-family': font.fontFamily,
      'font-size': font.fontSize,
      'font-weight': font.fontWeight,
      'font-style': font.fontStyle,
    })
    Dom.text(text, value, {
      textVerticalAnchor: 'middle',
      lineHeight: font.lineHeight,
    })
    labels.set(id, { index, text })
  }

  return (svg: SVGSVGElement) => {
    for (const edge of svg.querySelectorAll('.x6-edge[data-cell-id]')) {
      const label = labels.get(edge.getAttribute('data-cell-id')!)
      if (!label) continue
      const hiddenLabel = edge.querySelector(
        `.x6-edge-label[data-index="${label.index}"]`,
      )
      if (hiddenLabel) hiddenLabel.replaceWith(label.text)
      else edge.appendChild(label.text)
    }
  }
}

function registerEdgeEditTool() {
  Graph.registerEdgeTool('edge-edit', EdgeEditTool, true)
}

export { captureEdgeLabelsForExport, EdgeEditTool, registerEdgeEditTool }

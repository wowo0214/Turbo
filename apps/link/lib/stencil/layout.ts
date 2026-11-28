import {
  STENCIL_GROUP_PADDING,
  STENCIL_NODE_COLUMN_GAP,
  STENCIL_NODE_ROW_GAP,
  STENCIL_SIDE_PADDING,
} from '@/assets/constant'
import { useConfigStore, type ConfigValues } from '@/store/configStore'
import type {
  CellAttrs,
  ComplexAttrValue,
  Model,
  Node,
  SimpleAttrs,
} from '@antv/x6'

const LABEL_WIDTH_PADDING = 2
const LABEL_MIN_HORIZONTAL_GAP = 5
// 首尾标签可以借用外侧内边距，分组边缘留 1px。
const LABEL_EDGE_ALLOWANCE = STENCIL_SIDE_PADDING - 1
const NODE_PORT_WIDTH_ALLOWANCE = 20

type LabelSnapshot = {
  attrs: CellAttrs
  text: string
  html: boolean
}
type LabelAppearance = Pick<ConfigValues, 'moduleLabelGap' | 'moduleLabelSize'>
type LayoutItem = {
  node: Node
  original: LabelSnapshot
  labelAppearance: LabelAppearance
  nodeWidth: number
  nodeHeight: number
  lineHeight: number
  lines: string[]
  measure: (text: string) => number
  minLabelWidth: number
}
type LabelLayout = {
  lines: string[]
  width: number
}
type LayoutColumn = {
  width: number
  center: number
}
type LayoutRow = {
  cells: { item: LayoutItem; label: LabelLayout }[]
  columns: LayoutColumn[]
  bodyHeight: number
  height: number
  lineCount: number
}
type RowPlan = {
  rows: LayoutRow[]
  next: RowPlan | null
  totalHeight: number
  totalLines: number
}
type StencilContentArea = {
  x: number
  y: number
  width: number
  height: number
}

function hasHtmlLabel(markup: unknown): boolean {
  if (Array.isArray(markup)) return markup.some(hasHtmlLabel)
  if (!markup || typeof markup !== 'object') return false

  const item = markup as {
    selector?: string
    tagName?: string
    children?: unknown
  }
  if (item.selector === 'label' && item.tagName?.toLowerCase() !== 'text') {
    return true
  }
  return hasHtmlLabel(item.children)
}

function cssFontValue(value: ComplexAttrValue, fallback: string) {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : fallback
}

function getLabelWords(line: string): string[] {
  // 标点和运算符跟随前面的词，避免单独落到一行。
  return line.match(/\S+(?: [\p{P}\p{S}]+(?= |$))* */gu) ?? []
}

function splitLabelWord(word: string): string[] {
  // 单词本身放不下时，先尝试连字符和驼峰命名的断点。
  return word.split(/(?<=-)|(?<=[a-z\d])(?=[A-Z])/)
}

function wrapOversizedLine(
  line: string,
  width: number,
  measure: (text: string) => number,
  allowWordSplit: boolean,
): string[] | null {
  if (measure(line) <= width) return [line]

  const segments: string[] = []
  for (const word of getLabelWords(line)) {
    if (measure(word.trimEnd()) <= width) {
      segments.push(word)
      continue
    }

    for (const part of splitLabelWord(word)) {
      if (measure(part.trimEnd()) <= width) {
        segments.push(part)
      } else if (allowWordSplit) {
        segments.push(...Array.from(part))
      } else {
        return null
      }
    }
  }

  let balanced: [string, string] | undefined
  let widest = Infinity
  let splitAt = 0
  for (const segment of segments.slice(0, -1)) {
    splitAt += segment.length
    const left = line.slice(0, splitAt).trimEnd()
    const right = line.slice(splitAt).trimStart()
    const candidateWidth = Math.max(measure(left), measure(right))
    if (candidateWidth <= width && candidateWidth < widest) {
      balanced = [left, right]
      widest = candidateWidth
    }
  }
  if (balanced) return balanced

  const lines: string[] = []
  let current = ''
  for (const segment of segments) {
    if (current && measure((current + segment).trimEnd()) > width) {
      lines.push(current.trimEnd())
      current = ''
    }
    current += current ? segment : segment.trimStart()
  }
  if (current) lines.push(current.trimEnd())
  return lines
}

function createStencilLayoutService() {
  const labelSnapshots = new WeakMap<Node, LabelSnapshot>()
  let measureContext: CanvasRenderingContext2D | null = null

  function getLabelSnapshot(node: Node): LabelSnapshot {
    const cached = labelSnapshots.get(node)
    if (cached) return cached

    const { label = {}, foreignObject } = node.getAttrs()
    const attrs: CellAttrs = { label }
    if (foreignObject) attrs.foreignObject = foreignObject
    const snapshot = {
      attrs,
      text: typeof label.text === 'string' ? label.text : '',
      html: hasHtmlLabel(node.getMarkup()),
    }
    labelSnapshots.set(node, snapshot)
    return snapshot
  }

  function getOriginalLabel(node: Node): string {
    return getLabelSnapshot(node).text
  }

  function restoreLabelPresentation(target: Node, source: Node): void {
    const snapshot = getLabelSnapshot(source)
    if (snapshot.text.trim()) target.updateAttrs(snapshot.attrs)
  }

  function createLayoutItem(
    node: Node,
    baseFont: CSSStyleDeclaration,
    labelAppearance: LabelAppearance,
  ): LayoutItem {
    const original = getLabelSnapshot(node)
    const { width: nodeWidth, height: nodeHeight } = node.getSize()
    const label = original.attrs.label
    const style = label.style as SimpleAttrs | undefined
    const { moduleLabelSize } = labelAppearance
    const lineHeight = Math.ceil(moduleLabelSize * 1.2)
    const fontWeight = cssFontValue(
      style?.fontWeight ?? label.fontWeight ?? label['font-weight'],
      baseFont.fontWeight,
    )
    const fontStyle = cssFontValue(
      style?.fontStyle ?? label.fontStyle ?? label['font-style'],
      baseFont.fontStyle,
    )
    const fontFamily = original.html
      ? (style?.fontFamily ?? baseFont.fontFamily)
      : baseFont.fontFamily

    measureContext ??= document.createElement('canvas').getContext('2d')!
    const context = measureContext
    const font = `${fontStyle} ${fontWeight} ${moduleLabelSize}px ${fontFamily}`
    const measuredWidths = new Map<string, number>()
    const measure = (text: string) => {
      const cached = measuredWidths.get(text)
      if (cached !== undefined) return cached

      context.font = font
      context.textAlign = 'center'
      const metrics = context.measureText(text)
      const width = Math.max(
        metrics.width,
        2 * metrics.actualBoundingBoxLeft,
        2 * metrics.actualBoundingBoxRight,
      )
      measuredWidths.set(text, width)
      return width
    }

    const text = original.text.trim()
    const lines = text
      ? text
          .split(/\r\n?|\n|\\n/)
          .map((line) => line.trim().replace(/\s+/g, ' '))
      : []
    const minLabelWidth = lines.length
      ? Math.max(
          0,
          ...lines
            .flatMap(getLabelWords)
            .flatMap(splitLabelWord)
            .map((part) => measure(part.trimEnd())),
        ) + LABEL_WIDTH_PADDING
      : 0
    return {
      node,
      original,
      labelAppearance,
      nodeWidth,
      nodeHeight,
      lineHeight,
      lines,
      measure,
      minLabelWidth,
    }
  }

  function applyLabel(item: LayoutItem, { lines, width }: LabelLayout) {
    if (!lines.length) return

    const { node, original, lineHeight } = item
    const { moduleLabelGap, moduleLabelSize } = item.labelAppearance
    const height = lines.length * lineHeight
    const label = {
      ...original.attrs.label,
      text: lines.join('\n'),
      textWrap: undefined,
    }

    if (original.html) {
      node.updateAttrs({
        label: {
          ...label,
          style: {
            ...(original.attrs.label.style as SimpleAttrs | undefined),
            display: 'block',
            width: `${width}px`,
            height: 'auto',
            marginLeft: '50%',
            padding: 0,
            transform: 'translateX(-50%)',
            fontSize: `${moduleLabelSize}px`,
            lineHeight: `${lineHeight}px`,
            textAlign: 'center',
            whiteSpace: 'pre',
          },
        },
        foreignObject: {
          ...original.attrs.foreignObject,
          refY: '100%',
          refY2: moduleLabelGap,
          refHeight: undefined,
          height,
        },
      })
    } else {
      node.updateAttrs({
        label: {
          ...label,
          refX: '50%',
          refY: '100%',
          refY2: moduleLabelGap,
          textAnchor: 'middle',
          textVerticalAnchor: 'top',
          fontSize: moduleLabelSize,
          lineHeight: `${lineHeight}px`,
        },
      })
    }
  }

  function measureLabel(
    item: LayoutItem,
    widthLimit: number,
    allowWordSplit: boolean,
  ): LabelLayout | null {
    const lines: string[] = []
    for (const line of item.lines) {
      const wrapped = wrapOversizedLine(
        line,
        widthLimit - LABEL_WIDTH_PADDING,
        item.measure,
        allowWordSplit,
      )
      if (!wrapped) return null
      lines.push(...wrapped)
    }

    return {
      lines,
      width: lines.length
        ? Math.max(...lines.map(item.measure)) + LABEL_WIDTH_PADDING
        : 0,
    }
  }

  function fitColumns(
    minimumWidths: number[],
    areaWidth: number,
  ): LayoutColumn[] | null {
    if (minimumWidths.length === 1) {
      return [{ width: areaWidth, center: areaWidth / 2 }]
    }

    const gap = STENCIL_NODE_ROW_GAP
    const totalWidth = areaWidth - (minimumWidths.length - 1) * gap
    if (minimumWidths.reduce((sum, width) => sum + width, 0) > totalWidth) {
      return null
    }

    // 宽模块先占用所需宽度，其他列平分剩余空间。
    let remainingWidth = totalWidth
    let remainingColumns = minimumWidths.length
    for (const width of [...minimumWidths].sort(
      (left, right) => right - left,
    )) {
      if (
        remainingColumns === 1 ||
        width <= remainingWidth / remainingColumns
      ) {
        break
      }
      remainingWidth -= width
      remainingColumns -= 1
    }

    const sharedWidth = remainingWidth / remainingColumns
    let x = 0
    return minimumWidths.map((minimum) => {
      const width = Math.max(minimum, sharedWidth)
      const center = x + width / 2
      x += width + gap
      return { width, center }
    })
  }

  function measureRow(
    items: LayoutItem[],
    areaWidth: number,
    columns: LayoutColumn[],
    start: number,
    count: number,
  ): LayoutRow | null {
    const rowItems = items.slice(start, start + count)
    const singleColumn = columns.length === 1
    if (
      !singleColumn &&
      rowItems.some(
        (item, index) =>
          item.nodeWidth + NODE_PORT_WIDTH_ALLOWANCE > columns[index].width,
      )
    ) {
      return null
    }

    const edgeLimits = rowItems.map((_, column) => {
      const { center } = columns[column]
      const left = center + (column === 0 ? LABEL_EDGE_ALLOWANCE : 0)
      const right =
        areaWidth -
        center +
        (column === rowItems.length - 1 ? LABEL_EDGE_ALLOWANCE : 0)
      return 2 * Math.min(left, right)
    })
    const pairWidths = rowItems
      .slice(1)
      .map(
        (_, index) =>
          2 *
          (columns[index + 1].center -
            columns[index].center -
            LABEL_MIN_HORIZONTAL_GAP),
      )

    const cells: LayoutRow['cells'] = []
    for (const [column, item] of rowItems.entries()) {
      // 先保障相邻标签各自有足够的宽度完成断行。
      const leftWidth = pairWidths[column - 1] ?? Infinity
      const rightWidth = pairWidths[column] ?? Infinity
      const availableWidth = Math.min(
        edgeLimits[column],
        leftWidth - (rowItems[column - 1]?.minLabelWidth ?? 0),
        rightWidth - (rowItems[column + 1]?.minLabelWidth ?? 0),
      )
      if (!singleColumn && availableWidth < item.minLabelWidth) return null

      const widthLimit = Math.min(
        availableWidth,
        Math.max(Math.min(leftWidth, rightWidth) / 2, item.minLabelWidth),
      )
      const label = measureLabel(item, widthLimit, singleColumn)
      if (!label) return null
      cells.push({ item, label })
    }

    for (const [column, cell] of cells.entries()) {
      if (cell.label.lines.length <= cell.item.lines.length) continue

      // 根据相邻标签的实际宽度，借用排版时空出的部分。
      const widthLimit = Math.min(
        edgeLimits[column],
        (pairWidths[column - 1] ?? Infinity) -
          (cells[column - 1]?.label.width ?? 0),
        (pairWidths[column] ?? Infinity) -
          (cells[column + 1]?.label.width ?? 0),
      )
      if (widthLimit <= cell.label.width) continue

      const wider = measureLabel(cell.item, widthLimit, singleColumn)
      if (wider && wider.lines.length < cell.label.lines.length)
        cell.label = wider
    }

    const bodyHeight = Math.max(...cells.map(({ item }) => item.nodeHeight))
    const height = Math.max(
      ...cells.map(({ item, label: { lines } }) => {
        const labelHeight = lines.length
          ? item.labelAppearance.moduleLabelGap + lines.length * item.lineHeight
          : 0
        return (bodyHeight + item.nodeHeight) / 2 + labelHeight
      }),
    )
    const lineCount = cells.reduce(
      (sum, cell) => sum + cell.label.lines.length,
      0,
    )

    return { cells, columns, bodyHeight, height, lineCount }
  }

  function measureRows(
    items: LayoutItem[],
    areaWidth: number,
    columns: LayoutColumn[],
    start: number,
    end: number,
  ): LayoutRow[] | null {
    const rows: LayoutRow[] = []
    for (let rowStart = start; rowStart < end; rowStart += columns.length) {
      const row = measureRow(
        items,
        areaWidth,
        columns,
        rowStart,
        columns.length,
      )
      if (!row) return null
      rows.push(row)
    }
    return rows
  }

  function planRows(items: LayoutItem[], areaWidth: number): LayoutRow[] {
    const gap = STENCIL_NODE_ROW_GAP
    const minNodeWidth = Math.min(...items.map((item) => item.nodeWidth))
    const maxColumns = Math.max(
      1,
      Math.min(
        items.length,
        Math.floor(
          (areaWidth + gap) / (minNodeWidth + NODE_PORT_WIDTH_ALLOWANCE + gap),
        ),
      ),
    )
    const plans = Array.from({ length: items.length + 1 }, () =>
      Array<RowPlan | null>(maxColumns + 1).fill(null),
    )

    // plans[start][limit] 表示从 start 开始且首行最多放 limit 个模块的最佳排法。
    for (let start = items.length - 1; start >= 0; start -= 1) {
      let best: RowPlan | null = null
      for (let count = 1; count <= maxColumns; count += 1) {
        // 模块数相同的连续行共用一组列宽和列中心。
        const minimumWidths = Array<number>(count).fill(0)
        for (let last = start; last + count <= items.length; last += count) {
          const end = last + count
          for (let column = 0; column < count; column += 1) {
            const width =
              items[last + column].nodeWidth + NODE_PORT_WIDTH_ALLOWANCE
            minimumWidths[column] = Math.max(minimumWidths[column], width)
          }

          const next = plans[end][count - 1]
          if (end < items.length && !next) continue

          const columns = fitColumns(minimumWidths, areaWidth)
          if (!columns) break

          const rows = measureRows(items, areaWidth, columns, start, end)
          if (!rows) continue

          const totalHeight =
            rows.reduce(
              (sum, row) => sum + row.height + STENCIL_NODE_COLUMN_GAP,
              0,
            ) + (next?.totalHeight ?? -STENCIL_NODE_COLUMN_GAP)
          const totalLines =
            rows.reduce((sum, row) => sum + row.lineCount, 0) +
            (next?.totalLines ?? 0)
          if (
            !best ||
            totalHeight < best.totalHeight ||
            (totalHeight === best.totalHeight && totalLines <= best.totalLines)
          ) {
            best = { rows, next, totalHeight, totalLines }
          }
        }
        plans[start][count] = best
      }
    }

    const rows: LayoutRow[] = []
    for (let plan = plans[0][maxColumns]; plan; plan = plan.next) {
      rows.push(...plan.rows)
    }

    const last = rows.at(-1)
    const preceding = rows.at(-2)
    if (last && preceding && last.cells.length < preceding.cells.length) {
      // 最后一行放得下时沿用上一行的列中心。
      const aligned = measureRow(
        items,
        areaWidth,
        preceding.columns,
        items.length - last.cells.length,
        last.cells.length,
      )
      if (
        aligned &&
        aligned.height === last.height &&
        aligned.lineCount === last.lineCount
      ) {
        rows[rows.length - 1] = aligned
      }
    }
    return rows
  }

  /**
   * @description 删去边距和滚动条占位后剩余的宽度，作为模块库分行的可用宽度
   * @param width 当前的 stencilWidth
   * @returns reLayout 可用宽度
   */
  function getLayoutAreaWidth(
    content: HTMLElement | undefined,
    width: number,
  ): number {
    return Math.max(
      0,
      (content?.clientWidth || width) - 2 * STENCIL_SIDE_PADDING,
    )
  }

  /** 按目录顺序排列，下一行的模块数不能超过上一行。 */
  function applyGridLayout(
    model: Model,
    areaWidth: number,
  ): StencilContentArea {
    const nodes = model.getNodes()
    if (!nodes.length || areaWidth <= LABEL_WIDTH_PADDING) {
      return { x: 0, y: 0, width: areaWidth, height: 0 }
    }

    const baseFont = getComputedStyle(document.body)
    const { moduleLabelGap, moduleLabelSize } = useConfigStore.getState()
    const labelAppearance = { moduleLabelGap, moduleLabelSize }
    const items = nodes.map((node) =>
      createLayoutItem(node, baseFont, labelAppearance),
    )
    const rows = planRows(items, areaWidth)
    let y = STENCIL_GROUP_PADDING

    for (const row of rows) {
      for (const [column, { item, label }] of row.cells.entries()) {
        applyLabel(item, label)
        // group-content 已通过 CSS 提供左右 padding，Graph 内部坐标从内容区 0 开始。
        item.node.position(
          row.columns[column].center - item.nodeWidth / 2,
          y + (row.bodyHeight - item.nodeHeight) / 2,
        )
      }
      y += row.height + STENCIL_NODE_COLUMN_GAP
    }

    return {
      x: 0,
      y: 0,
      width: areaWidth,
      height: y - STENCIL_NODE_COLUMN_GAP,
    }
  }

  return {
    applyGridLayout,
    getLayoutAreaWidth,
    getOriginalLabel,
    restoreLabelPresentation,
  }
}

export { createStencilLayoutService }
export type { StencilContentArea }

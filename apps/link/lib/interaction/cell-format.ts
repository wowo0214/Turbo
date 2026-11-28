import { ObjectExt } from '@antv/x6'
import { BLACK } from '@/assets/constant'
import { syncEdgeAppearance } from '@/assets/x6Model'
import {
  LABEL_FONT_FIELDS,
  omitLabelFontFields,
} from '@/lib/schemas/graph-model'
import { useConfigStore } from '@/store/configStore'
import type { EdgeLineStyle, EdgeStyleData } from '@/assets/x6Model'
import type { LabelFontField } from '@/lib/schemas/graph-model'
import type { CanvasFontDefaults, LabelFont } from '@/lib/schemas/link-theme'
import type { Cell, CellAttrs, Edge, Graph, Node } from '@antv/x6'
import type { Metadata as PortsMetadata } from '@antv/x6/lib/model/port'

type CanvasFonts = Record<keyof CanvasFontDefaults, LabelFont>
type CellFontData = {
  labelFontOverrides?: LabelFontField[]
  blockType?: string
}
const DEFAULT_LABEL_FONT: LabelFont = {
  fontFamily: 'inherit',
  fontSize: 14,
  fontWeight: 'normal',
  fontStyle: 'normal',
}
const DEFAULT_CANVAS_FONTS: CanvasFonts = {
  node: DEFAULT_LABEL_FONT,
  edge: DEFAULT_LABEL_FONT,
  annotation: {
    ...DEFAULT_LABEL_FONT,
    fontFamily: 'Arial, Helvetica, sans-serif',
  },
}

type NodeBackground = Pick<CellAttrs[string], 'fill' | 'fillOpacity'>

type CellFormat = {
  lineColor: string
  labelFont?: Partial<LabelFont>
  background?: NodeBackground
  dasharray?: string
}

function getBodyTag(node: Node) {
  const markup = node.getMarkup()
  return Array.isArray(markup)
    ? markup.find((part) => part.selector === 'body')?.tagName
    : undefined
}

function canSetNodeBackground(node: Node) {
  return getBodyTag(node) !== 'image'
}

function readNodeBackground(node: Node): NodeBackground {
  const attrs = node.getAttrs()
  const bodyTag = getBodyTag(node)
  const defaults = bodyTag ? attrs[bodyTag] : undefined
  return {
    fill: attrs.body?.fill ?? defaults?.fill,
    fillOpacity: attrs.body?.fillOpacity ?? defaults?.fillOpacity,
  }
}

function setNodeBackground(node: Node, { fill, fillOpacity }: NodeBackground) {
  const body = { ...node.getAttrs().body }
  delete body.fill
  delete body.fillOpacity
  if (fill !== undefined) body.fill = fill
  if (fillOpacity !== undefined) body.fillOpacity = fillOpacity
  node.updateAttrs({ body }, { dirty: true })
}

function readEdgeLineStyle(edge: Edge) {
  return edge.getData<EdgeStyleData>()?.lineStyle
}

function readEdgeLinePattern(edge: Edge) {
  return readEdgeLineStyle(edge)?.dasharray ?? 'none'
}

function setEdgeLineStyle(edge: Edge, style: EdgeLineStyle) {
  edge.batchUpdate('update', () => {
    const lineStyle = { ...readEdgeLineStyle(edge), ...style }
    if (lineStyle.color === undefined) delete lineStyle.color
    edge.setData({ lineStyle }, { deep: false })
    syncEdgeAppearance(edge)
  })
}

function readLineColor(cell?: Cell) {
  if (cell?.isEdge()) return readEdgeLineStyle(cell)?.color ?? BLACK
  if (!cell?.isNode()) return BLACK
  const bodyTag = getBodyTag(cell)
  const color =
    bodyTag === 'image'
      ? Object.values(
          cell.getPropByPath<PortsMetadata['groups']>('ports/groups') ?? {},
        )[0]?.attrs?.portBody?.fill
      : (cell.attr('body/stroke') ??
        (bodyTag && cell.attr([bodyTag, 'stroke'])))
  if (typeof color !== 'string') return BLACK
  return color === 'none' ? 'transparent' : color
}

function setNodeLineColor(node: Node, color: string, portColor = color) {
  const groups = node.getPropByPath<PortsMetadata['groups']>('ports/groups')
  const groupNames = Object.keys(groups ?? {})
  node.batchUpdate('update', () => {
    if (getBodyTag(node) !== 'image') node.attr('body/stroke', color)
    if (groupNames.length) {
      const portColors = Object.fromEntries(
        groupNames.map((name) => [
          name,
          { attrs: { portBody: { fill: portColor } } },
        ]),
      )
      node.setPropByPath('ports/groups', portColors)
    }
  })
}

function getLabelFontTarget(cell?: Cell): keyof CanvasFonts | undefined {
  if (cell?.isEdge()) return 'edge'
  if (!cell?.isNode()) return
  const blockType = cell.getData<CellFontData>()?.blockType
  if (blockType !== 'ImageNode')
    return blockType === 'Annotation' ? 'annotation' : 'node'
}

function getCanvasFontValues(defaults: CanvasFontDefaults): CanvasFonts {
  return {
    node: { ...DEFAULT_CANVAS_FONTS.node, ...defaults.node },
    edge: { ...DEFAULT_CANVAS_FONTS.edge, ...defaults.edge },
    annotation: { ...DEFAULT_CANVAS_FONTS.annotation, ...defaults.annotation },
  }
}

function readLabelFontOverrides(cell?: Cell): Partial<LabelFont> {
  const overrides = cell?.getData<CellFontData>()?.labelFontOverrides
  if (!overrides?.length) return {}
  const edge = cell?.isEdge() ? cell : undefined
  const defaultLabel = edge?.getDefaultLabel()
  const label = edge?.getLabelAt(0)
  function read(field: LabelFontField): unknown {
    if (edge) {
      return (
        ObjectExt.getByPath(label, `attrs/label/style/${field}`) ??
        ObjectExt.getByPath(defaultLabel, `attrs/label/style/${field}`)
      )
    }
    return cell?.attr(`label/style/${field}`) ?? cell?.attr(`label/${field}`)
  }
  const family = read('fontFamily')
  const fontSize = Number.parseFloat(String(read('fontSize')))
  const weight = read('fontWeight')
  return {
    ...(overrides.includes('fontFamily') &&
      typeof family === 'string' &&
      family && { fontFamily: family }),
    ...(overrides.includes('fontSize') &&
      Number.isFinite(fontSize) &&
      fontSize > 0 && { fontSize }),
    ...(overrides.includes('fontWeight') && {
      fontWeight:
        weight === 'bold' || Number(weight) >= 600 ? 'bold' : 'normal',
    }),
    ...(overrides.includes('fontStyle') && {
      fontStyle: read('fontStyle') === 'italic' ? 'italic' : 'normal',
    }),
  }
}

function readThemeLabelFont(
  cell?: Cell,
  defaults = useConfigStore.getState().canvasFonts,
) {
  const target = getLabelFontTarget(cell)
  return target
    ? { ...DEFAULT_CANVAS_FONTS[target], ...defaults[target] }
    : DEFAULT_LABEL_FONT
}

function readLabelFont(cell?: Cell): LabelFont {
  return { ...readThemeLabelFont(cell), ...readLabelFontOverrides(cell) }
}

function readLabelFontSize(cell?: Cell) {
  return readLabelFont(cell).fontSize
}

// 一个字段缺失时跟随主题。
function setLabelFont(cell: Cell, font: Partial<LabelFont>) {
  if (!getLabelFontTarget(cell)) return false
  const previous = readLabelFontOverrides(cell)
  if (LABEL_FONT_FIELDS.every((field) => previous[field] === font[field]))
    return false
  const fields = LABEL_FONT_FIELDS.filter((field) => font[field] !== undefined)
  const style = Object.fromEntries(
    fields.map((field) => [
      field,
      field === 'fontSize' ? `${font.fontSize}px` : font[field],
    ]),
  )
  function updateLabel(label: CellAttrs[string] = {}) {
    const attrs = omitLabelFontFields(label, LABEL_FONT_FIELDS)
    const updatedStyle = { ...(attrs.style as object), ...style }
    if (Object.keys(updatedStyle).length) attrs.style = updatedStyle
    return attrs
  }
  cell.batchUpdate('update', () => {
    if (cell.isEdge()) {
      const defaultLabel = cell.getDefaultLabel()
      cell.setProp('defaultLabel', {
        ...defaultLabel,
        attrs: {
          ...defaultLabel.attrs,
          ...(defaultLabel.attrs?.text && {
            text: omitLabelFontFields(
              defaultLabel.attrs.text,
              LABEL_FONT_FIELDS,
            ),
          }),
          label: updateLabel(defaultLabel.attrs?.label),
        },
      })
      const labels = cell.getLabels().map((item) => {
        if (!item.attrs?.label) return item
        const clean = omitLabelFontFields(item.attrs.label, LABEL_FONT_FIELDS)
        return { ...item, attrs: { ...item.attrs, label: clean } }
      })
      cell.setLabels(labels)
    } else if (cell.isNode()) {
      const attrs = cell.getAttrs()
      cell.replaceAttrs({ ...attrs, label: updateLabel(attrs.label) })
    }
    if (fields.length) {
      cell.setPropByPath('data/labelFontOverrides', fields, { rewrite: true })
    } else cell.removePropByPath('data/labelFontOverrides')
  })
  return true
}

function setLabelFontSize(cell: Cell, fontSize?: number) {
  return setLabelFont(cell, { ...readLabelFontOverrides(cell), fontSize })
}

function getAnnotationSize({
  text,
  fontSize,
  fontFamily,
  fontWeight,
  fontStyle,
}: LabelFont & { text: string }) {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (context) {
    context.font = `${fontStyle || 'normal'} ${fontWeight || 'normal'} ${fontSize}px ${fontFamily || 'sans-serif'}`
  }
  const metrics = context?.measureText(text)
  const textWidth = metrics
    ? Math.max(
        metrics.width,
        metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight,
      )
    : text.length * fontSize
  return {
    width: Math.max(40, Math.ceil(textWidth) + 16),
    height: Math.max(24, Math.ceil(fontSize * 1.5) + 8),
  }
}

function resizeAnnotationToLabel(node: Node, graph: Graph) {
  if (node.getData()?.blockType !== 'Annotation') return
  const font = {
    ...readThemeLabelFont(node),
    ...readLabelFontOverrides(node),
  }
  const label = node.getAttrs().label
  const text = typeof label?.text === 'string' ? label.text : ''
  const fontFamily =
    font.fontFamily === 'inherit'
      ? getComputedStyle(graph.view.svg).fontFamily
      : font.fontFamily
  node.size(getAnnotationSize({ ...font, text, fontFamily }))
}

function readCellFormat(cell: Cell): CellFormat {
  const format: CellFormat = {
    lineColor: readLineColor(cell),
  }
  if (getLabelFontTarget(cell)) format.labelFont = readLabelFontOverrides(cell)
  if (cell.isEdge()) format.dasharray = readEdgeLinePattern(cell)
  if (cell.isNode() && canSetNodeBackground(cell)) {
    format.background = structuredClone(readNodeBackground(cell))
  }
  return format
}

function applyCellFormat(cell: Cell, format: CellFormat) {
  cell.startBatch('update')
  try {
    if (cell.isNode()) {
      setNodeLineColor(cell, format.lineColor)
      if (format.background && canSetNodeBackground(cell)) {
        setNodeBackground(cell, format.background)
      }
    } else if (cell.isEdge()) {
      setEdgeLineStyle(cell, {
        color: format.lineColor,
        ...(format.dasharray === undefined
          ? {}
          : { dasharray: format.dasharray }),
      })
    }
    if (
      format.labelFont &&
      setLabelFont(cell, format.labelFont) &&
      cell.isNode() &&
      cell.model?.graph
    ) {
      resizeAnnotationToLabel(cell, cell.model.graph)
    }
  } finally {
    cell.stopBatch('update')
  }
}

export {
  applyCellFormat,
  canSetNodeBackground,
  getCanvasFontValues,
  getLabelFontTarget,
  readCellFormat,
  readEdgeLinePattern,
  readLabelFont,
  readLabelFontOverrides,
  readLabelFontSize,
  readLineColor,
  readNodeBackground,
  readThemeLabelFont,
  resizeAnnotationToLabel,
  setEdgeLineStyle,
  setLabelFont,
  setLabelFontSize,
  setNodeBackground,
  setNodeLineColor,
}
export type { CanvasFonts, CellFormat, LabelFont }

import { MODULE_LABEL_GAP } from '@/assets/constant'
import type { NodeView } from '@antv/x6'
import type { MarkupJSONMarkup } from '@antv/x6/lib/view/markup'

export const MODULE_LABEL_CLASS = 'link-module-label'

const moduleLabelMarkup: MarkupJSONMarkup = {
  tagName: 'foreignObject',
  selector: 'foreignObject',
  className: 'link-module-label-frame',
  attrs: { width: 1, height: 1 },
  style: { '--link-module-label-gap': `${MODULE_LABEL_GAP}px` },
  children: [
    {
      tagName: 'div',
      ns: 'http://www.w3.org/1999/xhtml',
      selector: 'label',
      className: MODULE_LABEL_CLASS,
    },
  ],
}

const labelSides = ['bottom', 'left', 'top', 'right'] as const
const imageSelectors = ['body', 'image', 'thumb']
const svgNamespace = 'http://www.w3.org/2000/svg'

export function withModuleContentMarkup(
  view: NodeView,
  markup: MarkupJSONMarkup | MarkupJSONMarkup[],
) {
  const blockType = view.cell.getData<{ blockType?: string }>()?.blockType
  if (!blockType || blockType === 'Annotation' || blockType === 'ImageNode') {
    return markup
  }

  const items = Array.isArray(markup) ? markup : [markup]
  return items.map((item) => {
    if (
      item.selector === 'label' ||
      (item.tagName === 'foreignObject' &&
        item.children?.some((child) => child.selector === 'label'))
    ) {
      return moduleLabelMarkup
    }
    if (
      (item.tagName === 'image' &&
        imageSelectors.includes(item.selector ?? '')) ||
      (item.tagName === 'text' && item.selector === 'label_middle')
    ) {
      return {
        tagName: 'g',
        selector: `${item.selector}-upright`,
        children: [item],
      }
    }
    return item
  })
}

export function findModuleLabel(view: NodeView) {
  const label = view.findOne('label')
  return label instanceof HTMLElement &&
    label.classList.contains(MODULE_LABEL_CLASS)
    ? label
    : null
}

function styleValue(value: unknown) {
  return typeof value === 'string' ? value : ''
}

export function syncModuleLabel(view: NodeView, label: HTMLElement) {
  const attrs = view.cell.getAttrs().label
  const text = styleValue(attrs?.text)
  if (text !== label.textContent && label !== document.activeElement) {
    label.textContent = text
  }

  // 画布样式仍从已保存的 label 属性读取。
  const style = attrs?.style as Partial<CSSStyleDeclaration> | undefined
  const fontSize = style?.fontSize ?? attrs?.fontSize
  const fontWeight = style?.fontWeight ?? attrs?.fontWeight
  label.style.fontSize =
    typeof fontSize === 'number' ? `${fontSize}px` : styleValue(fontSize)
  label.style.lineHeight = styleValue(style?.lineHeight)
  label.style.fontFamily = styleValue(style?.fontFamily ?? attrs?.fontFamily)
  label.style.fontWeight =
    typeof fontWeight === 'number' ? String(fontWeight) : styleValue(fontWeight)
  label.style.fontStyle = styleValue(style?.fontStyle ?? attrs?.fontStyle)
  label.style.color = styleValue(style?.color ?? attrs?.fill)
  label.style.display = styleValue(style?.display)
}

function fillRectangleIcon(
  group: SVGGElement,
  body: SVGRectElement,
  angle: number,
  clipId: string,
) {
  const bounds = group.getBBox()
  const bodyBounds = body.getBBox()
  const { stroke, strokeWidth } = getComputedStyle(body)
  const inset =
    stroke === 'none' ? 0 : (Number.parseFloat(strokeWidth) || 0) / 2
  const width = Math.max(0, bodyBounds.width - 2 * inset)
  const height = Math.max(0, bodyBounds.height - 2 * inset)
  if (!bounds.width || !bounds.height || !width || !height) return

  const radians = (angle * Math.PI) / 180
  const cos = Math.abs(Math.cos(radians))
  const sin = Math.abs(Math.sin(radians))
  const transform = new DOMMatrix()
    .translate(
      bodyBounds.x + bodyBounds.width / 2,
      bodyBounds.y + bodyBounds.height / 2,
    )
    .rotate(-angle)
    .scale(
      (width * cos + height * sin) / bounds.width,
      (width * sin + height * cos) / bounds.height,
    )
    .translate(-bounds.x - bounds.width / 2, -bounds.y - bounds.height / 2)

  let clip = group.querySelector('clipPath')
  if (!clip) {
    clip = document.createElementNS(svgNamespace, 'clipPath')
    clip.id = clipId
    clip.append(document.createElementNS(svgNamespace, 'rect'))
    group.append(clip)
  }
  const rect = clip.firstElementChild!
  rect.setAttribute('x', String(bodyBounds.x + inset))
  rect.setAttribute('y', String(bodyBounds.y + inset))
  rect.setAttribute('width', String(width))
  rect.setAttribute('height', String(height))
  rect.setAttribute('rx', String(Math.max(0, body.rx.baseVal.value - inset)))
  rect.setAttribute('ry', String(Math.max(0, body.ry.baseVal.value - inset)))
  // 裁剪框追随本体，抵消图片分组的反转与缩放。
  rect.setAttribute('transform', transform.inverse().toString())
  group.setAttribute('transform', transform.toString())
  group.setAttribute('clip-path', `url(#${clipId})`)
}

export function syncModuleContentLayout(view: NodeView) {
  const frame = view.findOne('foreignObject')
  if (!frame?.classList.contains('link-module-label-frame')) return

  const { width, height } = view.cell.getSize()
  const angle = ((view.cell.getAngle() % 360) + 360) % 360
  const sideIndex = Math.round(angle / 90) % 4
  frame.setAttribute('data-side', labelSides[sideIndex])
  // 名称沿节点下边缘的中点移动，HTML 文字始终保持水平。
  frame.setAttribute(
    'transform',
    `translate(${width / 2},${height}) rotate(${-angle})`,
  )

  const sideways = sideIndex % 2 === 1
  const body = view.findOne('body')
  const attrs = view.cell.getAttrs()
  for (const selector of imageSelectors) {
    const group = view.findOne(`${selector}-upright`)
    if (!(group instanceof SVGGElement)) continue
    const imageAttrs = attrs[selector]
    const url = imageAttrs?.href ?? imageAttrs?.xlinkHref
    if (
      imageAttrs?.preserveAspectRatio === 'none' &&
      typeof url === 'string' &&
      url !== '' &&
      body instanceof SVGRectElement
    ) {
      fillRectangleIcon(group, body, angle, `${view.cid}-${selector}-clip`)
      continue
    }
    if (group.hasAttribute('clip-path')) {
      group.querySelector('clipPath')?.remove()
      group.removeAttribute('clip-path')
      const image = view.findOne(selector)
      const ratio = imageAttrs?.preserveAspectRatio
      if (typeof ratio === 'string') {
        image?.setAttribute('preserveAspectRatio', ratio)
      } else {
        image?.removeAttribute('preserveAspectRatio')
      }
    }
    if (angle === 0) {
      group.removeAttribute('transform')
      continue
    }

    const bounds = group.getBBox()
    if (bounds.width <= 0 || bounds.height <= 0) continue
    const x = bounds.x + bounds.width / 2
    const y = bounds.y + bounds.height / 2
    const fit = Math.min(
      1,
      (sideways ? height : width) / bounds.width,
      (sideways ? width : height) / bounds.height,
    )
    group.setAttribute(
      'transform',
      `translate(${x},${y}) rotate(${-angle}) scale(${fit}) translate(${-x},${-y})`,
    )
  }

  const middleLabel = view.findOne('label_middle')
  const labelGroup = view.findOne('label_middle-upright')
  if (middleLabel instanceof SVGTextElement && labelGroup) {
    const transforms = middleLabel.transform.baseVal
    const anchor = transforms.numberOfItems
      ? transforms.getItem(0).matrix
      : null
    // 图内文字保留 X6 的定位，只在锚点上抵消节点旋转。
    labelGroup.setAttribute(
      'transform',
      `rotate(${-angle},${anchor?.e ?? 0},${anchor?.f ?? 0})`,
    )
  }
}

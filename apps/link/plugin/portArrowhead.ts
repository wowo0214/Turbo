import { Dom, edgeToolPresets } from '@antv/x6'

export class PortSourceArrowhead extends edgeToolPresets['source-arrowhead'] {
  override update() {
    const port = this.cellView.getTerminalMagnet(this.type)?.closest('.x6-port')
    const area = port?.querySelector<SVGRectElement>('.link-port-hit-area')
    this.container.classList.toggle('link-connected-port-handle', !!area)
    if (!area) {
      const attrs = this.options.attrs!
      Dom.attr(this.container, {
        d: attrs.d,
        'stroke-width': attrs['stroke-width'],
      })
      return super.update()
    }

    // 拖动手柄复用端口的外侧热区，避开连线末端的箭头偏移。
    Dom.attr(this.container, {
      d: Dom.rectangleToPathData(area),
      'stroke-width': 0,
    })
    const matrix = Dom.getTransformToParentElement(
      area,
      this.graph.view.viewport,
    )
    Dom.transform(this.container as SVGElement, matrix, { absolute: true })
    return this
  }
}

export class PortTargetArrowhead extends PortSourceArrowhead {
  static override defaults = edgeToolPresets['target-arrowhead'].defaults
}

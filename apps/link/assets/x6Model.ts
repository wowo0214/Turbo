import { Graph, Transform } from '@antv/x6'
import {
  BLACK,
  EDGE_STROKE_WIDTH,
  EDGE_WRAPPER_WIDTH,
  RED,
  TARGETMARKER_SIZE,
} from '@/assets/constant'
import type { Edge } from '@antv/x6'
import type { MarkupJSONMarkup } from '@antv/x6/lib/view/markup'

const PREVIEW_EDGE_ARROW_PATH =
  'M1164.9024 530.8416L909.312 786.432 653.7216 530.8416c-19.6608-18.0224-50.7904-18.0224-70.4512 0-19.6608 19.6608-19.6608 50.7904 0 70.4512l291.6352 291.6352c19.6608 18.0224 50.7904 18.0224 70.4512 0l291.6352-291.6352c18.0224-19.6608 18.0224-50.7904 0-70.4512-21.2992-19.6608-52.4288-19.6608-72.0896 0zM558.6944 432.5376L353.8944 227.7376c-19.6608-19.6608-50.7904-19.6608-70.4512 0-19.6608 19.6608-19.6608 50.7904 0 70.4512l203.1616 203.1616c19.6608 19.6608 50.7904 19.6608 70.4512 0 21.2992-18.0224 21.2992-50.7904 1.6384-68.8128zM1525.3504 227.7376c-19.6608-19.6608-50.7904-19.6608-70.4512 0L1250.0992 432.5376c-19.6608 19.6608-19.6608 50.7904 0 70.4512 19.6608 19.6608 50.7904 19.6608 70.4512 0L1523.712 299.8272c21.2992-21.2992 21.2992-52.4288 1.6384-72.0896z'

// ── 注册 subsystem-block shape ──────────────────────────────────────────────
// 继承 text-block（foreignObject + div label），默认 attrs 定位 label 到节点下方
const XHTML_NS = 'http://www.w3.org/1999/xhtml'

export const SUBSYSTEM_BACKGROUND_TOP = '#ffffff'
export const SUBSYSTEM_BACKGROUND_BOTTOM = '#dadada'
export const MASK_SELECTOR = 'mask'
export const OUTLINE_COLOR = 'rgb(102, 194, 255)'
export const DROP_SHADOW_FILTER = {
  name: 'dropShadow',
  args: {
    dx: 2.5,
    dy: 2.5,
    blur: 1.25,
    color: 'black',
    opacity: 0.55,
  },
}

export const moduleIconAttrs = {
  refX: '10%',
  refY: '10%',
  refWidth: '80%',
  refHeight: '80%',
  pointerEvents: 'none',
}

export function createSubsystemBackgroundFill() {
  return {
    type: 'linearGradient' as const,
    stops: [
      { offset: 0, color: SUBSYSTEM_BACKGROUND_TOP },
      { offset: 0.3, color: SUBSYSTEM_BACKGROUND_TOP },
      { offset: 1, color: SUBSYSTEM_BACKGROUND_BOTTOM },
    ],
    attrs: { x1: 0, y1: 0, x2: 0, y2: 1 },
  }
}

/** Simulink 风格尖锐向下封装箭头 */
const ARROW_D = 'M 5.5 1 L 10.5 1 L 10.5 9 L 14.5 9 L 8 15.5 L 1.5 9 L 5.5 9 Z'

/**
 * subsystem-block 的完整 SVG/HTML 结构。
 * mask 是可选的最上层交互结构，避免业务代码增量拼接任意 markup。
 */
export function buildSubsystemMarkup(withMask = false): MarkupJSONMarkup[] {
  const markup: MarkupJSONMarkup[] = [
    { tagName: 'rect', selector: 'body' },
    { tagName: 'image', selector: 'thumb' },
    {
      tagName: 'foreignObject',
      selector: 'foreignObject',
      children: [
        {
          tagName: 'div',
          ns: XHTML_NS,
          selector: 'label',
          style: {
            width: '100%',
            height: '100%',
            position: 'static',
            backgroundColor: 'transparent',
            textAlign: 'center',
            margin: 0,
            padding: '0px 5px',
            boxSizing: 'border-box',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          },
        },
      ],
    },
  ]

  if (withMask) {
    markup.push({
      tagName: 'g',
      selector: MASK_SELECTOR,
      children: [
        { tagName: 'title', textContent: '查看内部封装' },
        { tagName: 'rect', selector: 'maskBg' },
        { tagName: 'path', selector: 'maskArrow' },
      ],
    })
  }

  return markup
}

Graph.registerNode(
  'subsystem-block',
  {
    inherit: 'text-block',
    markup: buildSubsystemMarkup(),
    attrs: {
      body: {
        refWidth: '100%',
        refHeight: '100%',
        fill: createSubsystemBackgroundFill(),
      },
      thumb: {
        refWidth: '100%',
        refHeight: '100%',
        preserveAspectRatio: 'xMidYMid meet',
        pointerEvents: 'none',
      },
      foreignObject: {
        refWidth: '100%',
        refHeight: null,
        refY: '100%',
      },
      label: {
        text: 'Subsystem',
        style: {
          width: 'fit-content',
          height: 'auto',
          whiteSpace: 'pre',
          marginLeft: '50%',
          transform: 'translateX(-50%)',
        },
      },
    },
  },
  true, // HMR 更新
)

// ── 子系统 mask 箭头 ──────────────────────────────────────────────────────────

/** mask 箭头 attrs */
export const maskArrowAttrs = {
  [MASK_SELECTOR]: {
    refX: 3,
    refDy: -21,
    cursor: 'pointer',
    'data-mask': 'subsystem',
  },
  maskBg: {
    width: 20,
    height: 20,
    rx: 2,
    fill: 'transparent',
    stroke: 'transparent',
  },
  maskArrow: {
    d: ARROW_D,
    fill: BLACK,
    stroke: BLACK,
    'stroke-width': 1,
    'stroke-linejoin': 'miter',
    'stroke-miterlimit': 4,
    transform: 'translate(2, 2)',
  },
}

// ──────────────────────────────────────────────────────────────────────────────

export const sourceMarkerAttrs = (state: 'empty' | 'full') => {
  switch (state) {
    case 'empty':
      return {
        name: 'path',
        fill: RED,
        stroke: RED,
        d: PREVIEW_EDGE_ARROW_PATH,
        transform: 'rotate(270) scale(0.015)',
      }
    case 'full':
      return {
        fill: 'none',
      }
  }
}

export const targetMarkerAttrs = (state: 'empty' | 'single' | 'full') => {
  switch (state) {
    case 'empty':
      return {
        name: 'path',
        fill: RED,
        d: PREVIEW_EDGE_ARROW_PATH,
        transform: 'rotate(-90) scale(0.015)',
      }
    case 'single': {
      return {
        name: 'block',
        fill: RED,
        args: { size: TARGETMARKER_SIZE },
        transform: 'rotate(180)',
      }
    }
    case 'full': {
      return {
        name: 'block',
        fill: BLACK,
        args: { size: TARGETMARKER_SIZE },
        transform: 'rotate(180)',
      }
    }
  }
}

/** 正式连线样式 */
export const formalLinkAttrs = {
  attrs: {
    wrap: {
      strokeWidth: EDGE_WRAPPER_WIDTH,
    },
    line: {
      stroke: BLACK,
      strokeWidth: EDGE_STROKE_WIDTH,
      strokeDasharray: null,
    },
  },
}

/** 预览线样式 */
export const previewLinkAttrs = {
  attrs: {
    wrap: {
      strokeWidth: EDGE_WRAPPER_WIDTH,
    },
    line: {
      stroke: RED,
      strokeWidth: EDGE_STROKE_WIDTH,
      strokeDasharray: '6 3',
    },
  },
}

export type EdgeLineStyle = { color?: string; dasharray?: string }
export type EdgeStyleData = { lineStyle?: EdgeLineStyle }

export function getEdgeAppearanceAttrs(
  sourceConnected: boolean,
  targetConnected: boolean,
  style?: EdgeLineStyle,
) {
  const connected = sourceConnected && targetConnected
  const attrs = connected ? formalLinkAttrs.attrs : previewLinkAttrs.attrs
  const color = connected ? (style?.color ?? BLACK) : RED
  const targetState = targetConnected
    ? connected
      ? 'full'
      : 'single'
    : 'empty'
  return {
    ...attrs,
    line: {
      ...attrs.line,
      stroke: color,
      strokeDasharray: connected
        ? (style?.dasharray ?? null)
        : attrs.line.strokeDasharray,
      sourceMarker: sourceMarkerAttrs(sourceConnected ? 'full' : 'empty'),
      targetMarker: { ...targetMarkerAttrs(targetState), fill: color },
    },
  }
}

export function syncEdgeAppearance(edge: Edge) {
  const attrs = getEdgeAppearanceAttrs(
    !!edge.getSourceCellId(),
    !!edge.getTargetCellId(),
    edge.getData<EdgeStyleData>()?.lineStyle,
  )
  const current = edge.getAttrs()
  edge.updateAttrs(
    {
      wrap: { ...current.wrap, ...attrs.wrap },
      line: { ...current.line, ...attrs.line },
    },
    { ignore: true, undo: false },
  )
}

/** 子系统外层端口组 */
export const subsystemPortGroups = {
  inSYS: {
    markup: [
      {
        tagName: 'path',
        selector: 'portBody',
        attrs: { d: 'M 0 0 -9 -5 -9 -3 -3 0 -9 3 -9 5 z' },
      },
    ],
    z: 1,
    attrs: {
      portBody: {
        magnet: true,
        strokeWidth: 10,
        strokeOpacity: 0,
      },
      text: {
        fontSize: 12,
        fontWeight: 'bold',
      },
    },
    position: { name: 'left' },
    label: {
      markup: {
        tagName: 'text',
        selector: 'text',
      },
      position: {
        name: 'right',
        args: { x: 2 },
      },
    },
  },
  outSYS: {
    markup: [
      {
        tagName: 'path',
        selector: 'portBody',
        attrs: { d: 'M 9 0 0 -5 0 -3 6 0 0 3 0 5 z' },
      },
    ],
    z: 1,
    attrs: {
      portBody: {
        magnet: true,
        stroke: '#000000',
        strokeWidth: 10,
        strokeOpacity: 0,
      },
      text: {
        fontSize: 12,
        fontWeight: 'bold',
      },
    },
    position: { name: 'right' },
    label: {
      markup: {
        tagName: 'text',
        selector: 'text',
      },
      position: {
        name: 'left',
        args: { x: -2 },
      },
    },
  },
}

/** 信号端口组定义 */
export const signalPortGroups = {
  in: {
    markup: [
      {
        tagName: 'path',
        selector: 'portBody',
        attrs: { d: 'M 0 0 -9 -5 -9 -3 -3 0 -9 3 -9 5 z' },
      },
    ],
    z: 1,
    attrs: {
      portBody: {
        magnet: true,
        fill: '#000000',
        stroke: '#000000',
        strokeWidth: 10,
        strokeOpacity: 0,
      },
    },
    position: { name: 'left' },
    label: { position: { name: 'left' } },
  },
  out: {
    markup: [
      {
        tagName: 'path',
        selector: 'portBody',
        attrs: { d: 'M 9 0 0 -5 0 -3 6 0 0 3 0 5 z' },
      },
    ],
    z: -1,
    attrs: {
      portBody: {
        magnet: true,
        fill: '#000000',
        stroke: '#000000',
        strokeWidth: 10,
        strokeOpacity: 0,
      },
    },
    position: { name: 'right' },
    label: { position: { name: 'right' } },
  },
}

/** 子系统内部 Inport 模板 */
export const Inport = {
  shape: 'rect',
  size: { width: 52, height: 26 },
  attrs: {
    body: {
      strokeWidth: 2,
      rx: 13,
      ry: 13,
      filter: DROP_SHADOW_FILTER,
    },
    label: {
      refX: '50%',
      refY: '100%',
      refY2: 5,
      textAnchor: 'middle',
      textVerticalAnchor: 'top',
      text: 'In',
    },
  },
  visible: true,
  markup: [
    { tagName: 'rect', selector: 'body' },
    { tagName: 'text', selector: 'label' },
  ],
  data: {
    title: 'In',
    srcBlock: 'simulink/Ports & Subsystems/In1',
    blockType: 'In',
    description: 'Provide an input port for a subsystem or model.',
    paramLables: {
      No: 'No.',
    },
    paramValues: {
      No: '1',
    },
    level: 10,
  },
  ports: {
    items: [{ id: 'o1', group: 'out' }],
    groups: {
      out: signalPortGroups.out,
    },
  },
}

/** 子系统内部 Outport 模板 */
export const Outport = {
  shape: 'rect',
  size: { width: 52, height: 26 },
  attrs: {
    body: {
      strokeWidth: 2,
      rx: 13,
      ry: 13,
      filter: DROP_SHADOW_FILTER,
    },
    label: {
      refX: '50%',
      refY: '100%',
      refY2: 5,
      textAnchor: 'middle',
      textVerticalAnchor: 'top',
      text: 'Out',
    },
  },
  visible: true,
  markup: [
    { tagName: 'rect', selector: 'body' },
    { tagName: 'text', selector: 'label' },
  ],
  data: {
    title: 'Out',
    srcBlock: 'simulink/Ports & Subsystems/Out1',
    blockType: 'Out',
    description: 'Provide an output port for a subsystem or model.',
    paramLables: {
      No: 'No.',
    },
    paramValues: {
      No: '1',
    },
    level: 10,
  },
  ports: {
    items: [{ id: 'i1', group: 'in' }],
    groups: {
      in: signalPortGroups.in,
    },
  },
}

/** 电气端口组定义（圆形造型） */
export const electricalPortGroups = {
  ine: {
    markup: [
      {
        tagName: 'circle',
        selector: 'portBody',
        attrs: { r: 2 },
      },
    ],
    attrs: {
      portBody: {
        magnet: true,
        fill: '#000000',
        stroke: '#000000',
        strokeWidth: 15,
        strokeOpacity: 0,
      },
    },
    position: { name: 'left' },
    label: { position: { name: 'left' } },
  },
  oute: {
    markup: [
      {
        tagName: 'circle',
        selector: 'portBody',
        attrs: { r: 2 },
      },
    ],
    attrs: {
      portBody: {
        magnet: true,
        fill: '#000000',
        stroke: '#000000',
        strokeWidth: 15,
        strokeOpacity: 0,
      },
    },
    position: { name: 'right' },
    label: { position: { name: 'right' } },
  },
}

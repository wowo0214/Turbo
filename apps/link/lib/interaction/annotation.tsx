import { Button, ColorPicker, Input, InputNumber, theme } from 'antd'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { LinkThemeProvider } from '@/lib/interaction/antd-theme'
import {
  readLabelFont,
  resizeAnnotationToLabel,
  setLabelFontSize,
} from '@/lib/interaction/cell-format'
import { isComposingKey } from '@/lib/interaction/input-events'
import { trackFloatingWindowClose } from '@/store/floatingWindowStore'
import type { LabelFont } from '@/lib/schemas/link-theme'
import type { Graph, Node, NodeMetadata } from '@antv/x6'

export const AnnotationNode: NodeMetadata = {
  shape: 'rect',
  size: { width: 80, height: 32 },
  markup: [
    { tagName: 'rect', selector: 'body' },
    { tagName: 'text', selector: 'label' },
  ],
  attrs: {
    body: {
      refWidth: '100%',
      refHeight: '100%',
      fill: '#ffffff',
      fillOpacity: 0,
      stroke: 'transparent',
    },
    label: {
      refX: 8,
      refY: '50%',
      text: '',
      fill: '#000000',
      textAnchor: 'start',
      textVerticalAnchor: 'middle',
    },
  },
  data: {
    title: 'Annotation',
    blockType: 'Annotation',
    level: 10,
  },
}

const activeSessions = new WeakMap<Graph, () => void>()

interface AnnotationValue extends LabelFont {
  text: string
  color: string
}

function AnnotationEditor({
  initialValue,
  clientX,
  clientY,
  onConfirm,
  onCancel,
}: {
  initialValue: AnnotationValue
  clientX: number
  clientY: number
  onConfirm: (value: AnnotationValue) => void
  onCancel: () => void
}) {
  const { token } = theme.useToken()
  const [text, setText] = useState(initialValue.text)
  const [fontSize, setFontSize] = useState(initialValue.fontSize)
  const [color, setColor] = useState(initialValue.color)
  const value = { ...initialValue, text: text.trim(), fontSize, color }

  function confirm() {
    if (value.text) onConfirm(value)
  }

  return (
    <div
      style={{
        position: 'fixed',
        left: Math.max(8, Math.min(clientX, window.innerWidth - 272)),
        top: Math.max(8, Math.min(clientY, window.innerHeight - 104)),
        zIndex: 10000,
        width: 264,
        padding: 8,
        border: `1px solid ${token.colorBorder}`,
        borderRadius: 4,
        background: token.colorBgElevated,
        boxShadow: token.boxShadowSecondary,
      }}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          marginBottom: 6,
        }}
      >
        <InputNumber
          size="small"
          min={8}
          max={72}
          value={fontSize}
          aria-label="字号"
          style={{ width: 64 }}
          onChange={(value) => setFontSize(Number(value ?? 14))}
        />
        <ColorPicker
          size="small"
          value={color}
          onChange={(value) => setColor(value.toHexString())}
        />
        <div style={{ flex: 1 }} />
        <Button size="small" onClick={onCancel}>
          取消
        </Button>
        <Button
          size="small"
          type="primary"
          disabled={!value.text}
          onClick={confirm}
        >
          确定
        </Button>
      </div>
      <Input
        size="small"
        value={text}
        autoFocus
        placeholder="输入注解"
        style={{
          fontSize,
          fontFamily: value.fontFamily,
          fontWeight: value.fontWeight,
          fontStyle: value.fontStyle,
        }}
        onChange={(event) => setText(event.target.value)}
        onPressEnter={(event) => {
          if (isComposingKey(event.nativeEvent)) return
          event.preventDefault()
          confirm()
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !isComposingKey(event.nativeEvent)) {
            onCancel()
          }
        }}
      />
    </div>
  )
}

function readAnnotationValue(
  node: Node,
  graph: Graph,
  font = readLabelFont(node),
): AnnotationValue {
  const label = node.getAttrs().label
  return {
    ...font,
    text: typeof label?.text === 'string' ? label.text : '',
    color: typeof label?.fill === 'string' ? label.fill : '#000000',
    fontFamily:
      font.fontFamily === 'inherit'
        ? getComputedStyle(graph.view.svg).fontFamily
        : font.fontFamily,
  }
}

function openAnnotationEditor(
  graph: Graph,
  clientX: number,
  clientY: number,
  initialValue: AnnotationValue,
  onConfirm: (value: AnnotationValue) => void,
) {
  activeSessions.get(graph)?.()

  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  let destroyed = false

  function destroy() {
    if (destroyed) return
    destroyed = true
    untrackClose()
    if (activeSessions.get(graph) === destroy) activeSessions.delete(graph)
    container.remove()
    queueMicrotask(() => root.unmount())
  }
  const untrackClose = trackFloatingWindowClose(destroy)

  root.render(
    <LinkThemeProvider>
      <AnnotationEditor
        initialValue={initialValue}
        clientX={clientX}
        clientY={clientY}
        onCancel={destroy}
        onConfirm={(value) => {
          if (destroyed || graph.disposed) return
          try {
            onConfirm(value)
          } finally {
            destroy()
          }
        }}
      />
    </LinkThemeProvider>,
  )
  activeSessions.set(graph, destroy)
}

function addCanvasAnnotation(
  graph: Graph,
  node: Node,
  point: { x: number; y: number },
  value: AnnotationValue,
) {
  node.attr({ label: { text: value.text, fill: value.color } })
  if (value.fontSize !== readLabelFont(node).fontSize)
    setLabelFontSize(node, value.fontSize)
  resizeAnnotationToLabel(node, graph)
  node.position(point.x, point.y)
  graph.addNode(node)
  return node
}

export function addTextAnnotation(
  graph: Graph,
  point: { x: number; y: number },
  text: string,
) {
  const node = graph.createNode(structuredClone(AnnotationNode))
  return addCanvasAnnotation(graph, node, point, {
    ...readAnnotationValue(node, graph),
    text,
  })
}

function startAnnotationPlacement(graph: Graph, onPlacementEnd?: () => void) {
  activeSessions.get(graph)?.()

  const previousCursor = graph.container.style.cursor
  graph.container.style.cursor = 'crosshair'
  let placementActive = true

  function cleanup() {
    if (!placementActive) return
    placementActive = false
    graph.container.style.cursor = previousCursor
    if (activeSessions.get(graph) === cleanup) activeSessions.delete(graph)
    onPlacementEnd?.()
  }

  function placeAnnotation(clientX: number, clientY: number) {
    const point = graph.clientToLocal(clientX, clientY)
    cleanup()
    const node = graph.createNode(structuredClone(AnnotationNode))
    const initialValue = readAnnotationValue(node, graph)
    openAnnotationEditor(graph, clientX, clientY, initialValue, (value) => {
      addCanvasAnnotation(graph, node, point, value)
      graph.resetSelection([node])
    })
  }

  activeSessions.set(graph, cleanup)
  return placeAnnotation
}

function editAnnotationNode(
  node: Node,
  graph: Graph,
  clientX: number,
  clientY: number,
) {
  if (node.getData()?.blockType !== 'Annotation') return

  const initialValue = readAnnotationValue(node, graph)
  openAnnotationEditor(graph, clientX, clientY, initialValue, (value) => {
    if (graph.getCellById(node.id) !== node) return
    graph.startBatch('edit-annotation')
    try {
      node.attr({
        label: {
          text: value.text,
          fill: value.color,
        },
      })
      const fontChanged =
        value.fontSize !== initialValue.fontSize &&
        setLabelFontSize(node, value.fontSize)
      if (fontChanged || value.text !== initialValue.text)
        resizeAnnotationToLabel(node, graph)
    } finally {
      graph.stopBatch('edit-annotation')
    }
    graph.resetSelection([node])
  })
}

function cancelAnnotationPlacement(graph: Graph) {
  activeSessions.get(graph)?.()
}

export {
  cancelAnnotationPlacement,
  editAnnotationNode,
  resizeAnnotationToLabel,
  startAnnotationPlacement,
}

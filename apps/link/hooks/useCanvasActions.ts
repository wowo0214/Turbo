import { App } from 'antd'
import { useEffect, useEffectEvent, useState } from 'react'
import { connectAvailablePorts } from '@/lib/graph/edge/connection'
import {
  cancelAnnotationPlacement,
  startAnnotationPlacement,
} from '@/lib/interaction/annotation'
import { listenForCanvasTaps } from '@/lib/interaction/canvas-tap'
import { readCellFormat } from '@/lib/interaction/cell-format'
import { listenForFormatPainter } from '@/lib/interaction/format-painter'
import {
  cancelImageNodePlacement,
  startImageNodePlacement,
} from '@/lib/interaction/image-node'
import { isComposingKey } from '@/lib/interaction/input-events'
import { useGraphStore } from '@/store/graphStore'
import { useSubGraphStore } from '@/store/subGraphStore'
import type { CellFormat } from '@/lib/interaction/cell-format'
import type { Cell, Node } from '@antv/x6'

type CanvasPlacement = { type: 'image' } | { type: 'annotation' }
type PlacementMode = CanvasPlacement['type']
type CanvasCommand =
  | { type: 'connect'; source: Node }
  | { type: 'format-painter'; format: CellFormat }
type CanvasMode =
  | CanvasCommand
  | {
      type: PlacementMode
      place: (clientX: number, clientY: number) => void
    }

function useCanvasActions() {
  const graph = useGraphStore((state) => state.graph)
  const { message } = App.useApp()
  const [mode, setMode] = useState<CanvasMode | null>(null)

  function cancel() {
    if (graph) {
      cancelImageNodePlacement(graph)
      cancelAnnotationPlacement(graph)
    }
    setMode(null)
  }

  function activate(next: CanvasCommand | CanvasPlacement) {
    if (!graph) return
    cancel()
    if (
      (next.type === 'image' || next.type === 'annotation') &&
      mode?.type === next.type
    ) {
      return
    }
    if (
      next.type === 'connect' &&
      mode?.type === 'connect' &&
      mode.source === next.source
    ) {
      return
    }
    if (next.type === 'image' || next.type === 'annotation') {
      const start =
        next.type === 'image'
          ? startImageNodePlacement
          : startAnnotationPlacement
      const place = start(graph, () => {
        setMode((current) => (current?.type === next.type ? null : current))
      })
      setMode({ type: next.type, place })
    } else {
      setMode(next)
    }
  }

  function startFormatPainter(cell: Cell) {
    if (graph?.getCellById(cell.id) !== cell) return
    activate({ type: 'format-painter', format: readCellFormat(cell) })
  }

  const onCanvasTap = useEffectEvent((event: PointerEvent, cell?: Cell) => {
    if (!graph || !mode) return
    switch (mode.type) {
      case 'format-painter':
        return
      case 'connect':
        if (!cell?.isNode() || cell === mode.source) return
        setMode(null)
        void connectAvailablePorts(graph, mode.source, cell)
          .then((count) => {
            if (count === 0) void message.warning('没有可连接的端口')
          })
          .catch(() => message.error('连线失败'))
        return
      default:
        mode.place(event.clientX, event.clientY)
    }
  })

  const cancelOnEscape = useEffectEvent((event: KeyboardEvent) => {
    if (
      mode &&
      event.key === 'Escape' &&
      !event.defaultPrevented &&
      !isComposingKey(event)
    )
      cancel()
  })

  const cancelOnNavigation = useEffectEvent(() => {
    cancel()
  })

  const getTouchMenuGraphId = useEffectEvent(() =>
    mode ? undefined : useSubGraphStore.getState().currentGraphId,
  )

  useEffect(() => {
    if (!graph) return

    const taps = listenForCanvasTaps(graph, onCanvasTap, getTouchMenuGraphId)
    document.addEventListener('keydown', cancelOnEscape)
    const unsubscribe = useSubGraphStore.subscribe((state, previous) => {
      if (state.currentGraphId !== previous.currentGraphId) {
        taps.cancel()
        cancelOnNavigation()
      }
    })
    return () => {
      unsubscribe()
      document.removeEventListener('keydown', cancelOnEscape)
      taps.dispose()
      cancelImageNodePlacement(graph)
      cancelAnnotationPlacement(graph)
    }
  }, [graph])

  const format = mode?.type === 'format-painter' ? mode.format : undefined
  useEffect(() => {
    if (graph && format) {
      return listenForFormatPainter(graph, format, () => setMode(null))
    }
  }, [graph, format])

  const placement =
    mode?.type === 'image' || mode?.type === 'annotation' ? mode.type : null

  return {
    mode,
    placement,
    activate,
    startFormatPainter,
    cancel,
  }
}

export { useCanvasActions }
export type { PlacementMode }

import { useLayoutEffect, useState } from 'react'
import { _patchScrollerForceUpdate } from '@/plugin/X6patch'
import { useGraphStore } from '@/store/graphStore'
import type { EntryGraphModel } from '@/lib/schemas/graph-model'
import type { Graph, Scroller } from '@antv/x6'

type GraphLoadingStage = 'initializing' | 'restoring' | 'ready'

/** 每次进入画布，在模型加载与布局完成后适应当前图层。 */
function useGraphViewport(layoutReady: boolean, model?: EntryGraphModel) {
  const graph = useGraphStore((state) => state.graph)
  const [readyFor, setReadyFor] = useState<{
    graph: Graph
    model?: EntryGraphModel
  } | null>(null)

  const stage: GraphLoadingStage =
    !graph || !layoutReady
      ? 'initializing'
      : readyFor?.graph === graph && readyFor.model === model
        ? 'ready'
        : 'restoring'

  useLayoutEffect(() => {
    if (!graph || !layoutReady) return
    const scroller = graph.getPlugin<Scroller>('scroller')
    if (!scroller) return
    let firstFrame = 0
    let secondFrame = 0
    firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => {
        if (graph.getCellCount() > 0) {
          _patchScrollerForceUpdate(scroller)
          graph.zoomToFit({ padding: 16, useCellGeometry: true, maxScale: 1.2 })
        } else {
          // 空模块以 100% 缩放显示，并定位到画布页面中心。
          graph.zoomTo(1)
          _patchScrollerForceUpdate(scroller)
          graph.centerPoint(
            (scroller.options.pageWidth ?? graph.options.width) / 2,
            (scroller.options.pageHeight ?? graph.options.height) / 2,
          )
        }
        setReadyFor({ graph, model })
      })
    })

    return () => {
      cancelAnimationFrame(firstFrame)
      cancelAnimationFrame(secondFrame)
    }
  }, [graph, layoutReady, model])

  return stage
}

export { useGraphViewport }
export type { GraphLoadingStage }

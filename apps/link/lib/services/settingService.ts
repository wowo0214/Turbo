import { useConfigStore } from '@/store/configStore'
import type { Graph, Selection } from '@antv/x6'

const HIDE_EDGE_VERTEX_ATTRIBUTE = 'data-link-hide-edge-vertices'

interface ConfigurableSelectionImpl {
  options: {
    movingRouterFallback?: string
  }
}

interface ConfigurableSelection {
  selectionImpl?: ConfigurableSelectionImpl
}

function createSettingServiceInternal() {
  /** 注册 Selection 性能配置，并随 Graph 生命周期清理订阅。 */
  function registerSelectionSettings(graph: Graph, selection: Selection) {
    const selectionImpl = (selection as unknown as ConfigurableSelection)
      .selectionImpl
    if (!selectionImpl)
      throw new Error('Selection must be mounted before settings registration')

    function syncMovingRouterFallback(enabled: boolean) {
      selectionImpl!.options.movingRouterFallback = enabled ? 'orth' : undefined
    }

    syncMovingRouterFallback(
      useConfigStore.getState().selectionMovingRouterFallbackEnabled,
    )
    const unsubscribe = useConfigStore.subscribe(
      (state) => state.selectionMovingRouterFallbackEnabled,
      syncMovingRouterFallback,
    )

    const dispose = graph.dispose.bind(graph)
    graph.dispose = (clean?: boolean) => {
      unsubscribe()
      dispose(clean)
    }
  }

  /** 折点显隐只改样式（透明），折点工具和拖动行为不变。 */
  function registerEdgeVertexSettings(graph: Graph) {
    function syncEdgeVertexVisible(visible: boolean) {
      if (visible) graph.container.removeAttribute(HIDE_EDGE_VERTEX_ATTRIBUTE)
      else graph.container.setAttribute(HIDE_EDGE_VERTEX_ATTRIBUTE, '')
    }

    syncEdgeVertexVisible(useConfigStore.getState().edgeVertexVisible)
    const unsubscribe = useConfigStore.subscribe(
      (state) => state.edgeVertexVisible,
      syncEdgeVertexVisible,
    )

    const dispose = graph.dispose.bind(graph)
    graph.dispose = (clean?: boolean) => {
      unsubscribe()
      graph.container.removeAttribute(HIDE_EDGE_VERTEX_ATTRIBUTE)
      dispose(clean)
    }
  }

  return { registerSelectionSettings, registerEdgeVertexSettings }
}

let settingServiceInstance:
  | ReturnType<typeof createSettingServiceInternal>
  | undefined

function createSettingService() {
  return (settingServiceInstance ??= createSettingServiceInternal())
}

export { createSettingService }

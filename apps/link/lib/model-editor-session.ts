import { finishKeyboardMove } from '@/lib/interaction/keyboard-move'
import { leaveActiveModelDraft } from '@/lib/model-autosave'
import { useBottomPanelStore } from '@/store/bottomPanelStore'
import { resetCanvasInteraction } from '@/store/flags'
import { resetFloatingWindows } from '@/store/floatingWindowStore'
import { useGraphStore } from '@/store/graphStore'
import { useHistoryParamNoticeStore } from '@/store/historyParamNoticeStore'
import { useSimulationStore } from '@/store/simulationStore'

function endModelEditorSession() {
  const graph = useGraphStore.getState().graph
  if (graph && !graph.disposed) finishKeyboardMove(graph)
  leaveActiveModelDraft()
  resetFloatingWindows()
  resetCanvasInteraction()
  useBottomPanelStore.setState(useBottomPanelStore.getInitialState())
  useHistoryParamNoticeStore.setState(
    useHistoryParamNoticeStore.getInitialState(),
  )
  useSimulationStore.setState(useSimulationStore.getInitialState())
}

export { endModelEditorSession }

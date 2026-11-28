import {
  Graph,
  History,
  Selection,
  Scroller,
  Clipboard,
  Transform,
} from '@antv/x6'
import { copySelection, pasteAndSelect } from '@/services/clipboard-service'
import { connectAvailablePorts } from '@/services/connection-service'
import { createContextMenuService } from '@/services/contextMenu-servicer'
import * as insertion from '@/services/edge-insertion-service'
import * as routing from '@/services/routing-service'
import { mergeToSubsystem } from '@/services/subsystem-service'
import { useGraphStore } from '@/store/graphStore'
import { useSubGraphStore } from '@/store/subGraphStore'
import {
  registerNodeRouteListeners,
  registerEdgeInsertionListeners,
  registerEdgeMarkerListeners,
} from '@/utils/hooks/useGraphListener'
import { registerM2PVerticesTool } from '@/utils/plugin/m2pVerticesTool'
import { openPinDragPaper } from '@/utils/plugin/openPinDragPaper'
import { registerRatioAnchorTool } from '@/utils/plugin/ratioAnchorTool'
import '@/utils/plugin/X6patch'

registerM2PVerticesTool()
registerRatioAnchorTool()
const graph = new Graph({
  container: document.getElementById('graph')!,
  width: 1100,
  height: 700,
  grid: { size: 20, visible: true },
  async: false,
  connecting: {
    sourceConnectionPoint: 'anchor',
    targetConnectionPoint: 'anchor',
  },
})
graph.use(
  new History({
    enabled: true,
    beforeAddCommand: (_event, args) =>
      !args ||
      !('options' in args) ||
      (args.options as { undo?: boolean })?.undo !== false,
  }),
)
graph.use(
  new Selection({
    enabled: true,
    multiple: true,
    rubberband: true,
    movable: true,
    showNodeSelectionBox: true,
  }),
)
graph.use(new Scroller({ enabled: true, pannable: false, autoResize: false }))
graph.use(new Clipboard({ enabled: true }))
graph.use(
  new Transform({ resizing: { enabled: true }, rotating: { enabled: true } }),
)
useGraphStore.setState({ graph })
routing.getRoutingSession(graph)
registerNodeRouteListeners(graph)
registerEdgeInsertionListeners(graph)
registerEdgeMarkerListeners(graph)
openPinDragPaper(graph)

function node(id: string, x: number, y: number) {
  return graph.addNode({
    id,
    shape: 'rect',
    x,
    y,
    width: 60,
    height: 40,
    attrs: { body: { fill: '#eef3ff', stroke: '#456' }, label: { text: id } },
    ports: {
      groups: {
        in: { position: 'left', attrs: { circle: { r: 4, magnet: true } } },
        out: { position: 'right', attrs: { circle: { r: 4, magnet: true } } },
      },
      items: [
        { id: 'in', group: 'in' },
        { id: 'out', group: 'out' },
      ],
    },
  })
}
function reset() {
  routing.invalidateRouting(graph)
  graph.disableHistory()
  graph.resetCells([])
  graph.zoomTo(1)
  node('a', 80, 80)
  node('b', 640, 80)
  node('c', 80, 380)
  node('d', 640, 380)
  const manual = graph.addEdge({
    id: 'manual',
    source: { cell: 'a', port: 'out' },
    target: { cell: 'b', port: 'in' },
    vertices: [
      { x: 160, y: 100 },
      { x: 240, y: 100 },
      { x: 240, y: 240 },
      { x: 540, y: 240 },
      { x: 540, y: 100 },
      { x: 620, y: 100 },
    ],
    data: { routingMode: 'manual' },
    attrs: { line: { stroke: '#334455' } },
  })
  const auto = graph.addEdge({
    id: 'auto',
    source: { cell: 'c', port: 'out' },
    target: { cell: 'd', port: 'in' },
    data: { routingMode: 'auto' },
    attrs: { line: { stroke: '#334455' } },
  })
  graph.enableHistory()
  graph.cleanHistory()
  return { manual, auto }
}
async function ready() {
  await routing.routeEdges(graph, [])
}
function handles(id = 'manual') {
  const edge = graph.getCellById(id)
  edge?.addTools(
    [
      {
        name: 'm2p-vertices',
        args: { addable: false, removable: false, removeRedundancies: false },
      },
    ],
    { undo: false },
  )
}
function state() {
  return {
    cells: graph.toJSON().cells,
    undo: graph.getUndoStackSize(),
    redo: graph.getRedoStackSize(),
    batches: {
      ...(graph.model as unknown as { batches: Record<string, number> })
        .batches,
    },
  }
}
function position(x: number, y: number) {
  return graph.localToClient(x, y).toJSON()
}
Object.assign(window, {
  routingFixture: {
    graph,
    routing,
    insertion,
    reset,
    node,
    ready,
    handles,
    state,
    position,
    createContextMenuService,
    connectAvailablePorts,
    copySelection,
    pasteAndSelect,
    mergeToSubsystem,
    useSubGraphStore,
  },
})
reset()
await routing.ensureRoutingReady()
Object.assign(window, { routingFixtureReady: true })

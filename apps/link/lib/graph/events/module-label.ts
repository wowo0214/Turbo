import { message } from 'antd'
import { isRoutingReplay } from 'libavoid-js/x6'
import { createCommonService } from '@/lib/services/commonService'
import { captureCommittedGraph } from '@/lib/graph/edge/committed-graph'
import { findModuleLabel } from '@/lib/graph/view/module-content'
import {
  canSetModuleLabelVisibility,
  getModuleLabelVisibility,
} from '@/lib/graph/view/module-label-visibility'
import { createSubsystemService } from '@/lib/services/subsystemService'
import { useSubGraphStore } from '@/store/subGraphStore'
import type { CellView, EventArgs, Graph, History, Node } from '@antv/x6'

const commonService = createCommonService()
const { isIONode } = commonService
const { assignUniqueIOLabel } = createSubsystemService()

// ── Label 唯一性（node:added 自动递增，IO 改名重复时恢复）───────────────
function createModuleLabelHandlers(graph: Graph) {
  const visibility = createModuleLabelVisibilityHandlers(graph)
  function getIOLabelError(node: Node, label: string) {
    if (!isIONode(node)) return
    if (!label.trim()) return 'In/Out 节点 label 不能为空'
    if (
      graph
        .getNodes()
        .some(
          (other) =>
            other !== node &&
            isIONode(other) &&
            other.attr('label/text') === label,
        )
    )
      return `IO节点不允许重名：${label}`
  }

  function nodeAddedHandler({ node }: EventArgs['node:added']) {
    if (!graph.isHistoryEnabled()) return
    if (node.getData()?.blockType === 'Annotation') return
    const rawLabel = node.attr<string>('label/text') ?? ''
    const ioNode = isIONode(node)
    if (!rawLabel && !ioNode) return

    const { currentGraphId, syncGraph } = useSubGraphStore.getState()
    if (ioNode) {
      if (isRoutingReplay(graph)) return
      assignUniqueIOLabel(graph, node)
      syncGraph(captureCommittedGraph(graph))
      return
    }

    syncGraph(captureCommittedGraph(graph))
    node.attr(
      'label/text',
      commonService.ensureLabelUnique(rawLabel, currentGraphId),
    )
    syncGraph(captureCommittedGraph(graph))
  }

  function IONodeChangeAttrsHandler({
    node,
    previous,
  }: EventArgs['node:change:attrs']) {
    if (!isIONode(node) || isRoutingReplay(graph)) return
    const rawLabel = node.attr<string>('label/text') ?? ''

    const previousLabel = previous?.label?.text
    const invalidMessage = getIOLabelError(node, rawLabel)
    if (!invalidMessage) {
      useSubGraphStore.getState().syncGraph(captureCommittedGraph(graph))
      return
    }
    if (typeof previousLabel !== 'string' || !previousLabel.trim()) {
      throw new Error(`IO node ${node.id} previous label is required`)
    }

    void message.error(invalidMessage)
    node.attr('label/text', previousLabel, { ignore: true, undo: false })
    const history = graph.getPlugin<History>('history')
    if (history) {
      const top = history['undoStack'].at(-1)
      const commands = top ? (Array.isArray(top) ? top : [top]) : []
      if (
        commands.length > 0 &&
        commands.every(
          (cmd) =>
            cmd.event === 'cell:change:attrs' &&
            'key' in cmd.data &&
            cmd.data.key === 'attrs' &&
            cmd.data.id === node.id,
        )
      ) {
        history['undoStack'].pop()
        void graph.trigger('history:change', { cmds: null, options: {} })
      }
    }
    const { syncGraph } = useSubGraphStore.getState()
    syncGraph(captureCommittedGraph(graph))
  }

  // ── 可编辑 Label（text-block subsystem，mouseenter 惰性设置）──────────────
  function setupEditableModuleLabel({ node }: EventArgs['node:mouseenter']) {
    const view = graph.findViewByCell(node)
    if (!view?.isNodeView()) return
    const labelDiv = findModuleLabel(view)
    if (!labelDiv) return

    // 已设置过则跳过，避免重复绑定事件监听器
    if (labelDiv.contentEditable === 'plaintext-only') return

    Object.assign(labelDiv.style, {
      cursor: 'text',
      userSelect: 'text',
      outline: 'none',
    })
    labelDiv.contentEditable = 'plaintext-only'
    labelDiv.addEventListener('mousedown', (ev) => ev.stopPropagation())
    labelDiv.addEventListener('contextmenu', (ev) => {
      if (document.activeElement === labelDiv) ev.stopPropagation()
    })
    labelDiv.addEventListener('blur', () => {
      const text = labelDiv.textContent ?? ''
      if (node.getData()?.blockType === 'Subsystem' && !text.trim()) {
        labelDiv.textContent = node.attr<string>('label/text') ?? ''
        void message.warning('子系统名称不能为空')
      } else {
        const invalidMessage = getIOLabelError(node, text)
        if (invalidMessage) {
          labelDiv.textContent = node.attr<string>('label/text') ?? ''
          void message.error(invalidMessage)
        } else {
          node.attr('label/text', text)
        }
      }
      window.getSelection()?.removeAllRanges()
    })
  }

  return {
    nodeAddedHandler,
    IONodeChangeAttrsHandler,
    setupEditableModuleLabel,
    visibility,
  }
}

function createModuleLabelVisibilityHandlers(graph: Graph) {
  const heldLabels = new Set<Element>()

  function releaseLabels() {
    for (const label of heldLabels) {
      label.removeAttribute('data-module-label-drag-visible')
    }
    heldLabels.clear()
  }

  function holdVisibleLabels(nodes: Node[]) {
    releaseLabels()
    for (const node of nodes) {
      const label = graph.findViewByCell(node)?.findOne('label')
      if (
        label?.getAttribute('data-module-label-visibility') === 'auto' &&
        getComputedStyle(label).visibility === 'visible'
      ) {
        label.setAttribute('data-module-label-drag-visible', '')
        heldLabels.add(label)
      }
    }
  }

  function onNodeMouseDown({ node, e }: EventArgs['node:mousedown']) {
    if (e.button === 0 && !e.target.closest('.x6-port')) {
      holdVisibleLabels([node])
    }
  }

  function onBoxMouseDown({ nodes, e }: EventArgs['box:mousedown']) {
    if (e.button === 0) holdVisibleLabels(nodes)
  }

  function syncLabel(view: CellView) {
    if (!view.cell.isNode()) return
    const label = view.findOne('label')
    if (!label) return

    if (canSetModuleLabelVisibility(view.cell)) {
      label.setAttribute(
        'data-module-label-visibility',
        getModuleLabelVisibility(view.cell),
      )
    } else {
      label.removeAttribute('data-module-label-visibility')
    }
  }

  function onRender({ view }: EventArgs['view:render']) {
    syncLabel(view)
  }

  function syncNodeLabel(node: Node) {
    const view = graph.findViewByCell(node)
    if (view) syncLabel(view)
  }

  function syncAll() {
    graph.getNodes().forEach(syncNodeLabel)
  }

  return {
    graph: {
      'view:render': onRender,
      'node:change:data': ({ node }: EventArgs['node:change:data']) =>
        syncNodeLabel(node),
      'node:mousedown': onNodeMouseDown,
      'box:mousedown': onBoxMouseDown,
      'node:mouseup': releaseLabels,
      'box:mouseup': releaseLabels,
    },
    syncAll,
    dispose: releaseLabels,
  }
}

export { createModuleLabelHandlers }

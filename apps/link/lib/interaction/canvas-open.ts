import { GUARD_BLOCK_TYPES } from '@/hof/withNodeGuard'
import { MODULE_LABEL_CLASS } from '@/lib/graph/view/module-content'
import { editAnnotationNode } from '@/lib/interaction/annotation'
import { selectImageForNode } from '@/lib/interaction/image-node'
import { createInteractiveService } from '@/lib/services/interactiveService'
import type { EventArgs, Graph } from '@antv/x6'

const interactiveService = createInteractiveService()

// ── 空白双击 → 添加模块 ──────────────────────────────────────────────
function handleBlankDoubleClick({ x, y, e }: EventArgs['blank:dblclick']) {
  interactiveService.openAddBlockCommand(x, y, e.clientX, e.clientY)
}

function handleNodeDoubleClick(
  graph: Graph,
  onSubsystemDoubleClick: (args: EventArgs['node:dblclick']) => void,
  args: EventArgs['node:dblclick'],
) {
  const blockType = args.node.getData()?.blockType
  // 特殊 GUARD_BLOCK_TYPES 跳过
  if (GUARD_BLOCK_TYPES.includes(blockType)) {
    onSubsystemDoubleClick(args)
    return
  }
  // 过滤 非 Scope 双击
  if (String(blockType ?? '').toLowerCase() === 'scope') {
    handleScopeDoubleClick(args)
    return
  }
  void editNodeOnDoubleClick(graph, args)
}

function handleScopeDoubleClick({ node, e }: EventArgs['node:dblclick']) {
  // Scope 双击文本 → 不打开仿真窗口
  if ((e.target as Element).closest(`.${MODULE_LABEL_CLASS}`)) return
  interactiveService.openScopeWindow(node)
}

// ── Node 双击编辑 ──────────────────────────────────────────────────────────
async function editNodeOnDoubleClick(
  graph: Graph,
  { node, e }: EventArgs['node:dblclick'],
) {
  const blockType = node.getData()?.blockType
  if (blockType === 'Annotation') {
    editAnnotationNode(node, graph, e.clientX, e.clientY)
    return
  }
  if (blockType === 'ImageNode') {
    await selectImageForNode(node, graph)
    return
  }
  if ((e.target as Element).closest(`.${MODULE_LABEL_CLASS}`)) return
  // 默认：打开参数设置悬浮窗口
  interactiveService.openNodeParamWindow(node)
}

export { handleBlankDoubleClick, handleNodeDoubleClick }

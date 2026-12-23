import { captureCommittedGraph } from '@/lib/graph/edge/committed-graph'
import { useSubGraphStore } from '@/store/subGraphStore'
import type { Node } from '@antv/x6'

export type ModuleLabelVisibility = 'auto' | 'show' | 'hide'

export function canSetModuleLabelVisibility(node: Node) {
  const blockType = node.getData<{ blockType?: string }>()?.blockType
  return blockType !== 'Annotation' && blockType !== 'ImageNode'
}

export function getModuleLabelVisibility(node: Node): ModuleLabelVisibility {
  const visibility = node.getData<{
    moduleLabelVisibility?: ModuleLabelVisibility
  }>()?.moduleLabelVisibility
  if (visibility === 'auto' || visibility === 'show' || visibility === 'hide') {
    return visibility
  }
  return node.attr<string>('label/style/display') === 'none' ? 'hide' : 'auto'
}

export function setModuleLabelVisibility(
  node: Node,
  visibility: ModuleLabelVisibility,
) {
  if (!canSetModuleLabelVisibility(node)) return

  node.setData({ moduleLabelVisibility: visibility }, { undo: false })
  if (node.attr<string>('label/style/display') === 'none') {
    node.attr('label/style/display', '', { undo: false })
  }
  const graph = node.model?.graph
  if (graph) {
    const { syncGraph, recomputeDirty } = useSubGraphStore.getState()
    syncGraph(captureCommittedGraph(graph))
    recomputeDirty()
  }
}

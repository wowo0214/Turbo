import {
  AppstoreOutlined,
  ApartmentOutlined,
  SisternodeOutlined,
} from '@ant-design/icons'
import { Splitter, Tree } from 'antd'
import { useState } from 'react'
import { useShallow } from 'zustand/shallow'
import { focusCellInSubGraph } from '@/lib/graph/graph-navigation'
import { useSubGraphStore } from '@/store/subGraphStore'
import { useSubSystemTabStore } from '@/store/subSystemTabStore'
import type { GraphJSON, SubGraphMap } from '@/lib/schemas/graph-model'
import type { TreeDataNode } from 'antd'
import type { Key } from 'react'

type GraphJsonCell = GraphJSON['cells'][number] & {
  id?: string
  shape?: string
  attrs?: { label?: { text?: unknown } }
  data?: { title?: unknown }
}

function buildHierarchyTree(subGraphs: SubGraphMap, rootId: string) {
  function buildSubGraphNode(graphId: string): TreeDataNode {
    const subGraph = subGraphs[graphId]
    return {
      key: `graph:${graphId}`,
      title: graphId === rootId ? 'root' : subGraph.name,
      icon: graphId === rootId ? <ApartmentOutlined /> : <SisternodeOutlined />,
      children: subGraph.childrenIds.map(buildSubGraphNode),
    }
  }

  return [buildSubGraphNode(rootId)]
}

function buildCurrentGraphNodes(
  subGraphs: SubGraphMap,
  currentGraphId: string,
): TreeDataNode[] {
  const cells = (subGraphs[currentGraphId]?.graphJson.cells ??
    []) as GraphJsonCell[]
  return cells
    .filter((cell) => cell.shape !== 'edge' && cell.id && !subGraphs[cell.id])
    .map((cell) => {
      const labelText = cell.attrs?.label?.text
      const title = cell.data?.title
      return {
        key: `cell:${cell.id}`,
        title:
          typeof labelText === 'string' && labelText.trim()
            ? labelText.trim()
            : typeof title === 'string' && title.trim()
              ? title.trim()
              : cell.id,
        icon: <AppstoreOutlined />,
      }
    })
}

function HierarchyPanel() {
  const { currentPathIds, rootId, subGraphs } = useSubGraphStore(
    useShallow((state) => ({
      currentPathIds: state.currentPathIds,
      rootId: state.rootId,
      subGraphs: state.subGraphs,
    })),
  )
  const treeData = buildHierarchyTree(subGraphs, rootId)
  const currentGraphId = currentPathIds[currentPathIds.length - 1]
  const [previewSelection, setPreviewSelection] = useState({
    baseGraphId: currentGraphId,
    previewGraphId: currentGraphId,
  })
  const candidatePreviewGraphId =
    previewSelection.baseGraphId === currentGraphId
      ? previewSelection.previewGraphId
      : currentGraphId
  const effectivePreviewGraphId = subGraphs[candidatePreviewGraphId]
    ? candidatePreviewGraphId
    : currentGraphId
  const previewGraphKey = `graph:${effectivePreviewGraphId}`
  const previewGraphNodes = buildCurrentGraphNodes(
    subGraphs,
    effectivePreviewGraphId,
  )
  const previewGraphName =
    effectivePreviewGraphId === rootId
      ? 'root'
      : (subGraphs[effectivePreviewGraphId]?.name ?? effectivePreviewGraphId)
  const currentPathKeys = currentPathIds.map((id) => `graph:${id}`)
  const currentPathSignature = currentPathKeys.join('\0')
  const [expandedState, setExpandedState] = useState<{
    pathSignature: string
    keys: Key[]
  }>(() => ({
    pathSignature: currentPathSignature,
    keys: currentPathKeys,
  }))
  const effectiveExpandedKeys =
    expandedState.pathSignature === currentPathSignature
      ? expandedState.keys
      : Array.from(new Set([...expandedState.keys, ...currentPathKeys]))

  return (
    <Splitter
      orientation="horizontal"
      className="h-full min-h-0 flex-1 overflow-hidden bg-background"
      classNames={{
        dragger: 'diagram-splitter-dragger',
        panel: 'flex h-full min-h-0 flex-col overflow-hidden',
      }}
    >
      <Splitter.Panel
        defaultSize="50%"
        min="20%"
        style={{ overflow: 'hidden' }}
      >
        <div className="flex h-full min-h-0 flex-col">
          <div className="min-h-0 flex-1 overflow-auto p-2 [scrollbar-gutter:stable]">
            <Tree
              blockNode
              expandedKeys={effectiveExpandedKeys}
              selectedKeys={[previewGraphKey]}
              showIcon
              showLine
              treeData={treeData}
              className="min-w-max bg-transparent"
              onExpand={(keys) =>
                setExpandedState({ pathSignature: currentPathSignature, keys })
              }
              onSelect={(selectedKeys) => {
                const key = selectedKeys[0]
                if (typeof key !== 'string') return
                setPreviewSelection({
                  baseGraphId: currentGraphId,
                  previewGraphId: key.slice(6),
                })
              }}
              onDoubleClick={(_, node) => {
                const key = node.key
                if (typeof key !== 'string') return
                useSubSystemTabStore.getState().navigateWithin(key.slice(6))
              }}
            />
          </div>
        </div>
      </Splitter.Panel>

      <Splitter.Panel min="20%" style={{ overflow: 'hidden' }}>
        <div className="flex h-full min-h-0 flex-col">
          <div className="flex h-10 shrink-0 items-center gap-3 border-b border-border bg-muted px-2 text-sm font-medium text-foreground">
            <span>当前图层节点</span>
            <span className="truncate text-xs font-normal text-muted-foreground">
              {previewGraphName} 共 {previewGraphNodes.length} 个
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-2 [scrollbar-gutter:stable]">
            <Tree
              blockNode
              treeData={previewGraphNodes}
              className="min-w-max bg-transparent"
              onSelect={(_, info) => {
                const key = info.node.key
                if (typeof key !== 'string') return
                focusCellInSubGraph(effectivePreviewGraphId, key.slice(5))
              }}
            />
          </div>
        </div>
      </Splitter.Panel>
    </Splitter>
  )
}

export { HierarchyPanel }

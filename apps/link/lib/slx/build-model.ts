import { Graph, Edge } from '@antv/x6'
import {
  EDGE_TARGET_CP_OFFSET,
  GRAPH_PAGE_HEIGHT,
  GRAPH_PAGE_WIDTH,
  ROOT_GRAPH_ID,
} from '@/assets/constant'
import { getEdgeAppearanceAttrs } from '@/assets/x6Model'
import { createCommonService } from '@/lib/services/commonService'
import { arrangeGraph, type ArrangeMethod } from '@/lib/graph/layout/auto-arrange'
import { blockParameterErrors } from '@/lib/graph/params/block-parameter-rules'
import { setModuleLabelVisibility } from '@/lib/graph/view/module-label-visibility'
import { createSubsystemService } from '@/lib/services/subsystemService'
import { createInteractiveService } from '@/lib/services/interactiveService'
import { applySlxOrientation } from './layout'
import type { SlxBlock, SlxModel } from './read-model'
import type { BlockResource, BlockResources } from '@/lib/client/blocks'
import type { EntryGraphModel, SubGraphMap } from '@/lib/schemas/graph-model'
import type { Block } from '@/lib/schemas/stencil'
import type { Node, NodeProperties } from '@antv/x6'

const blockAliases = new Map([
  ['inport', 'in'],
  ['outport', 'out'],
  ['discreteintegrator', 'discretetimeintegrator'],
  ['logic', 'logicaloperator'],
  ['trigonometry', 'trigonometricfunction'],
  ['roundingfunction', 'rounding'],
])
const { createCatalogNode, prepareCatalogNodeForPlacement } =
  createInteractiveService()
const { getPortGroup, isIONode, resize } = createCommonService()
const { withSyncedSubsystemPorts } = createSubsystemService()

type Direction = 'in' | 'out'
type SubsystemIO = Record<
  Direction,
  { id: string; label: string; port: number }[]
>
type ImportedNode = {
  node: Node
  io?: SubsystemIO
}

function normalizeType(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function normalizePath(path: string) {
  return path.trim().replace(/\s+/g, ' ').toLowerCase()
}

function catalogMatchRank(type: string, resource: BlockResource) {
  const catalogType = normalizeType(resource.type)
  if (type === catalogType) return 4
  if (`${type}block` === catalogType) return 3
  if (type === normalizeType(resource.block.data.blockType)) return 2
  if (
    type === normalizeType(resource.block.data.srcBlock.split('/').at(-1) ?? '')
  )
    return 1
  return 0
}

function findTemplate(block: SlxBlock, catalog: BlockResource[]) {
  const rawType = normalizeType(block.type)
  if (rawType === 'sum' && block.parameters.IconShape === 'rectangular') {
    const add = catalog.find(({ type }) => type === 'AddBlock')
    if (add) return add.block
  }
  const type = blockAliases.get(rawType) ?? rawType
  const path = block.sourceBlock && normalizePath(block.sourceBlock)
  const leaf = path ? normalizeType(path.split('/').at(-1) ?? '') : ''
  let best: BlockResource | undefined
  let bestRank = 0
  for (const resource of catalog) {
    const pathRank =
      path === normalizePath(resource.block.data.srcBlock) ? 100 : 0
    const typeRank = catalogMatchRank(type, resource)
    const leafRank = leaf ? catalogMatchRank(leaf, resource) : 0
    const genericSubsystem = type === 'subsystem' && !!leaf && leaf !== type
    const rank =
      pathRank +
      (genericSubsystem ? leafRank * 10 + typeRank : typeRank * 10 + leafRank)
    if (rank > bestRank) {
      best = resource
      bestRank = rank
    }
  }
  return best?.block
}

function createImportedNode(
  template: Block,
  name: string,
  parameters: SlxBlock['parameters'],
  issues: string[],
) {
  const metadata = structuredClone(template)
  const { blockType, paramValues } = metadata.data
  for (const key of Object.keys(paramValues)) {
    const value = parameters[key]
    if (value === undefined) continue
    paramValues[key] = value
    if (key === 'Inputs' && blockType === 'Product' && /^\d+$/.test(value)) {
      const count = Number(value)
      if (count >= 1 && count <= 400) paramValues[key] = '*'.repeat(count)
    } else if (
      key === 'Inputs' &&
      (blockType === 'Add' || blockType === 'Sum')
    ) {
      const signs = value.replace(/[|\s]/g, '')
      if (/^[+-]+$/.test(signs)) paramValues[key] = signs
      else if (
        /^\d+$/.test(signs) &&
        Number(signs) >= 1 &&
        Number(signs) <= 400
      )
        paramValues[key] = '+'.repeat(Number(signs))
    }
  }
  if (
    blockType === 'Gain' &&
    paramValues.Multiplication === 'Element-wise(K.*u)'
  ) {
    paramValues.Multiplication = 'Element-wise(.*)'
  }
  const errors = blockParameterErrors(metadata.data)
  if (errors.length) {
    for (const error of errors) issues.push(`${name}：${error}`)
    return
  }
  const node = createCatalogNode(metadata)
  prepareCatalogNodeForPlacement(node)
  node.attr('label/text', name)
  return node
}

function findPort(
  imported: ImportedNode | undefined,
  direction: Direction,
  port: number,
) {
  const index =
    imported?.io?.[direction].findIndex((item) => item.port === port) ??
    port - 1
  return imported?.node
    .getPorts()
    .filter((item) => getPortGroup(item) === direction)
    .sort((a, b) =>
      String(a.id).localeCompare(String(b.id), undefined, { numeric: true }),
    )[index]?.id
}

function buildLayerEdges(
  edges: SlxModel['edges'],
  nodes: Map<string, ImportedNode>,
  cells: SubGraphMap[string]['graphJson']['cells'],
) {
  let skippedEdges = 0
  const trunks = new Map<string, Edge>()
  const occupiedInputs = new Set<string>()
  for (const { source, target } of edges) {
    const sourceNode = nodes.get(source.sid)
    const targetNode = nodes.get(target.sid)
    const sourcePort = findPort(sourceNode, 'out', source.port)
    const targetPort = findPort(targetNode, 'in', target.port)
    const targetKey = `${target.sid}:${target.port}`
    if (
      !sourceNode ||
      !sourcePort ||
      !targetNode ||
      !targetPort ||
      occupiedInputs.has(targetKey)
    ) {
      skippedEdges++
      continue
    }

    const sourceKey = `${source.sid}:${source.port}`
    const trunk = trunks.get(sourceKey)
    const attrs = getEdgeAppearanceAttrs(true, true)
    const edge = Edge.create({
      source: trunk
        ? {
            cell: trunk.id,
            anchor: { name: 'ratio', args: { ratio: 0.5 } },
          }
        : { cell: sourceNode.node.id, port: sourcePort },
      target: { cell: targetNode.node.id, port: targetPort },
      attrs: trunk
        ? { ...attrs, line: { ...attrs.line, sourceMarker: null } }
        : attrs,
    })
    if (!trunk) trunks.set(sourceKey, edge)
    occupiedInputs.add(targetKey)
    cells.push(edge.toJSON())
  }
  return skippedEdges
}

export async function buildSlxModel(
  model: SlxModel,
  resources: BlockResources,
  method: ArrangeMethod,
) {
  const catalog = [...resources.blocks].sort((a, b) =>
    a.type.localeCompare(b.type),
  )
  const subGraphs: SubGraphMap = {}
  const skippedBlocks: string[] = []
  const issues: string[] = []
  let skippedEdges = 0
  function buildLayer(
    layer: SlxModel,
    id: string,
    name: string,
    parentId: string | null,
    deep: number,
  ): SubsystemIO {
    const childrenIds: string[] = []
    const cells: SubGraphMap[string]['graphJson']['cells'] = []
    const nodes = new Map<string, ImportedNode>()
    const io: SubsystemIO = { in: [], out: [] }
    subGraphs[id] = {
      id,
      name,
      deep,
      parentId,
      childrenIds,
      graphJson: { cells },
    }

    for (const block of layer.blocks) {
      const template = findTemplate(block, catalog)
      if (!template) {
        skippedBlocks.push(`${block.name} (${block.type})`)
        continue
      }

      const node = createImportedNode(
        template,
        block.name,
        block.parameters,
        issues,
      )
      if (!node) continue
      const rawName = normalizeType(block.name).replace(/\d+$/, '')
      const automaticName = [
        block.type,
        template.data.title,
        template.data.blockType,
      ].some((name) => normalizeType(name) === rawName)
      if (block.parameters.ShowName === 'off') {
        setModuleLabelVisibility(node, 'hide')
      } else if (
        block.parameters.HideAutomaticName === 'off' ||
        !automaticName
      ) {
        setModuleLabelVisibility(node, 'show')
      }
      const imported: ImportedNode = { node }
      if (template.data.blockType === 'Subsystem') {
        const child = block.subsystem ?? {
          blocks: [],
          edges: [],
          skippedEdges: 0,
        }
        imported.io = buildLayer(child, node.id, block.name, id, deep + 1)
        childrenIds.push(node.id)
        const { ports } = withSyncedSubsystemPorts(
          node.toJSON() as NodeProperties,
          imported.io,
          [],
        )
        node.prop('ports', ports)
        resize(node)
      } else if (isIONode(node)) {
        const direction = isIONode(node, 'in') ? 'in' : 'out'
        io[direction].push({
          id: node.id,
          label: block.name,
          port: block.portNumber ?? 1,
        })
      }
      applySlxOrientation(node, block)
      nodes.set(block.sid, imported)
      node.position(GRAPH_PAGE_WIDTH / 2, GRAPH_PAGE_HEIGHT / 2)
      cells.push(node.toJSON())
    }
    skippedEdges +=
      layer.skippedEdges + buildLayerEdges(layer.edges, nodes, cells)
    io.in.sort((a, b) => a.port - b.port)
    io.out.sort((a, b) => a.port - b.port)
    return io
  }

  buildLayer(model, ROOT_GRAPH_ID, ROOT_GRAPH_ID, null, 0)
  if (issues.length) throw new Error(issues.join('；'))
  const container = document.createElement('div')
  container.style.cssText =
    'position:fixed;visibility:hidden;pointer-events:none'
  document.body.appendChild(container)
  const graph = new Graph({
    container,
    width: 1,
    height: 1,
    async: false,
    interacting: false,
    connecting: {
      sourceConnectionPoint: 'anchor',
      targetConnectionPoint: {
        name: 'anchor',
        args: { offset: EDGE_TARGET_CP_OFFSET },
      },
    },
  })
  try {
    for (const layer of Object.values(subGraphs)) {
      if (!layer.graphJson.cells.some((cell) => cell.shape !== 'edge')) continue
      graph.fromJSON(layer.graphJson)
      if (
        !(await arrangeGraph(graph, method, {
          animate: false,
          trackActiveLayer: false,
        }))
      ) {
        throw new Error(`无法自动排列图层：${layer.name}`)
      }
      layer.graphJson.cells = graph.toJSON().cells
    }
  } finally {
    graph.dispose()
    container.remove()
  }
  const graphModel: EntryGraphModel = {
    catalogVersion: resources.version,
    currentGraphId: ROOT_GRAPH_ID,
    rootId: ROOT_GRAPH_ID,
    hideAutomaticModuleNames: true,
    subGraphs,
  }
  return { graphModel, skippedBlocks, skippedEdges }
}

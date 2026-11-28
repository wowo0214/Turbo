import { Edge, Polyline } from '@antv/x6'
import { fallbackEdgeToManhattan, getPortRouteGeometry } from 'libavoid-js/x6'
import { ROOT_GRAPH_ID } from '@/assets/constant'
import { getEdgeAppearanceAttrs } from '@/assets/x6Model'
import { createCommonService } from '@/lib/common'
import { setModuleLabelVisibility } from '@/lib/graph/module-label-visibility'
import { isIONode, withSyncedSubsystemPorts } from '@/lib/graph/subsystem'
import { createInteractiveService } from '@/lib/interaction/interactive'
import {
  branchJoin,
  branchProbe,
  orderSignalRoutes,
  orthogonalPath,
  sharedWaypoints,
} from './branch-routing'
import { applySlxOrientation, layoutSlxNodes } from './layout'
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
const { getPortGroup, resize } = createCommonService()

type Direction = 'in' | 'out'
type SubsystemIO = Record<
  Direction,
  { id: string; label: string; port: number }[]
>
type ImportedNode = {
  node: Node
  position?: NonNullable<SlxBlock['position']>
  io?: SubsystemIO
}
type Point = { x: number; y: number }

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
) {
  const metadata = structuredClone(template)
  const { blockType, paramValues } = metadata.data
  for (const key of Object.keys(paramValues)) {
    const value = parameters[key]
    if (value === undefined) continue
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
    } else {
      paramValues[key] = value
    }
  }
  const node = createCatalogNode(metadata)
  prepareCatalogNodeForPlacement(node)
  node.attr('label/text', name)
  return node
}

function squareWaveParameters(block: SlxBlock) {
  if (normalizeType(block.type) !== 'signalgenerator') return
  const {
    WaveForm,
    Units = 'Hertz',
    TimeSource,
    Frequency,
    Amplitude = '1',
  } = block.parameters
  if (
    WaveForm?.toLowerCase() !== 'square' ||
    (TimeSource && TimeSource.toLowerCase() !== 'use simulation time')
  )
    return
  const frequency = Number(Frequency)
  const period = (Units.toLowerCase() === 'hertz' ? 1 : 2 * Math.PI) / frequency
  const amplitude = Number(Amplitude)
  if (
    !Number.isFinite(period) ||
    period <= 0 ||
    !Number.isFinite(2 * amplitude)
  )
    return
  return {
    pulse: {
      Period: String(period),
      PulseWidth: '50',
      Amplitude: String(2 * amplitude),
      PhaseDelay: String(period / 2),
    },
    bias: { Bias: String(-amplitude) },
  }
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

function sourceRouteOrigin(
  { node, position }: ImportedNode,
  point: Point,
  scale: number,
) {
  if (!position?.width || !position.height) return point
  const { x, y, width, height } = node.getBBox().bbox(node.getAngle())
  return {
    x: x + width / 2 + ((point.x - x) / width - 0.5) * position.width * scale,
    y:
      y + height / 2 + ((point.y - y) / height - 0.5) * position.height * scale,
  }
}

function buildLayerEdges(
  edges: SlxModel['edges'],
  nodes: Map<string, ImportedNode>,
  cells: SubGraphMap[string]['graphJson']['cells'],
  scale: number,
) {
  let skippedEdges = 0
  const trunks = new Map<
    string,
    { edge: Edge; points: Point[]; path?: Point[] }[]
  >()
  const occupiedInputs = new Set<string>()
  const signals = Map.groupBy(
    edges,
    ({ source }) => `${source.sid}:${source.port}`,
  )
  const routesInOrder = Array.from(signals.values()).flatMap(orderSignalRoutes)
  for (const { source, target, points = [] } of routesInOrder) {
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
    const routes = trunks.get(sourceKey) ?? []
    let trunk = routes[0]
    let shared = 0
    for (const route of routes) {
      const prefix = sharedWaypoints(points, route.points)
      if (prefix > shared) {
        trunk = route
        shared = prefix
      }
    }
    const sourceGeometry = getPortRouteGeometry(sourceNode.node, sourcePort)
    const targetGeometry = getPortRouteGeometry(targetNode.node, targetPort)
    const sourcePoint = sourceGeometry?.point
    const origin =
      sourcePoint && sourceRouteOrigin(sourceNode, sourcePoint, scale)
    const project = (point: Point) => ({
      x: (origin?.x ?? 0) + point.x * scale,
      y: (origin?.y ?? 0) + point.y * scale,
    })
    const bends = points.slice(shared).map(project)
    const split =
      shared && sourcePoint ? project(points[shared - 1]) : undefined
    const join =
      trunk?.path && targetGeometry
        ? branchJoin(trunk.path, targetGeometry, split, bends.length === 0)
        : undefined
    const start = trunk ? join : sourcePoint
    const hasFanout = (signals.get(sourceKey)?.length ?? 0) > 1
    const path =
      hasFanout && start && targetGeometry && sourceNode !== targetNode
        ? orthogonalPath(
            start,
            bends,
            targetGeometry,
            trunk ? undefined : (sourceGeometry ?? undefined),
          )
        : undefined
    const ratio =
      join && trunk?.path
        ? new Polyline(trunk.path).closestPointNormalizedLength(join)
        : 0.5
    const probe = join && path?.[1] ? branchProbe(join, path[1]) : undefined
    const attrs = getEdgeAppearanceAttrs(true, true)
    const edge = Edge.create({
      source: trunk
        ? {
            cell: trunk.edge.id,
            anchor: probe
              ? {
                  name: 'orth',
                  args: { fallbackAt: `${ratio * 100}%`, slxJoin: join },
                }
              : { name: 'ratio', args: { ratio } },
          }
        : { cell: sourceNode.node.id, port: sourcePort },
      target: { cell: targetNode.node.id, port: targetPort },
      attrs: trunk
        ? { ...attrs, line: { ...attrs.line, sourceMarker: null } }
        : attrs,
    })
    fallbackEdgeToManhattan(
      edge,
      trunk ? undefined : sourceGeometry?.direction,
      targetGeometry?.direction,
    )
    if (path) {
      const vertices = path.slice(1, -1)
      edge.setRouter('normal')
      edge.setVertices(probe ? [probe, ...vertices] : vertices)
    } else if (sourcePoint && bends.length) {
      edge.setVertices(bends)
    }
    routes.push({ edge, points, path })
    trunks.set(sourceKey, routes)
    occupiedInputs.add(targetKey)
    cells.push(edge.toJSON())
  }
  return skippedEdges
}

export function buildSlxModel(model: SlxModel, resources: BlockResources) {
  const catalog = [...resources.blocks].sort((a, b) =>
    a.type.localeCompare(b.type),
  )
  const subGraphs: SubGraphMap = {}
  const skippedBlocks: string[] = []
  let skippedEdges = 0
  const pulseTemplate = catalog.find(
    ({ type }) => type === 'PulseGeneratorBlock',
  )?.block
  const biasTemplate = catalog.find(({ type }) => type === 'BiasBlock')?.block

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
    const entries: {
      node: Node
      position: NonNullable<SlxBlock['position']>
    }[] = []
    const pulseNodes: {
      sid: string
      pulse: Node
      bias: Node
      target: string
    }[] = []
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
      const squareWave =
        pulseTemplate && biasTemplate && squareWaveParameters(block)
      const template = squareWave ? biasTemplate : findTemplate(block, catalog)
      if (!template || !block.position) {
        skippedBlocks.push(`${block.name} (${block.type})`)
        continue
      }

      const node = createImportedNode(
        template,
        block.name,
        squareWave ? squareWave.bias : block.parameters,
      )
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
      const imported: ImportedNode = { node, position: block.position }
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
      if (squareWave && pulseTemplate) {
        const pulse = createImportedNode(
          pulseTemplate,
          `${block.name} Pulse`,
          squareWave.pulse,
        )
        applySlxOrientation(pulse, block)
        pulseNodes.push({
          sid: `pulse:${block.sid}`,
          pulse,
          bias: node,
          target: block.sid,
        })
      }
      nodes.set(block.sid, imported)
      entries.push({ node, position: block.position })
    }
    const { scale } = layoutSlxNodes(entries)
    for (const { node } of entries) cells.push(node.toJSON())
    const edges = [...layer.edges]
    for (const { sid, pulse, bias, target } of pulseNodes) {
      const biasPosition = bias.getPosition()
      const direction = getPortRouteGeometry(
        pulse,
        findPort({ node: pulse }, 'out', 1) ?? '',
      )?.normal
      const displacement =
        Math.max(pulse.getSize().width, pulse.getSize().height) + 64
      pulse.setPosition(
        biasPosition.x - (direction?.x ?? 1) * displacement,
        biasPosition.y - (direction?.y ?? 0) * displacement,
      )
      nodes.set(sid, { node: pulse })
      cells.push(pulse.toJSON())
      edges.push({ source: { sid, port: 1 }, target: { sid: target, port: 1 } })
    }
    skippedEdges +=
      layer.skippedEdges + buildLayerEdges(edges, nodes, cells, scale)
    io.in.sort((a, b) => a.port - b.port)
    io.out.sort((a, b) => a.port - b.port)
    return io
  }

  buildLayer(model, ROOT_GRAPH_ID, ROOT_GRAPH_ID, null, 0)
  const graphModel: EntryGraphModel = {
    currentGraphId: ROOT_GRAPH_ID,
    rootId: ROOT_GRAPH_ID,
    hideAutomaticModuleNames: true,
    subGraphs,
  }
  return { graphModel, skippedBlocks, skippedEdges }
}

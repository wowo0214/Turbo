import type { Edge, Graph, Node } from '@antv/x6'

type PortDirection = 'left' | 'right' | 'top' | 'bottom'
type RoutePoint = { x: number; y: number }
type RouteVector = { x: number; y: number }
type SelectionRouteBounds = RoutePoint & { width: number; height: number }
type SelectionRouteTerminal = {
  point: RoutePoint
  direction?: PortDirection
  onSelection?: boolean
}

type PortRouteGeometry = {
  point: RoutePoint
  normal: RouteVector
  direction: PortDirection
  stubPoint: RoutePoint
  checkpoint: RoutePoint
}

type RoutingOptions = {
  reason?:
    | 'global'
    | 'arrange'
    | 'node'
    | 'parent'
    | 'connect'
    | 'terminal'
    | 'preview'
    | 'insert'
    | 'copy'
    | 'rotate'
    | 'resize'
    | 'ports'
    | 'subsystem'
  force?: boolean
  preserveVertices?: boolean
  normalizeBranch?: boolean
  repositionBranch?: boolean
}
declare function routeAllEdges(graph: Graph): Promise<void>
declare function routeEdge(edge: Edge, options?: RoutingOptions): Promise<void>
declare function routeEdges(
  graph: Graph,
  edges: Edge[],
  options?: RoutingOptions,
): Promise<void>
declare function routeEdgesImmediately(
  graph: Graph,
  edges: Edge[],
  options?: RoutingOptions,
): Map<Edge, RoutePoint> | undefined
declare function routeSelectionSpans(
  spans: readonly {
    start: SelectionRouteTerminal
    end: SelectionRouteTerminal
  }[],
  obstacles: readonly SelectionRouteBounds[],
  selection: SelectionRouteBounds,
  fixed?: readonly (readonly RoutePoint[])[],
): (RoutePoint[] | null)[] | null
declare function routeNodeEdges(
  graph: Graph,
  nodes: Node[],
  options?: RoutingOptions,
): Promise<void>
declare function captureNodeRoutes(graph: Graph, nodes: Node[]): void
declare function captureEdgeRoutes(
  graph: Graph,
  edges: Edge[],
  options?: { gesture?: boolean },
): void
declare function finishEdgeRoutes(graph: Graph, edges: Edge[]): void
declare function finishNodeRoutes(graph: Graph, nodes: Node[]): void
declare function beginManualEdgeEdit(edge: Edge): void
declare function finishManualEdgeEdit(
  edge: Edge,
  original: RoutePoint[],
  options?: { rerouteDependents?: boolean },
): Promise<void>
declare function routeDependentEdges(edge: Edge): Promise<void>
declare function getRoutingSession(graph: Graph): {
  readonly revision: number
  readonly disposed: boolean
  readonly promise: Promise<void> | null
  dispose(): void
}
declare function invalidateRouting(graph: Graph): void
declare function isRoutingReplay(graph: Graph): boolean
declare function ensureRoutingReady(): Promise<void>
declare function fallbackEdgeToManhattan(
  edge: Edge,
  sourceDirection?: PortDirection,
  targetDirection?: PortDirection,
): void
declare function isCompleteNodeEdge(edge: Edge): boolean
declare function isRoutingNode(node: Node): boolean
declare function getPortRouteGeometry(
  node: Node,
  portId: string,
): PortRouteGeometry | null
declare function simplifyRoutePoints(
  points: RoutePoint[],
  protectedIndices?: Set<number>,
): RoutePoint[]
declare const ROUTE_SPACING: Readonly<{
  edgeToNodeGap: number
  edgeToEdgeGap: number
  stubSize: number
}>
declare const ARRANGE_EDGE_TO_NODE_GAP: number

export {
  ARRANGE_EDGE_TO_NODE_GAP,
  ROUTE_SPACING,
  fallbackEdgeToManhattan,
  getPortRouteGeometry,
  simplifyRoutePoints,
  ensureRoutingReady,
  isCompleteNodeEdge,
  isRoutingNode,
  type PortRouteGeometry,
  routeAllEdges,
  routeEdge,
  routeEdges,
  routeEdgesImmediately,
  routeSelectionSpans,
  routeNodeEdges,
  captureNodeRoutes,
  captureEdgeRoutes,
  finishNodeRoutes,
  finishEdgeRoutes,
  beginManualEdgeEdit,
  finishManualEdgeEdit,
  routeDependentEdges,
  getRoutingSession,
  invalidateRouting,
  isRoutingReplay,
  type RoutingOptions,
}

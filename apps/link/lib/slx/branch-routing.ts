import { Polyline } from '@antv/x6'
import { simplifyRoutePoints } from 'libavoid-js/x6'
import type { PortRouteGeometry } from 'libavoid-js/x6'

type Point = { x: number; y: number }
type Axis = 'x' | 'y'

function portAxis(port: PortRouteGeometry): Axis {
  return port.direction === 'left' || port.direction === 'right' ? 'x' : 'y'
}

export function sharedWaypoints(a: Point[], b: Point[]) {
  let count = 0
  while (a[count] && a[count].x === b[count]?.x && a[count].y === b[count]?.y)
    count++
  return count
}

export function orderSignalRoutes<T extends { points?: Point[] }>(signal: T[]) {
  const routes = signal.toSorted(
    (a, b) => (a.points?.length ?? 0) - (b.points?.length ?? 0),
  )
  let primary = 0
  let depth = 1
  // Keep the longest shared corridor on one edge when it has staggered taps.
  for (let index = routes.length - 1; index > 0; index--) {
    const points = routes[index].points ?? []
    const tapDepths = new Set(
      routes.map((route, other) =>
        other === index ? 0 : sharedWaypoints(points, route.points ?? []),
      ),
    )
    tapDepths.delete(0)
    if (tapDepths.size > depth) {
      primary = index
      depth = tapDepths.size
    }
  }
  return primary ? [routes[primary], ...routes.toSpliced(primary, 1)] : routes
}

export function branchJoin(
  parent: Point[],
  target: PortRouteGeometry,
  intended?: Point,
  direct = false,
) {
  if (direct) {
    const axis = portAxis(target)
    const across = axis === 'x' ? 'y' : 'x'
    const origin = target.stubPoint
    let nearest: Point | undefined
    for (let index = 1; index < parent.length; index++) {
      const a = parent[index - 1]
      const b = parent[index]
      if (
        a[axis] !== b[axis] ||
        origin[across] < Math.min(a[across], b[across]) ||
        origin[across] > Math.max(a[across], b[across]) ||
        (a[axis] - origin[axis]) * target.normal[axis] < 0
      )
        continue
      if (
        !nearest ||
        Math.abs(a[axis] - origin[axis]) <
          Math.abs(nearest[axis] - origin[axis])
      ) {
        nearest = { ...origin, [axis]: a[axis] }
      }
    }
    if (nearest) return nearest
  }
  return new Polyline(parent).closestPoint(intended ?? target.stubPoint)
}

export function orthogonalPath(
  start: Point,
  bends: Point[],
  target: PortRouteGeometry,
  source?: PortRouteGeometry,
) {
  const result = [start]
  let axis = source ? portAxis(source) : undefined
  const nextPoints =
    source && bends.length === 0
      ? [source.stubPoint, target.stubPoint]
      : [...bends, target.stubPoint]
  for (const [index, next] of nextPoints.entries()) {
    const current = result.at(-1)!
    if (current.x !== next.x && current.y !== next.y) {
      const approach = portAxis(target)
      const across = approach === 'x' ? 'y' : 'x'
      const last = index === nextPoints.length - 1
      const previous = result.at(-2)
      if (
        last &&
        axis === across &&
        previous &&
        (next[across] - current[across]) * (next[across] - previous[across]) <=
          0
      ) {
        // Trim a bend that overshoots the port alignment.
        result[result.length - 1] = { ...current, [across]: next[across] }
      } else if (
        last &&
        axis === approach &&
        previous &&
        Math.abs(next[across] - current[across]) <=
          Math.abs(target.point[approach] - target.stubPoint[approach]) &&
        (current[approach] - previous[approach]) * target.normal[approach] <
          0 &&
        (next[approach] - current[approach]) * target.normal[approach] < 0
      ) {
        // Leave the shared waypoint before correcting for the port position.
        const middle = (current[approach] + next[approach]) / 2
        result.push(
          { ...current, [approach]: middle },
          { ...next, [approach]: middle },
        )
      } else {
        const firstAxis = last
          ? across
          : (axis ??
            (Math.abs(next.x - current.x) > Math.abs(next.y - current.y)
              ? 'x'
              : 'y'))
        result.push({ ...current, [firstAxis]: next[firstAxis] })
      }
    }
    if (current.x === next.x && current.y === next.y) continue
    const previous = result.at(-1)!
    axis = previous.y === next.y ? 'x' : 'y'
    result.push(next)
  }
  result.push(target.point)
  return simplifyRoutePoints(result)
}

export function branchProbe(start: Point, next: Point) {
  const axis = start.y === next.y ? 'x' : 'y'
  const delta = next[axis] - start[axis]
  return {
    ...start,
    [axis]: start[axis] + Math.sign(delta) * Math.min(4, Math.abs(delta) / 2),
  }
}

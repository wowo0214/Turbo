import { PriorityQueue } from '@antv/x6'
import type {
  SelectionRouteBounds as Bounds,
  SelectionRoutePoint as Point,
} from './selection-route-sections'

type Box = { left: number; right: number; top: number; bottom: number }
type Axis = 'x' | 'y'

const samePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y
const distance = (a: Point, b: Point) =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y)

function contains(box: Box, { x, y }: Point) {
  return x > box.left && x < box.right && y > box.top && y < box.bottom
}

function crosses(box: Box, a: Point, b: Point) {
  if (a.x === b.x) {
    return (
      a.x > box.left &&
      a.x < box.right &&
      Math.min(a.y, b.y) < box.bottom &&
      Math.max(a.y, b.y) > box.top
    )
  }
  return (
    a.y > box.top &&
    a.y < box.bottom &&
    Math.min(a.x, b.x) < box.right &&
    Math.max(a.x, b.x) > box.left
  )
}

function simplify(points: Point[]) {
  const result = [points[0]]
  for (const point of points.slice(1, -1)) {
    if (!samePoint(point, result.at(-1)!)) result.push(point)
  }
  const end = points.at(-1)!
  while (result.length > 1 && samePoint(result.at(-1)!, end)) result.pop()
  result.push(end)
  return result.filter((point, i) => {
    const previous = result[i - 1]
    const next = result[i + 1]
    return (
      !previous ||
      !next ||
      distance(previous, point) + distance(point, next) !==
        distance(previous, next) ||
      !(
        (previous.x === point.x && next.x === point.x) ||
        (previous.y === point.y && next.y === point.y)
      )
    )
  })
}

function repairPrevious(start: Point, end: Point, previous: readonly Point[]) {
  if (previous.length < 3) return []
  const points = previous.slice(1, -1).map(({ x, y }) => ({ x, y }))
  const first = points[0]
  const last = points.at(-1)!
  const oldStart = previous[0]
  const oldEnd = previous.at(-1)!
  if (oldStart.y === first.y) first.y = start.y
  else if (oldStart.x === first.x) first.x = start.x
  if (oldEnd.y === previous.at(-2)!.y) last.y = end.y
  else if (oldEnd.x === previous.at(-2)!.x) last.x = end.x
  return [start, ...points, end]
}

function nearbyObstacles(start: Point, end: Point, boxes: Box[]) {
  const area = {
    left: Math.min(start.x, end.x),
    right: Math.max(start.x, end.x),
    top: Math.min(start.y, end.y),
    bottom: Math.max(start.y, end.y),
  }
  const nearby = new Set<Box>()
  let previousSize: number
  do {
    previousSize = nearby.size
    for (const box of boxes) {
      if (
        nearby.has(box) ||
        box.left > area.right ||
        box.right < area.left ||
        box.top > area.bottom ||
        box.bottom < area.top
      )
        continue
      nearby.add(box)
      area.left = Math.min(area.left, box.left)
      area.right = Math.max(area.right, box.right)
      area.top = Math.min(area.top, box.top)
      area.bottom = Math.max(area.bottom, box.bottom)
    }
  } while (nearby.size !== previousSize)
  return [...nearby]
}

function searchBridge(
  start: Point,
  end: Point,
  boxes: Box[],
  nearby: Box[],
  clear: (a: Point, b: Point) => boolean,
) {
  type Step = {
    x: number
    y: number
    axis?: Axis
    cost: number
    previous?: Step
  }
  const xs = [
    ...new Set([
      start.x,
      end.x,
      ...nearby.flatMap((box) => [box.left, box.right]),
    ]),
  ].sort((a, b) => a - b)
  const ys = [
    ...new Set([
      start.y,
      end.y,
      ...nearby.flatMap((box) => [box.top, box.bottom]),
    ]),
  ].sort((a, b) => a - b)
  const open = new PriorityQueue<Step>()
  const costs = new Map<number, number>()
  const blocked = new Map<number, boolean>()
  const moves = [
    { dx: 1, dy: 0, axis: 'x' },
    { dx: -1, dy: 0, axis: 'x' },
    { dx: 0, dy: 1, axis: 'y' },
    { dx: 0, dy: -1, axis: 'y' },
  ] as const
  open.insert(distance(start, end), {
    x: xs.indexOf(start.x),
    y: ys.indexOf(start.y),
    cost: 0,
  })
  while (!open.isEmpty()) {
    const current = open.remove()!
    const stateId =
      2 * (current.y * xs.length + current.x) + Number(current.axis === 'y')
    if (current.axis && current.cost !== costs.get(stateId)) continue
    const point = { x: xs[current.x], y: ys[current.y] }
    if (samePoint(point, end)) {
      const route = [end]
      for (let step = current.previous; step?.previous; step = step.previous) {
        route.push({ x: xs[step.x], y: ys[step.y] })
      }
      route.push(start)
      return simplify(route.reverse())
    }
    for (const { dx, dy, axis } of moves) {
      // Skip grid intersections inside obstacles, but still check the whole new leg.
      for (
        let x = current.x + dx, y = current.y + dy;
        x >= 0 && x < xs.length && y >= 0 && y < ys.length;
        x += dx, y += dy
      ) {
        const next = { x: xs[x], y: ys[y] }
        const position = y * xs.length + x
        let isBlocked = blocked.get(position)
        if (isBlocked === undefined) {
          isBlocked =
            !samePoint(next, end) &&
            !samePoint(next, start) &&
            boxes.some((box) => contains(box, next))
          blocked.set(position, isBlocked)
        }
        if (isBlocked) continue
        if (!clear(point, next)) break
        const id = 2 * position + Number(axis === 'y')
        const cost =
          current.cost +
          distance(point, next) +
          (current.axis && current.axis !== axis ? 8 : 0)
        if (cost < (costs.get(id) ?? Infinity)) {
          costs.set(id, cost)
          open.insert(cost + distance(next, end), {
            x,
            y,
            axis,
            cost,
            previous: current,
          })
        }
        break
      }
    }
  }
}

/** Route only the span between two selection constraints, retaining useful exterior bends. */
export function routeSelectionBridge(
  start: Point,
  end: Point,
  previous: readonly Point[],
  obstacles: readonly Bounds[],
): Point[] {
  const boxes = obstacles
    .filter((box) => box.width > 0 && box.height > 0)
    .map((box) => ({
      left: box.x,
      right: box.x + box.width,
      top: box.y,
      bottom: box.y + box.height,
    }))
  const clear = (a: Point, b: Point) => {
    if (samePoint(a, b)) return true
    if (a.x !== b.x && a.y !== b.y) return false
    const touchesStart = samePoint(a, start) || samePoint(b, start)
    const touchesEnd = samePoint(a, end) || samePoint(b, end)
    return boxes.every(
      (box) =>
        (touchesStart && contains(box, start)) ||
        (touchesEnd && contains(box, end)) ||
        !crosses(box, a, b),
    )
  }
  const valid = (points: Point[]) =>
    points.length > 1 &&
    points.every(
      (point, index) => index === 0 || clear(points[index - 1], point),
    )

  const preserved = [start, ...previous.slice(1, -1), end]
  if (valid(preserved)) return simplify(preserved)
  const repaired = repairPrevious(start, end, previous)
  if (valid(repaired)) return simplify(repaired)

  const horizontal = (x: number) => [
    start,
    { x, y: start.y },
    { x, y: end.y },
    end,
  ]
  const vertical = (y: number) => [
    start,
    { x: start.x, y },
    { x: end.x, y },
    end,
  ]
  const horizontalFirst = horizontal(end.x)
  const verticalFirst = vertical(end.y)
  const preferred =
    previous[0]?.x === previous[1]?.x ? verticalFirst : horizontalFirst
  const other = preferred === verticalFirst ? horizontalFirst : verticalFirst
  if (valid(preferred)) return simplify(preferred)
  if (valid(other)) return simplify(other)

  const nearby = nearbyObstacles(start, end, boxes)
  const channels = nearby.flatMap((box) => [
    horizontal(box.left),
    horizontal(box.right),
    vertical(box.top),
    vertical(box.bottom),
  ])
  channels.sort(
    (a, b) =>
      distance(a[0], a[1]) +
      distance(a[2], a[3]) -
      distance(b[0], b[1]) -
      distance(b[2], b[3]),
  )
  const openChannel = channels.find(valid)
  if (openChannel) return simplify(openChannel)
  return searchBridge(start, end, boxes, nearby, clear) ?? simplify(preferred)
}

export type SelectionRoutePoint = { x: number; y: number }

export type SelectionRouteBounds = SelectionRoutePoint & {
  width: number
  height: number
}

export type SelectionRouteSection = {
  inside: boolean
  points: SelectionRoutePoint[]
}

export function splitSelectionRoute(
  points: readonly SelectionRoutePoint[],
  bounds: SelectionRouteBounds,
): SelectionRouteSection[] {
  const { x, y, width, height } = bounds
  const min = { x: Math.min(x, x + width), y: Math.min(y, y + height) }
  const max = { x: Math.max(x, x + width), y: Math.max(y, y + height) }
  const sections: SelectionRouteSection[] = []

  function append(
    inside: boolean,
    start: SelectionRoutePoint,
    end: SelectionRoutePoint,
  ) {
    const section = sections.at(-1)
    if (section?.inside === inside) section.points.push(end)
    else sections.push({ inside, points: [start, end] })
  }

  let start = points[0]
  for (let i = 1; i < points.length; i++) {
    const end = points[i]
    if (start.x === end.x && start.y === end.y) continue

    const dx = end.x - start.x
    const dy = end.y - start.y
    const delta = { x: dx, y: dy }
    let enter = 0
    let leave = 1
    for (const axis of ['x', 'y'] as const) {
      if (delta[axis] === 0) {
        if (start[axis] < min[axis] || start[axis] > max[axis]) {
          leave = 0
          break
        }
        continue
      }
      const a = (min[axis] - start[axis]) / delta[axis]
      const b = (max[axis] - start[axis]) / delta[axis]
      enter = Math.max(enter, Math.min(a, b))
      leave = Math.min(leave, Math.max(a, b))
    }

    // 仅接触一个点的线段留在框外，避免生成零长度的框内路线。
    if (enter >= leave) {
      append(false, start, end)
    } else {
      const entry =
        enter === 0
          ? start
          : { x: start.x + dx * enter, y: start.y + dy * enter }
      const exit =
        leave === 1 ? end : { x: start.x + dx * leave, y: start.y + dy * leave }
      if (enter > 0) append(false, start, entry)
      append(true, entry, exit)
      if (leave < 1) append(false, exit, end)
    }
    start = end
  }
  return sections
}

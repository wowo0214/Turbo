const POINT_TOLERANCE = 0.001
const RENDERED_POINT_TOLERANCE = 0.01

export function findStraightBranchJoin(trunk, target, clearance, canJoin) {
  const { point, stubPoint, direction } = target
  const horizontal = direction === 'left' || direction === 'right'
  const along = horizontal ? 'x' : 'y'
  const cross = horizontal ? 'y' : 'x'
  if (Math.abs(stubPoint[cross] - point[cross]) >= POINT_TOLERANCE) return
  const outward = direction === 'left' || direction === 'top' ? -1 : 1
  let best
  let nearest = Infinity
  for (let i = 1; i < trunk.length; i++) {
    const a = trunk[i - 1]
    const b = trunk[i]
    const min = Math.min(a[cross], b[cross])
    const max = Math.max(a[cross], b[cross])
    if (
      Math.abs(a[along] - b[along]) >= POINT_TOLERANCE ||
      max - min < POINT_TOLERANCE ||
      stubPoint[cross] < min - POINT_TOLERANCE ||
      stubPoint[cross] > max + POINT_TOLERANCE
    ) {
      continue
    }
    const distance = (a[along] - stubPoint[along]) * outward
    if (distance < clearance - POINT_TOLERANCE || distance >= nearest) continue
    const join = { x: stubPoint.x, y: stubPoint.y, [along]: a[along] }
    const candidate = canJoin(join)
    if (!candidate) continue
    best = candidate
    nearest = distance
  }
  return best
}

export function findBranchElbow(join, target, clearance) {
  const { point, stubPoint, direction } = target
  const horizontal = direction === 'left' || direction === 'right'
  const along = horizontal ? 'x' : 'y'
  const cross = horizontal ? 'y' : 'x'
  const outward = direction === 'left' || direction === 'top' ? -1 : 1
  if (
    Math.abs(stubPoint[cross] - point[cross]) >= POINT_TOLERANCE ||
    (join[along] - stubPoint[along]) * outward < clearance - POINT_TOLERANCE ||
    Math.abs(join[cross] - stubPoint[cross]) < clearance - POINT_TOLERANCE
  ) {
    return
  }
  return { x: join.x, y: join.y, [cross]: stubPoint[cross] }
}

export function findBranchContinuation(
  trunk,
  join,
  target,
  clearance,
  canJoin,
) {
  let best
  let nearest = clearance + POINT_TOLERANCE
  for (let i = 1; i < trunk.length - 1; i++) {
    const corner = trunk[i]
    const distance = Math.abs(corner.x - join.x) + Math.abs(corner.y - join.y)
    if (distance >= nearest) continue
    const elbow = findBranchElbow(corner, target, clearance)
    if (!elbow) continue
    const axis = elbow.x === corner.x ? 'y' : 'x'
    const across = axis === 'x' ? 'y' : 'x'
    const before = trunk[i - 1]
    const after = trunk[i + 1]
    const continues = (point) =>
      Math.abs(point[across] - corner[across]) < POINT_TOLERANCE &&
      (point[axis] - corner[axis]) * (elbow[axis] - corner[axis]) <
        -POINT_TOLERANCE
    const turns = (point) =>
      Math.abs(point[axis] - corner[axis]) < POINT_TOLERANCE &&
      Math.abs(point[across] - corner[across]) >= POINT_TOLERANCE
    if (
      !(continues(before) && turns(after)) &&
      !(continues(after) && turns(before))
    )
      continue
    const candidate = canJoin(corner)
    if (!candidate) continue
    best = candidate
    nearest = distance
  }
  return best
}

export function clearStraightBranch(join, target, fixed, clearance) {
  const horizontal = Math.abs(join.y - target.y) < POINT_TOLERANCE
  const along = horizontal ? 'x' : 'y'
  const cross = horizontal ? 'y' : 'x'
  const min = Math.min(join[along], target[along])
  const max = Math.max(join[along], target[along])
  for (const { points } of fixed) {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]
      const b = points[i]
      if (
        Math.abs(a[cross] - b[cross]) < POINT_TOLERANCE &&
        Math.abs(a[cross] - join[cross]) <
          clearance - RENDERED_POINT_TOLERANCE &&
        Math.min(max, Math.max(a[along], b[along])) -
          Math.max(min, Math.min(a[along], b[along])) >
          POINT_TOLERANCE
      ) {
        return false
      }
    }
  }
  return true
}

function nearestTrunkSegment(trunk, target, clearance) {
  let join
  let best = Infinity
  for (let i = 1; i < trunk.length; i++) {
    const a = trunk[i - 1]
    const b = trunk[i]
    const horizontal = Math.abs(a.y - b.y) < POINT_TOLERANCE
    const axis = horizontal ? 'x' : 'y'
    const cross = horizontal ? 'y' : 'x'
    if (Math.abs(a[cross] - b[cross]) >= POINT_TOLERANCE) continue
    const min = Math.min(a[axis], b[axis])
    const max = Math.max(a[axis], b[axis])
    if (max - min < POINT_TOLERANCE) continue
    const inset = Math.min(clearance, (max - min) / 2)
    const along = Math.max(min + inset, Math.min(max - inset, target[axis]))
    const across = Math.abs(target[cross] - a[cross])
    const score =
      Math.abs(along - target[axis]) +
      across +
      (across < POINT_TOLERANCE ? clearance : 0)
    if (score >= best) continue
    join = {
      point: { x: a.x, y: a.y, [axis]: along },
      index: i,
      axis,
      cross,
      min,
      max,
    }
    best = score
  }
  return join
}

export function findBranchJoin(trunk, target, clearance) {
  return nearestTrunkSegment(trunk, target, clearance)?.point
}

// 同一段母线同侧的分支按目标位置分配挂点，反向出线可共用接点。
export function planFanoutJoins(trunk, branches, gap) {
  const groups = new Map()
  for (const { edge, approach, target } of branches) {
    const segment = nearestTrunkSegment(trunk, approach, gap / 2)
    if (!segment) continue
    const { point, index, axis, cross } = segment
    const side = Math.sign(target[cross] - point[cross])
    if (!side) continue
    const key = index * 2 + (side > 0 ? 1 : 0)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push({
      edge,
      segment,
      preferred: point[axis],
      targetAlong: target[axis],
      towardTarget: Math.sign(target[axis] - point[axis]),
      // 输入在右侧时，较远的目标走左侧车道；镜像时顺序相反。
      turnOrder:
        -Math.sign(target[axis] - point[axis]) *
        Math.abs(target[cross] - point[cross]),
    })
  }
  const joins = new Map()
  for (const group of groups.values()) {
    if (group.length < 2) continue
    group.sort(
      (a, b) =>
        a.preferred - b.preferred ||
        a.targetAlong - b.targetAlong ||
        a.turnOrder - b.turnOrder ||
        a.edge.id.localeCompare(b.edge.id),
    )
    if (
      group.every(
        (item, i) =>
          !i ||
          item.preferred - group[i - 1].preferred >=
            gap - RENDERED_POINT_TOLERANCE,
      )
    )
      continue
    const { min, max, axis } = group[0].segment
    // 短线段按可用长度均分，保留两个端点的余量。
    const spacing = Math.min(gap, (max - min) / group.length)
    // 同向输入向外展开，给输入端的最后一折留出空间。两端都有输入时居中分配。
    const towardRight = group.every((item) => item.towardTarget > 0)
    const towardLeft = group.every((item) => item.towardTarget < 0)
    const positions = []
    let right = -Infinity
    for (const { preferred } of group) {
      right = Math.max(preferred, right + spacing)
      positions.push(right)
    }
    let left = Infinity
    for (let i = group.length - 1; i >= 0; i--) {
      left = Math.min(group[i].preferred, left - spacing)
      const preferred = towardRight
        ? left
        : towardLeft
          ? positions[i]
          : (positions[i] + left) / 2
      const lower = min + (i + 0.5) * spacing
      const upper = max - (group.length - i - 0.5) * spacing
      joins.set(group[i].edge, {
        ...group[i].segment.point,
        [axis]: Math.min(upper, Math.max(lower, preferred)),
      })
    }
  }
  return joins
}

function projectOntoSegment(point, start, end) {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared <= POINT_TOLERANCE ** 2) return null

  const ratio =
    ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared
  const offset = Math.max(0, Math.min(1, ratio))
  const projected = { x: start.x + dx * offset, y: start.y + dy * offset }
  return Math.hypot(point.x - projected.x, point.y - projected.y) <=
    POINT_TOLERANCE
    ? projected
    : null
}

function walkSharedPrefix(parent, branch, point, parentIndex, step) {
  let branchIndex = 1
  let sharedSegment = false

  while (parent[parentIndex] && branch[branchIndex]) {
    const parentEnd = parent[parentIndex]
    const branchEnd = branch[branchIndex]
    const parentX = parentEnd.x - point.x
    const parentY = parentEnd.y - point.y
    const parentLength = Math.hypot(parentX, parentY)
    if (parentLength <= POINT_TOLERANCE) {
      parentIndex += step
      continue
    }

    const branchX = branchEnd.x - point.x
    const branchY = branchEnd.y - point.y
    if (Math.hypot(branchX, branchY) <= POINT_TOLERANCE) {
      branchIndex++
      continue
    }

    const alongParent = (parentX * branchX + parentY * branchY) / parentLength
    if (Math.abs(alongParent) <= POINT_TOLERANCE) {
      return sharedSegment
        ? { point, departure: { x: branchX, y: branchY } }
        : null
    }

    const acrossParent = (parentX * branchY - parentY * branchX) / parentLength
    if (alongParent < 0 || Math.abs(acrossParent) > POINT_TOLERANCE) {
      return null
    }

    sharedSegment = true
    // Advance whichever polyline reaches its next vertex first.
    if (parentLength <= alongParent + POINT_TOLERANCE) {
      point = parentEnd
      parentIndex += step
    } else {
      const ratio = alongParent / parentLength
      point = { x: point.x + parentX * ratio, y: point.y + parentY * ratio }
    }
    if (alongParent <= parentLength + POINT_TOLERANCE) branchIndex++
  }

  return null
}

export function findBranchSplit(parentPoints, branchPoints) {
  if (branchPoints.length < 2) return null

  const anchor = branchPoints[0]
  for (let index = 1; index < parentPoints.length; index++) {
    const point = projectOntoSegment(
      anchor,
      parentPoints[index - 1],
      parentPoints[index],
    )
    if (!point) continue

    const split =
      walkSharedPrefix(parentPoints, branchPoints, point, index, 1) ??
      walkSharedPrefix(parentPoints, branchPoints, point, index - 1, -1)
    if (split) return split
  }

  return null
}

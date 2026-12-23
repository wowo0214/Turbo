import type { Graph, Node, PointLike } from '@antv/x6'

export async function animateAutoArrange(
  graph: Graph,
  offsets: ReadonlyMap<Node, PointLike>,
) {
  const { container } = graph
  const window = container.ownerDocument.defaultView
  const reducedMotion = window?.matchMedia?.('(prefers-reduced-motion: reduce)')
  if (
    graph.disposed ||
    !offsets.size ||
    typeof container.animate !== 'function' ||
    !window?.CSS?.supports('translate', '0px') ||
    reducedMotion?.matches
  )
    return true

  const moved = [...offsets].filter(([, { x, y }]) => x !== 0 || y !== 0)
  moved.sort(([a], [b]) => a.getPosition().x - b.getPosition().x)

  const animations: Animation[] = []
  const stopAnimations = () =>
    animations.forEach((animation) => animation.cancel())
  let interrupted = false
  const cancel = () => {
    interrupted = true
    stopAnimations()
  }
  const moveDuration = 320
  let revealDelay = 0

  try {
    // 只偏移节点视图，保留 X6 已写入的布局和 SVG transform。
    for (const [index, [node, { x, y }]] of moved.entries()) {
      const view = graph.findViewByCell(node)?.container
      if (!view?.isConnected) continue
      const delay = Math.min(index * 8, 64)
      animations.push(
        view.animate(
          [{ translate: `${x}px ${y}px` }, { translate: '0px 0px' }],
          {
            delay,
            duration: moveDuration,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'backwards',
          },
        ),
      )
      revealDelay = delay + moveDuration
    }
    if (!animations.length) return true

    const reveal = (view: Element | null | undefined) => {
      if (!view?.isConnected) return
      animations.push(
        view.animate([{ opacity: 0, offset: 0 }], {
          delay: revealDelay,
          duration: 140,
          easing: 'ease-out',
          fill: 'backwards',
        }),
      )
    }
    for (const edge of graph.getEdges())
      reveal(graph.findViewByCell(edge)?.container)
    reveal(graph.view.decorator)
    container
      .querySelectorAll('.x6-widget-selection, .x6-widget-transform')
      .forEach(reveal)

    container.addEventListener('pointerdown', cancel, true)
    reducedMotion?.addEventListener('change', cancel)
    graph.on('history:undo', cancel)
    graph.on('history:redo', cancel)
    graph.on('model:reseted', cancel)
    graph.on('cell:change:position', cancel)
    await Promise.allSettled(animations.map(({ finished }) => finished))
  } catch {
    // 动画不可用时直接显示排好的图。
  } finally {
    stopAnimations()
    container.removeEventListener('pointerdown', cancel, true)
    reducedMotion?.removeEventListener('change', cancel)
    graph.off('history:undo', cancel)
    graph.off('history:redo', cancel)
    graph.off('model:reseted', cancel)
    graph.off('cell:change:position', cancel)
  }
  return !interrupted
}

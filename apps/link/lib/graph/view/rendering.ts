import type { Graph } from '@antv/x6'

function flushGraphRendering(graph: Graph) {
  // 同步处理 X6 已排队的视图更新。
  const renderer = graph.renderer as unknown as {
    schedule: { queue: { flushJobsSync: () => void } }
  }
  renderer.schedule.queue.flushJobsSync()
}

export { flushGraphRendering }

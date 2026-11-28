import { create } from 'zustand'
import type { Graph as GraphType } from '@antv/x6'

interface GraphStore {
  graph: GraphType
  // 缩放比
  zoom: number
  setZoom: (zoom: number) => void
}

const useGraphStore = create<GraphStore>((set) => ({
  // TS检查越狱
  graph: null as unknown as GraphType,
  zoom: 100,
  setZoom: (zoom) => set({ zoom }),
}))

export { useGraphStore }

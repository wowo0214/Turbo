import { create } from 'zustand'
import { persist, subscribeWithSelector } from 'zustand/middleware'
import { MODULE_LABEL_GAP, STENCIL_LABEL_FONT_SIZE } from '@/assets/constant'
import type { ArrangeMethod } from '@/lib/graph/layout/auto-arrange'
import type { CanvasFontDefaults, LinkTheme } from '@/lib/schemas/link-theme'

// type ----------------------------------------------------
type AutoLayoutAlgorithm = Exclude<ArrangeMethod, 'grid'>
type SidebarPosition = 'left' | 'right'

interface ConfigValues extends LinkTheme {
  // 外观
  sidebarPosition: SidebarPosition
  historyNoticeEnabled: boolean
  edgeVertexVisible: boolean
  autoLayoutAlgorithm: AutoLayoutAlgorithm
  localDraftAutosaveEnabled: boolean
  // 开发者模式
  localSolverDebugEnabled: boolean
  localSolverPort: string
  printDtoEnabled: boolean
  // Stencil
  sidebarDefaultCollapsed: boolean
  stencilDefaultExpand: boolean
  stencilPreviewEnabled: boolean
  selectionMovingRouterFallbackEnabled: boolean
  // 过滤/隐藏的分组列表（空 = 全部显示）
  hiddenStencilGroups: string[]
}

interface ConfigStore extends ConfigValues {
  setLocalDraftAutosaveEnabled: (enabled: boolean) => void
  setTheme: (theme: LinkTheme) => void
  setCanvasFonts: (fonts: CanvasFontDefaults) => void
  setSidebarPosition: (position: SidebarPosition) => void
  setModuleLabelGap: (gap: number) => void
  setModuleLabelSize: (size: number) => void
  setHistoryNoticeEnabled: (enabled: boolean) => void
  setEdgeVertexVisible: (visible: boolean) => void
  setAutoLayoutAlgorithm: (algorithm: AutoLayoutAlgorithm) => void
  setLocalSolverDebugEnabled: (enabled: boolean) => void
  setLocalSolverPort: (port: string) => void
  setPrintDtoEnabled: (enabled: boolean) => void
  setSidebarDefaultCollapsed: (collapsed: boolean) => void
  setStencilDefaultExpand: (enabled: boolean) => void
  setStencilPreviewEnabled: (enabled: boolean) => void
  setSelectionMovingRouterFallbackEnabled: (enabled: boolean) => void
  setHiddenStencilGroups: (groups: string[]) => void
}

// 默认值 ----------------------------------------------------
const DEFAULT_VALUES: ConfigValues = {
  localDraftAutosaveEnabled: true,
  canvasFonts: {},
  sidebarPosition: 'left',
  moduleLabelGap: MODULE_LABEL_GAP,
  moduleLabelSize: STENCIL_LABEL_FONT_SIZE,
  historyNoticeEnabled: true,
  edgeVertexVisible: true,
  autoLayoutAlgorithm: 'signal',
  localSolverDebugEnabled: false,
  localSolverPort: '',
  printDtoEnabled: false,
  sidebarDefaultCollapsed: false,
  stencilDefaultExpand: false,
  stencilPreviewEnabled: false,
  selectionMovingRouterFallbackEnabled: false,
  hiddenStencilGroups: [],
}

// Store ----------------------------------------------------
const useConfigStore = create<ConfigStore>()(
  subscribeWithSelector(
    persist(
      (set) => ({
        ...DEFAULT_VALUES,

        setLocalDraftAutosaveEnabled: (localDraftAutosaveEnabled) =>
          set({ localDraftAutosaveEnabled }),
        setTheme: (theme) => set(theme),
        setCanvasFonts: (canvasFonts) => set({ canvasFonts }),
        setSidebarPosition: (sidebarPosition) => set({ sidebarPosition }),
        setModuleLabelGap: (moduleLabelGap) => set({ moduleLabelGap }),
        setModuleLabelSize: (moduleLabelSize) => set({ moduleLabelSize }),
        setHistoryNoticeEnabled: (historyNoticeEnabled) =>
          set({ historyNoticeEnabled }),
        setEdgeVertexVisible: (edgeVertexVisible) => set({ edgeVertexVisible }),
        setAutoLayoutAlgorithm: (autoLayoutAlgorithm) =>
          set({ autoLayoutAlgorithm }),
        setLocalSolverDebugEnabled: (localSolverDebugEnabled) =>
          set({ localSolverDebugEnabled }),
        setLocalSolverPort: (localSolverPort) => set({ localSolverPort }),
        setPrintDtoEnabled: (printDtoEnabled) => set({ printDtoEnabled }),
        setSidebarDefaultCollapsed: (sidebarDefaultCollapsed) =>
          set({ sidebarDefaultCollapsed }),
        setStencilDefaultExpand: (stencilDefaultExpand) =>
          set({ stencilDefaultExpand }),
        setStencilPreviewEnabled: (stencilPreviewEnabled) =>
          set({ stencilPreviewEnabled }),
        setSelectionMovingRouterFallbackEnabled: (
          selectionMovingRouterFallbackEnabled,
        ) => set({ selectionMovingRouterFallbackEnabled }),
        setHiddenStencilGroups: (hiddenStencilGroups) =>
          set({ hiddenStencilGroups }),
      }),
      { name: 'antv-link-config' },
    ),
  ),
)

export { useConfigStore }
export type { AutoLayoutAlgorithm, ConfigValues, ConfigStore, SidebarPosition }

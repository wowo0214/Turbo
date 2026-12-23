import { Button } from 'antd'
import { useEffect, useState } from 'react'
import { useCanvasActions } from '@/hooks/useCanvasActions'
import LadderBlockEditorHost from '@/lib/ladder/LadderBlockEditorHost'
import { useSubGraphStore } from '@/store/subGraphStore'
import { BottomPanel } from '../panels/BottomPanel'
import { CanvasLeftToolbar } from './CanvasLeftToolbar'
import { CanvasStatusBar } from './CanvasStatusBar'
import { CanvasToolbars } from './CanvasToolbars'
import { ContextMenu } from './ContextMenu'
import { HistoryParamNotice } from './HistoryParamNotice'
import { PanelSplitter } from './PanelSplitter'
import { PaperToolbar } from './PaperToolbar'
import { SubsystemNavBar } from './SubsystemNavBar'
import { SubsystemTabBar } from './SubsystemTabBar'
import type { RefObject } from 'react'
import './CanvasActions.css'

const modeHints = {
  connect: '点要连接的目标模块',
  annotation: '点画布，放置注解',
  image: '点画布，放置图片',
  'format-painter': '左键刷格式，右键退出',
} as const

function DiagramCanvas({
  paperContainerRef,
  modelId,
  canPersist,
  onModelSaved,
  onReturn,
}: {
  paperContainerRef: RefObject<HTMLDivElement | null>
  modelId: number | string
  canPersist: boolean
  onModelSaved: () => void
  onReturn: () => void
}) {
  const [toolbarsVisible, setToolbarsVisible] = useState(true)
  const [navPanelVisible, setNavPanelVisible] = useState(true)
  const [minimapVisible, setMinimapVisible] = useState(false)
  const [solverConfigOpen, setSolverConfigOpen] = useState(false)
  const hideAutomaticModuleNames = useSubGraphStore(
    (state) => state.hideAutomaticModuleNames,
  )

  useEffect(
    () =>
      useSubGraphStore.subscribe((state, prevState) => {
        if (state.currentGraphId !== prevState.currentGraphId) {
          setSolverConfigOpen(false)
        }
      }),
    [],
  )
  const actions = useCanvasActions()
  const paperContainer = (
    <div
      className="paper-container"
      data-canvas-mode={actions.mode?.type}
      data-hide-automatic-module-names={hideAutomaticModuleNames}
    >
      <div ref={paperContainerRef} className="paper" />
      {/* 悬浮工具栏 */}
      <CanvasToolbars
        visible={toolbarsVisible}
        minimapVisible={minimapVisible}
      />
    </div>
  )

  return (
    <div className="diagram-canvas-area">
      <div className="paper-toolbar">
        {/* PaperToolbar */}
        <PaperToolbar
          key={modelId}
          modelId={modelId}
          canPersist={canPersist}
          onModelSaved={onModelSaved}
          onReturn={onReturn}
        />
      </div>
      {/* 选项卡导航栏：占满画布区域宽度 */}
      <SubsystemTabBar />
      <PanelSplitter
        variant="bottom"
        first={
          <div className="diagram-body">
            {/* 左侧工具栏 */}
            <CanvasLeftToolbar
              navPanelVisible={navPanelVisible}
              onToggleNavPanel={() => setNavPanelVisible((value) => !value)}
              toolbarsVisible={toolbarsVisible}
              onToggleToolbars={() => setToolbarsVisible((value) => !value)}
              minimapVisible={minimapVisible}
              onToggleMinimap={() => setMinimapVisible((value) => !value)}
              placement={actions.placement}
              onPlace={(type) => actions.activate({ type })}
            />
            <div className="diagram-canvas-right">
              <div className="diagram-canvas-frame">
                {/* 子系统导航栏 */}
                {navPanelVisible && <SubsystemNavBar />}
                <div className="relative flex min-h-0 flex-1">
                  <ContextMenu
                    toolbarsVisible={toolbarsVisible}
                    onToggleToolbars={() =>
                      setToolbarsVisible((value) => !value)
                    }
                    onOpenSolverConfig={() => setSolverConfigOpen(true)}
                    onConnectFrom={(source) =>
                      actions.activate({ type: 'connect', source })
                    }
                    onStartFormatPainter={actions.startFormatPainter}
                  >
                    {paperContainer}
                  </ContextMenu>
                  {actions.mode && (
                    <div className="canvas-mode-hint">
                      <span role="status">{modeHints[actions.mode.type]}</span>
                      <Button type="text" size="small" onClick={actions.cancel}>
                        取消
                      </Button>
                    </div>
                  )}
                </div>
                <CanvasStatusBar
                  solverConfigOpen={solverConfigOpen}
                  onSolverConfigOpenChange={setSolverConfigOpen}
                />
              </div>
            </div>
            <HistoryParamNotice />
          </div>
        }
        second={<BottomPanel />}
      />
      <LadderBlockEditorHost />
    </div>
  )
}

export { DiagramCanvas }

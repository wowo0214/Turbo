import { LoginOutlined } from '@ant-design/icons'
import { Tooltip } from 'antd'
import {
  ChartGanttIcon,
  CircleHelpIcon,
  ImageIcon,
  ListTreeIcon,
  MessageSquareMore,
  WrenchIcon,
  WrenchOffIcon,
} from 'lucide-react'
import { useBottomPanelStore } from '@/store/bottomPanelStore'
import type { PlacementMode } from '@/hooks/useCanvasActions'
import './CanvasLeftToolbar.css'

type CanvasLeftToolbarProps = {
  navPanelVisible: boolean
  onToggleNavPanel: () => void
  toolbarsVisible: boolean
  onToggleToolbars: () => void
  minimapVisible: boolean
  onToggleMinimap: () => void
  placement: PlacementMode | null
  onPlace: (placement: PlacementMode) => void
}

function CanvasLeftToolbar({
  navPanelVisible,
  onToggleNavPanel,
  toolbarsVisible,
  onToggleToolbars,
  minimapVisible,
  onToggleMinimap,
  placement,
  onPlace,
}: CanvasLeftToolbarProps) {
  const hierarchyPanelOpen = useBottomPanelStore(
    (state) => state.visible && state.activeTab === 'hierarchy',
  )
  const signalAnalysisPanelOpen = useBottomPanelStore(
    (state) => state.visible && state.activeTab === 'signal-analysis',
  )

  return (
    <div className="canvas-left-toolbar">
      <Tooltip
        title={navPanelVisible ? '收起导航条' : '展开导航条'}
        mouseEnterDelay={0.2}
        placement="right"
      >
        <button
          className="canvas-left-toolbar__btn"
          style={{
            transform: `rotate(${navPanelVisible ? 90 : -90}deg)`,
            transition: 'transform 0.25s ease',
          }}
          onClick={onToggleNavPanel}
        >
          <LoginOutlined />
        </button>
      </Tooltip>
      <div className="canvas-left-toolbar__divider" />
      <Tooltip
        title={toolbarsVisible ? '隐藏工具栏' : '显示工具栏'}
        mouseEnterDelay={0.2}
        placement="right"
      >
        <button className="canvas-left-toolbar__btn" onClick={onToggleToolbars}>
          {toolbarsVisible ? <WrenchIcon /> : <WrenchOffIcon />}
        </button>
      </Tooltip>

      <Tooltip title="添加图片" mouseEnterDelay={0.2} placement="right">
        <button
          type="button"
          data-active={placement === 'image'}
          className="canvas-left-toolbar__btn"
          aria-label="添加图片"
          aria-pressed={placement === 'image'}
          onClick={() => onPlace('image')}
        >
          <ImageIcon />
        </button>
      </Tooltip>

      <Tooltip title="注解" mouseEnterDelay={0.2} placement="right">
        <button
          type="button"
          data-active={placement === 'annotation'}
          className="canvas-left-toolbar__btn"
          aria-label="注解"
          aria-pressed={placement === 'annotation'}
          onClick={() => onPlace('annotation')}
        >
          <MessageSquareMore aria-hidden />
        </button>
      </Tooltip>

      <Tooltip title="帮助指南" mouseEnterDelay={0.2} placement="right">
        <button
          type="button"
          className="canvas-left-toolbar__btn"
          aria-label="帮助指南"
          onClick={() =>
            window.open(
              'https://m2plab.aim.sustech.edu.cn/help/',
              '_blank',
              'noopener,noreferrer',
            )
          }
        >
          <CircleHelpIcon />
        </button>
      </Tooltip>

      <Tooltip
        title={minimapVisible ? '隐藏小地图' : '小地图'}
        mouseEnterDelay={0.2}
        placement="right"
      >
        <button
          type="button"
          data-active={minimapVisible}
          className="canvas-left-toolbar__btn canvas-left-toolbar__btn--bottom"
          aria-label={minimapVisible ? '隐藏小地图' : '小地图'}
          onClick={onToggleMinimap}
        >
          <svg
            viewBox="0 0 512.032 512.032"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d="M496.016 224c-8.832 0-16 7.168-16 16v181.184l-128 51.2V304c0-8.832-7.168-16-16-16s-16 7.168-16 16v168.352l-128-51.2V167.648l74.144 29.664c8.096 3.264 17.504-.704 20.8-8.928 3.296-8.192-.704-17.504-8.928-20.8l-95.776-38.336h-.032l-.256-.096a15.87 15.87 0 0 0-11.872 0l-.288.096h-.032L10.064 193.152A16.005 16.005 0 0 0 .016 208v288c0 5.312 2.656 10.272 7.04 13.248a15.892 15.892 0 0 0 8.96 2.752c2.016 0 4.032-.384 5.952-1.152l154.048-61.6 153.76 61.504h.032l.288.128a15.87 15.87 0 0 0 11.872 0l.288-.128h.032L502 446.88c6.016-2.464 10.016-8.32 10.016-14.88V240c0-8.832-7.168-16-16-16zm-336 197.152-128 51.2V218.816l128-51.2v253.536zM400.016 64c-26.464 0-48 21.536-48 48s21.536 48 48 48 48-21.536 48-48-21.536-48-48-48zm0 64c-8.832 0-16-7.168-16-16s7.168-16 16-16 16 7.168 16 16-7.168 16-16 16z" />
            <path d="M400.016 0c-61.76 0-112 50.24-112 112 0 57.472 89.856 159.264 100.096 170.688 3.04 3.36 7.36 5.312 11.904 5.312s8.864-1.952 11.904-5.312C422.16 271.264 512.016 169.472 512.016 112c0-61.76-50.24-112-112-112zm0 247.584c-34.944-41.44-80-105.056-80-135.584 0-44.096 35.904-80 80-80s80 35.904 80 80c0 30.496-45.056 94.144-80 135.584z" />
          </svg>
        </button>
      </Tooltip>

      <Tooltip title="系统层级预览" mouseEnterDelay={0.2} placement="right">
        <button
          type="button"
          data-active={hierarchyPanelOpen}
          className="canvas-left-toolbar__btn"
          aria-label="系统层级预览"
          onClick={() =>
            useBottomPanelStore.getState().togglePanel('hierarchy')
          }
        >
          <ListTreeIcon />
        </button>
      </Tooltip>

      <Tooltip title="信号分析" mouseEnterDelay={0.2} placement="right">
        <button
          type="button"
          data-active={signalAnalysisPanelOpen}
          className="canvas-left-toolbar__btn"
          aria-label="信号分析"
          onClick={() =>
            useBottomPanelStore.getState().togglePanel('signal-analysis')
          }
        >
          <ChartGanttIcon />
        </button>
      </Tooltip>
    </div>
  )
}

export { CanvasLeftToolbar }

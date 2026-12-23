import { Button, Divider, Dropdown, Tooltip } from 'antd'
import LiquidGlass from 'liquid-glass-react'
import { Redo2, Undo2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { prepareCanvasExport } from '@/lib/graph/view/canvas-export'
import { createMinimapService } from '@/lib/services/minimapService'
import { createInteractiveService } from '@/lib/services/interactiveService'
import { getModelExportName } from '@/lib/utils'
import { useGraphStore } from '@/store/graphStore'
import { useSubGraphStore } from '@/store/subGraphStore'
import {
  CanvasToolbarEnterFullscreenSvg,
  CanvasToolbarExitFullscreenSvg,
  CanvasToolbarExportSvg,
  CanvasToolbarFitSvg,
  CanvasToolbarZoomInSvg,
  CanvasToolbarZoomOutSvg,
} from './CanvasToolbarIcons'
import './CanvasToolbars.css'

type CanvasToolbarsProps = {
  visible: boolean
  minimapVisible: boolean
}

const toolbarDividerStyle = {
  height: 16,
  margin: '0 4px',
  borderInlineStart: '1px solid rgb(172, 172, 172)',
}

function CanvasToolbars({ visible, minimapVisible }: CanvasToolbarsProps) {
  const graph = useGraphStore((s) => s.graph)
  const zoom = useGraphStore((s) => s.zoom)
  const modelName = useSubGraphStore((s) => s.modelName)
  const exportName = getModelExportName(modelName)
  const [historyState, setHistoryState] = useState({
    canUndo: false,
    canRedo: false,
  })
  const handleZoomIn = () => graph?.zoom(0.1)
  const handleZoomOut = () => graph?.zoom(-0.1)
  const handleFit = () => {
    if (!graph) return
    createInteractiveService().zoomToFitWithVirtual(graph, { padding: 16 })
  }
  const [exportDropdownOpen, setExportDropdownOpen] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const minimapContainerRef = useRef<HTMLDivElement>(null)
  const minimapServiceRef = useRef<ReturnType<
    typeof createMinimapService
  > | null>(null)

  useEffect(() => {
    if (!graph || !minimapContainerRef.current) return
    const service = createMinimapService()
    service.create(graph, minimapContainerRef.current)
    minimapServiceRef.current = service
    return () => {
      service.dispose()
      minimapServiceRef.current = null
    }
  }, [graph])

  useEffect(() => {
    if (!graph) return

    const syncHistoryState = () =>
      setHistoryState({
        canUndo: graph.canUndo(),
        canRedo: graph.canRedo(),
      })

    syncHistoryState()
    graph.on('history:change', syncHistoryState)

    return () => {
      graph.off('history:change', syncHistoryState)
    }
  }, [graph])

  useEffect(() => {
    const onFullscreenChange = () =>
      setIsFullscreen(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', onFullscreenChange)
    return () =>
      document.removeEventListener('fullscreenchange', onFullscreenChange)
  }, [])

  const handleFullscreen = async () => {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen()
    } else {
      await document.exitFullscreen()
    }
  }

  const handleImageExport = async (
    method: 'exportPNG' | 'exportJPEG' | 'exportSVG',
  ) => {
    if (!graph) return
    const options = await prepareCanvasExport(graph)
    if (options)
      graph[method](exportName, { ...options, preserveDimensions: true })
  }

  const handlePrint = async () => {
    if (!graph) return
    const win = window.open('', '_blank')
    if (!win) return

    const options = await prepareCanvasExport(graph)
    if (!options) {
      win.close()
      return
    }
    graph.toSVG((svgXml) => {
      const parser = new DOMParser()
      const svgDoc = parser.parseFromString(svgXml, 'image/svg+xml')
      const svg = svgDoc.documentElement

      svg.setAttribute('width', '100%')
      svg.setAttribute('height', 'auto')

      const printSvg = new XMLSerializer().serializeToString(svgDoc)

      win.document.write(
        `<html><head><title>打印</title><style>
            *{box-sizing:border-box;}
            body{margin:0;}
            svg{display:block;width:100%;height:auto;}
            @media print{
              @page{margin:10mm;size:auto;}
              svg{width:100%;height:auto;}
            }
          </style></head><body>${printSvg}<script>window.onload=function(){window.print();window.close()}</script></body></html>`,
      )
      win.document.close()
    }, options)
  }

  const exportMenuItems = [
    {
      key: 'png',
      label: '导出为 PNG',
      onClick: () => handleImageExport('exportPNG'),
    },
    {
      key: 'jpeg',
      label: '导出为 JPEG',
      onClick: () => handleImageExport('exportJPEG'),
    },
    {
      key: 'svg',
      label: '导出为 SVG',
      onClick: () => handleImageExport('exportSVG'),
    },
    {
      key: 'print',
      label: '打印',
      onClick: handlePrint,
    },
  ]

  const fullscreenLabel = isFullscreen ? '退出全屏' : '全屏'

  return (
    <>
      <div className="canvas-toolbar-overlay" inert={!visible}>
        <LiquidGlass
          className="canvas-toolbar-glass"
          displacementScale={30}
          blurAmount={0.01}
          aberrationIntensity={1}
          elasticity={0}
          cornerRadius={100}
          padding="8px 16px"
          mode="prominent"
          style={{
            position: 'absolute',
            top: 'calc(100% - 40px)',
            left: '50%',
            zIndex: 10,
            opacity: visible ? 1 : 0,
            pointerEvents: visible ? 'auto' : 'none',
            transition: 'opacity 0.24s ease',
          }}
        >
          <div className="canvas-float-toolbar">
            <Tooltip title="撤销" mouseEnterDelay={0.2} placement="top">
              <Button
                type="text"
                className="toolbar-btn"
                disabled={
                  !historyState.canUndo || graph?.getUndoStackSize() === 0
                }
                onClick={() => graph?.undo()}
              >
                <Undo2 />
              </Button>
            </Tooltip>
            <Tooltip title="重做" mouseEnterDelay={0.2} placement="top">
              <Button
                type="text"
                className="toolbar-btn"
                disabled={
                  !historyState.canRedo || graph?.getRedoStackSize() === 0
                }
                onClick={() => graph?.redo()}
              >
                <Redo2 />
              </Button>
            </Tooltip>
            <Divider orientation="vertical" style={toolbarDividerStyle} />
            <Tooltip title="缩小" mouseEnterDelay={0.2} placement="top">
              <Button
                type="text"
                className="toolbar-btn"
                aria-label="缩小"
                onClick={handleZoomOut}
              >
                <CanvasToolbarZoomOutSvg />
              </Button>
            </Tooltip>
            <span className="toolbar-zoom-label">{zoom}%</span>
            <Tooltip title="放大" mouseEnterDelay={0.2} placement="top">
              <Button
                type="text"
                className="toolbar-btn"
                aria-label="放大"
                onClick={handleZoomIn}
              >
                <CanvasToolbarZoomInSvg />
              </Button>
            </Tooltip>
            <Divider orientation="vertical" style={toolbarDividerStyle} />
            <Tooltip
              title={fullscreenLabel}
              mouseEnterDelay={0.2}
              placement="top"
            >
              <Button
                type="text"
                className="toolbar-btn"
                aria-label={fullscreenLabel}
                onClick={handleFullscreen}
              >
                {isFullscreen ? (
                  <CanvasToolbarExitFullscreenSvg />
                ) : (
                  <CanvasToolbarEnterFullscreenSvg />
                )}
              </Button>
            </Tooltip>
            <Tooltip title="适应画布" mouseEnterDelay={0.2} placement="top">
              <Button
                type="text"
                className="toolbar-btn"
                aria-label="适应画布"
                onClick={handleFit}
              >
                <CanvasToolbarFitSvg />
              </Button>
            </Tooltip>
            <Dropdown
              menu={{ items: exportMenuItems }}
              placement="top"
              trigger={['click']}
              onOpenChange={setExportDropdownOpen}
            >
              <Tooltip
                title="导出"
                mouseEnterDelay={0.2}
                placement="top"
                open={exportDropdownOpen ? false : undefined}
              >
                <Button type="text" className="toolbar-btn" aria-label="导出">
                  <CanvasToolbarExportSvg />
                </Button>
              </Tooltip>
            </Dropdown>
          </div>
        </LiquidGlass>
      </div>

      <div
        ref={minimapContainerRef}
        className={`canvas-minimap${minimapVisible ? ' is-visible' : ''}`}
      />
    </>
  )
}

export { CanvasToolbars }

import { OllamaFilled, SettingOutlined } from '@ant-design/icons'
import { Button, ConfigProvider, Splitter, Tooltip } from 'antd'
import { useId, useRef, useState } from 'react'
import { useBottomPanelStore } from '@/store/bottomPanelStore'
import { useConfigStore } from '@/store/configStore'
import { SettingModal } from '../stencil/SettingModal'
import { LibraryIcon } from './icons'
import type {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from 'react'

type PanelSplitterProps =
  | {
      variant: 'workspace'
      stencil: ReactNode
      canvas: ReactNode
    }
  | {
      variant: 'bottom'
      first: ReactNode
      second: ReactNode
    }

const STENCIL_DEFAULT_SIZE = 260
const WORKSPACE_TAB_WIDTH = 44
const BOTTOM_PANEL_DEFAULT_SIZE = '42%'

function WorkspaceSplitter({
  stencil,
  canvas,
}: {
  stencil: ReactNode
  canvas: ReactNode
}) {
  const stencilId = useId()
  const wrapperRef = useRef<HTMLDivElement>(null)
  const moduleLabelGap = useConfigStore((state) => state.moduleLabelGap)
  const sidebarPosition = useConfigStore((state) => state.sidebarPosition)
  const isRight = sidebarPosition === 'right'
  const tooltipPlacement = isRight ? 'left' : 'right'
  const [sidebarSize, setSidebarSize] = useState(
    WORKSPACE_TAB_WIDTH + STENCIL_DEFAULT_SIZE,
  )
  const [stencilOpen, setStencilOpen] = useState(
    () => !useConfigStore.getState().sidebarDefaultCollapsed,
  )
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [resizing, setResizing] = useState(false)

  const minSidebarWidth = WORKSPACE_TAB_WIDTH + 180

  function handleResizeStart(event: ReactPointerEvent<HTMLDivElement>) {
    if (!stencilOpen || event.button !== 0) return
    event.preventDefault()
    const handle = event.currentTarget
    const pointerId = event.pointerId
    const startX = event.clientX
    const startWidth = sidebarSize
    const maxWidth = Math.max(
      minSidebarWidth,
      Math.floor((wrapperRef.current?.clientWidth ?? 0) * 0.5),
    )

    handle.setPointerCapture(pointerId)
    setResizing(true)

    function onPointerMove(moveEvent: PointerEvent) {
      if (moveEvent.pointerId !== pointerId) return
      const delta = isRight
        ? startX - moveEvent.clientX
        : moveEvent.clientX - startX
      setSidebarSize(
        Math.min(maxWidth, Math.max(minSidebarWidth, startWidth + delta)),
      )
    }

    function stopResize(endEvent: PointerEvent) {
      if (endEvent.pointerId !== pointerId) return
      if (handle.hasPointerCapture(pointerId)) {
        handle.releasePointerCapture(pointerId)
      }
      handle.removeEventListener('pointermove', onPointerMove)
      handle.removeEventListener('pointerup', stopResize)
      handle.removeEventListener('pointercancel', stopResize)
      setResizing(false)
    }

    handle.addEventListener('pointermove', onPointerMove)
    handle.addEventListener('pointerup', stopResize)
    handle.addEventListener('pointercancel', stopResize)
  }

  return (
    <>
      <div
        ref={wrapperRef}
        className={
          isRight
            ? 'diagram-wrapper workspace-splitter workspace-splitter--sidebar-right'
            : 'diagram-wrapper workspace-splitter'
        }
        style={
          {
            '--link-module-label-gap-setting': `${moduleLabelGap}px`,
          } as CSSProperties
        }
      >
        <div
          className="workspace-sidebar-panel"
          style={
            {
              width: stencilOpen ? sidebarSize : WORKSPACE_TAB_WIDTH,
              '--workspace-tabs-width': `${WORKSPACE_TAB_WIDTH}px`,
              '--workspace-stencil-width': `${sidebarSize - WORKSPACE_TAB_WIDTH}px`,
            } as CSSProperties
          }
        >
          <ConfigProvider wave={{ disabled: true }}>
            <div className="workspace-sidebar-tabs">
              <Tooltip
                title="库函数"
                trigger="hover"
                mouseEnterDelay={0.2}
                placement={tooltipPlacement}
              >
                <Button
                  type="text"
                  className="workspace-sidebar-tab"
                  aria-label="库函数"
                  aria-controls={stencilId}
                  aria-expanded={stencilOpen}
                  icon={<LibraryIcon size={20} />}
                  onClick={() => setStencilOpen((open) => !open)}
                />
              </Tooltip>
              <Tooltip
                title="Free Assistant"
                trigger="hover"
                mouseEnterDelay={0.2}
                placement={tooltipPlacement}
              >
                <Button
                  type="text"
                  className="workspace-sidebar-action"
                  aria-label="Free Assistant"
                  icon={<OllamaFilled />}
                />
              </Tooltip>
              <div className="workspace-sidebar-footer">
                <Tooltip
                  title="设置"
                  trigger="hover"
                  mouseEnterDelay={0.2}
                  placement={tooltipPlacement}
                >
                  <Button
                    type="text"
                    className="workspace-sidebar-action"
                    aria-label="设置"
                    aria-haspopup="dialog"
                    icon={<SettingOutlined />}
                    onClick={() => setSettingsOpen(true)}
                  />
                </Tooltip>
              </div>
            </div>
          </ConfigProvider>
          <div
            id={stencilId}
            className="workspace-stencil-content"
            inert={!stencilOpen}
          >
            {stencil}
          </div>
        </div>
        <div
          role="separator"
          aria-orientation="vertical"
          aria-hidden={!stencilOpen}
          className={
            stencilOpen
              ? resizing
                ? 'workspace-sidebar-resizer workspace-sidebar-resizer--active'
                : 'workspace-sidebar-resizer'
              : 'workspace-sidebar-resizer workspace-sidebar-resizer--disabled'
          }
          onPointerDown={handleResizeStart}
        />
        <div className="canvas-panel-host">{canvas}</div>
      </div>
      <SettingModal open={settingsOpen} onOpenChange={setSettingsOpen} />
    </>
  )
}

function CanvasBottomSplitter({
  first,
  second,
}: {
  first: ReactNode
  second: ReactNode
}) {
  const bottomVisible = useBottomPanelStore((state) => state.visible)
  const [bottomSize, setBottomSize] = useState<number | string>(
    BOTTOM_PANEL_DEFAULT_SIZE,
  )

  return (
    <Splitter
      className="diagram-vertical-splitter"
      orientation="vertical"
      classNames={{ dragger: 'diagram-splitter-dragger' }}
      onResize={(sizes) => {
        if (bottomVisible) setBottomSize(sizes[1])
      }}
    >
      <Splitter.Panel min="30%">{first}</Splitter.Panel>

      <Splitter.Panel
        className={
          bottomVisible ? 'bottom-panel-host' : 'panel-splitter__panel--hidden'
        }
        size={bottomVisible ? bottomSize : 0}
        min={bottomVisible ? 260 : 0}
        max="70%"
        resizable={bottomVisible}
      >
        {second}
      </Splitter.Panel>
    </Splitter>
  )
}

function PanelSplitter(props: PanelSplitterProps) {
  if (props.variant === 'workspace') {
    return <WorkspaceSplitter stencil={props.stencil} canvas={props.canvas} />
  }

  return <CanvasBottomSplitter first={props.first} second={props.second} />
}

export { PanelSplitter }

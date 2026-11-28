import { Button, Dropdown, Tooltip } from 'antd'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import {
  scheduleFloatingWindowFocus,
  setFloatingWindowTaskbarAnchor,
  useFloatingWindowStore,
} from '@/store/floatingWindowStore'
import { useSubGraphStore } from '@/store/subGraphStore'
import { SolverStatusBar } from '../solver/SolverStatusBar'

interface OrbColor {
  mid: string
  deep: string
}

// 标准色顺序调色板（蓝、琥珀、绿、紫、红、青、橙、靛）
const TASKBAR_ORB_PALETTE: readonly OrbColor[] = [
  { mid: '#3b82f6', deep: '#1d4ed8' },
  { mid: '#f59e0b', deep: '#b45309' },
  { mid: '#10b981', deep: '#047857' },
  { mid: '#8b5cf6', deep: '#6d28d9' },
  { mid: '#f43f5e', deep: '#be123c' },
  { mid: '#06b6d4', deep: '#0e7490' },
  { mid: '#f97316', deep: '#c2410c' },
  { mid: '#6366f1', deep: '#4338ca' },
]

function TaskbarOrbIcon({
  color,
  size = 14,
}: {
  color: OrbColor
  size?: number
}) {
  const gradientId = useId()
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className="shrink-0"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="15%" y1="15%" x2="88%" y2="88%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="55%" stopColor={color.mid} />
          <stop offset="100%" stopColor={color.deep} />
        </linearGradient>
      </defs>
      <circle
        cx="12"
        cy="12"
        r="10"
        fill={`url(#${gradientId})`}
        stroke="rgba(15, 23, 42, 0.12)"
        strokeWidth="1"
      />
    </svg>
  )
}

function getTaskbarLabel(title: string) {
  const separatorIndex = title.indexOf('—')
  if (separatorIndex === -1) return title
  return title.slice(separatorIndex + 1).trim() || title
}

function CanvasStatusBar({
  solverConfigOpen,
  onSolverConfigOpenChange,
}: {
  solverConfigOpen: boolean
  onSolverConfigOpenChange: (open: boolean) => void
}) {
  const currentGraphId = useSubGraphStore((state) => state.currentGraphId)
  const allWindows = useFloatingWindowStore((state) => state.windows)
  const windows = allWindows.filter(
    (window) => window.graphId === currentGraphId,
  )
  const activeId = useFloatingWindowStore(
    (state) => state.activeIds[currentGraphId] ?? null,
  )
  const activateWindow = useFloatingWindowStore((state) => state.activateWindow)
  const minimizeWindow = useFloatingWindowStore((state) => state.minimizeWindow)
  const restoreWindow = useFloatingWindowStore((state) => state.restoreWindow)
  const taskbarRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  const moreButtonRef = useRef<HTMLButtonElement>(null)
  const [maxVisibleCount, setMaxVisibleCount] = useState<number | null>(null)

  const labels = windows.map((window) => getTaskbarLabel(window.title))
  const measureKey = windows
    .map((window, index) => `${window.id}:${labels[index]}`)
    .join('\n')

  useLayoutEffect(() => {
    const container = taskbarRef.current
    const measureRow = measureRef.current
    if (!container || !measureRow) return

    const updateVisibleCount = () => {
      const children = Array.from(measureRow.children) as HTMLElement[]
      if (children.length === 0) {
        setMaxVisibleCount((prev) => (prev === null ? prev : null))
        return
      }
      const availableWidth = container.clientWidth - 8
      if (availableWidth <= 0) return

      const gap = 2
      const itemWidths = children.map((child) => child.offsetWidth)
      const totalWidth =
        itemWidths.reduce((sum, width) => sum + width, 0) +
        Math.max(0, itemWidths.length - 1) * gap
      if (totalWidth <= availableWidth) {
        setMaxVisibleCount((prev) => (prev === null ? prev : null))
        return
      }

      const moreReserve = 40
      let used = 0
      let fitCount = 0
      for (let index = 0; index < itemWidths.length; index++) {
        const nextUsed = used + (index > 0 ? gap : 0) + itemWidths[index]
        if (nextUsed + gap + moreReserve <= availableWidth) {
          used = nextUsed
          fitCount = index + 1
        } else {
          break
        }
      }
      setMaxVisibleCount((prev) => (prev === fitCount ? prev : fitCount))
    }

    const frame = requestAnimationFrame(updateVisibleCount)
    const observer = new ResizeObserver(updateVisibleCount)
    observer.observe(container)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [measureKey])

  const effectiveVisibleCount =
    maxVisibleCount === null
      ? windows.length
      : Math.min(maxVisibleCount, windows.length)
  const visibleWindows = windows.slice(0, effectiveVisibleCount)
  const overflowWindows = windows.slice(effectiveVisibleCount)
  const overflowIdsKey = overflowWindows.map((window) => window.id).join('\n')

  useLayoutEffect(() => {
    const anchor = moreButtonRef.current
    if (!anchor || !overflowIdsKey) return
    for (const id of overflowIdsKey.split('\n')) {
      setFloatingWindowTaskbarAnchor(id, anchor)
    }
  }, [overflowIdsKey])

  function toggleWindow(id: string, minimized: boolean) {
    if (minimized) {
      restoreWindow(id)
      scheduleFloatingWindowFocus(id)
      return
    }
    if (activeId !== id) {
      activateWindow(id)
      scheduleFloatingWindowFocus(id)
      return
    }
    minimizeWindow(id)
  }

  return (
    <div
      className="relative flex h-8 shrink-0 items-center border-t border-[rgb(130_135_144)] bg-[rgb(240_240_240)]"
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div
        ref={taskbarRef}
        className="relative flex h-full min-w-0 flex-1 items-center gap-0.5 overflow-hidden bg-[linear-gradient(to_bottom,rgb(211_227_233),rgb(211_227_253))] px-1"
      >
        <div
          ref={measureRef}
          aria-hidden="true"
          className="pointer-events-none invisible absolute left-0 top-0 flex items-center gap-0.5"
        >
          {windows.map((window, index) => (
            <span
              key={window.id}
              className="inline-flex h-6 max-w-32 shrink-0 items-center gap-1.5 px-2 text-xs font-medium"
            >
              <span className="size-3.5 shrink-0" />
              <span className="truncate">{labels[index]}</span>
            </span>
          ))}
        </div>

        {visibleWindows.map((window, index) => {
          const active = activeId === window.id
          const color = TASKBAR_ORB_PALETTE[index % TASKBAR_ORB_PALETTE.length]
          return (
            <Tooltip
              key={window.id}
              title={window.title}
              trigger="hover"
              placement="top"
            >
              <Button
                ref={(element) =>
                  setFloatingWindowTaskbarAnchor(window.id, element)
                }
                type="text"
                size="small"
                className={cn(
                  'relative h-6 max-w-32 shrink-0 gap-1.5 rounded-sm px-2 transition-colors after:absolute after:bottom-0 after:left-1/2 after:h-0.5 after:-translate-x-1/2 after:rounded-full after:bg-muted-foreground after:content-[""]',
                  active
                    ? 'bg-white/80! font-medium shadow-[0_1px_2px_rgba(15,23,42,0.08)] hover:bg-white/95! after:w-6 after:bg-primary'
                    : 'hover:bg-white/65! after:w-2.5',
                  window.minimized && 'opacity-65 hover:opacity-100',
                )}
                aria-label={
                  window.minimized
                    ? `还原${window.title}`
                    : active
                      ? `最小化${window.title}`
                      : `切换到${window.title}`
                }
                aria-pressed={active}
                onClick={() => toggleWindow(window.id, window.minimized)}
                icon={<TaskbarOrbIcon color={color} />}
              >
                <span className="truncate text-xs">{labels[index]}</span>
              </Button>
            </Tooltip>
          )
        })}
        {overflowWindows.length > 0 && (
          <Dropdown
            trigger={['click']}
            placement="topLeft"
            menu={{
              items: overflowWindows.map((window, offset) => {
                const index = effectiveVisibleCount + offset
                const color =
                  TASKBAR_ORB_PALETTE[index % TASKBAR_ORB_PALETTE.length]
                const active = activeId === window.id
                return {
                  key: window.id,
                  icon: <TaskbarOrbIcon color={color} />,
                  label: (
                    <span className="flex items-center gap-2">
                      <span className="max-w-44 truncate">{labels[index]}</span>
                      {active && (
                        <span className="text-xs text-primary">当前</span>
                      )}
                    </span>
                  ),
                  onClick: () => toggleWindow(window.id, window.minimized),
                }
              }),
            }}
          >
            <Tooltip
              title={`其余 ${overflowWindows.length} 个窗口`}
              trigger="hover"
              placement="top"
            >
              <Button
                ref={moreButtonRef}
                type="text"
                size="small"
                className="h-6 shrink-0 rounded-sm px-1.5 font-mono text-xs transition-colors hover:bg-white/65!"
                aria-label={`其余 ${overflowWindows.length} 个窗口`}
              >
                +{overflowWindows.length}
              </Button>
            </Tooltip>
          </Dropdown>
        )}
      </div>
      <SolverStatusBar
        open={solverConfigOpen}
        onOpenChange={onSolverConfigOpenChange}
      />
    </div>
  )
}

export { CanvasStatusBar }

import { RotateCcwIcon, RotateCwIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useConfigStore } from '@/store/configStore'
import { useHistoryParamNoticeStore } from '@/store/historyParamNoticeStore'
import type { ReactNode } from 'react'

const NOTICE_DURATION = 3000

function NoticeRow({ name, value }: { name: string; value: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] overflow-hidden rounded border border-white/10">
      <span className="min-w-0 truncate bg-neutral-700 px-2 py-1 text-neutral-300">
        {name}
      </span>
      <span className="max-w-48 break-all bg-neutral-950 px-2 py-1 text-white">
        {value}
      </span>
    </div>
  )
}

function HistoryParamNotice() {
  const enabled = useConfigStore((state) => state.historyNoticeEnabled)
  const storedNotice = useHistoryParamNoticeStore((state) => state.notice)
  const clearNotice = useHistoryParamNoticeStore((state) => state.clearNotice)
  const containerRef = useRef<HTMLDivElement>(null)
  const hoveredRef = useRef(false)
  const elapsedRef = useRef(false)

  useEffect(() => {
    if (!storedNotice) {
      hoveredRef.current = false
      return
    }
    if (!enabled) {
      hoveredRef.current = false
      clearNotice(storedNotice.revision)
      return
    }
    elapsedRef.current = false
    const timer = window.setTimeout(() => {
      elapsedRef.current = true
      const hovered = Boolean(containerRef.current?.matches(':hover'))
      hoveredRef.current = hovered
      if (!hovered) clearNotice(storedNotice.revision)
    }, NOTICE_DURATION)
    return () => window.clearTimeout(timer)
  }, [clearNotice, enabled, storedNotice])

  const notice = enabled ? storedNotice : null
  const undo = notice?.action === 'undo'
  const Icon = undo ? RotateCcwIcon : RotateCwIcon

  return (
    <div
      ref={containerRef}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="pointer-events-none absolute right-10 bottom-10 left-10 z-40 flex max-h-[min(45vh,18rem)] flex-wrap items-start gap-2 overflow-y-auto text-xs text-neutral-100"
      onMouseEnter={() => {
        hoveredRef.current = true
      }}
      onMouseLeave={() => {
        hoveredRef.current = false
        if (notice && elapsedRef.current) clearNotice(notice.revision)
      }}
    >
      {notice?.rows.map(({ id, name, value }) => (
        <div
          key={id}
          className="pointer-events-auto w-fit max-w-full rounded bg-neutral-950 leading-5 shadow-md motion-safe:animate-in motion-safe:fade-in"
        >
          <NoticeRow
            name={name}
            value={<span className="font-mono">{value}</span>}
          />
        </div>
      ))}
      {!!notice?.blocks.length && (
        <div className="pointer-events-auto min-w-48 max-w-full overflow-hidden rounded-md border border-black/70 bg-neutral-800 shadow-lg motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1">
          <div className="flex items-center gap-1.5 border-b border-white/10 px-2.5 py-1.5 text-neutral-300">
            <Icon className="size-3.5" />
            <span>{undo ? '撤销参数修改' : '重做参数修改'}</span>
          </div>
          <div className="space-y-2 p-2">
            {notice.blocks.map((block) => (
              <div key={block.label}>
                <div className="mb-1 text-[11px] text-neutral-400">
                  {block.label}
                </div>
                <div className="space-y-px">
                  {block.params.map(({ name, value }) => (
                    <NoticeRow key={name} name={name} value={value} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export { HistoryParamNotice }

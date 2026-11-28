import { ConfigProvider, Select } from 'antd'
import { Search } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { isComposingKey } from '@/lib/interaction/input-events'
import { getLibraryWithBlocks } from '@/lib/stencil'
import type { Block } from '@/lib/schemas/stencil'
import type { SelectProps, ThemeConfig } from 'antd'

interface AddBlockCommandProps {
  /** 面板定位的屏幕 X 坐标（clientX） */
  screenX: number
  /** 面板定位的屏幕 Y 坐标（clientY） */
  screenY: number
  autoFocus?: boolean
  onDestroy: () => void
  onSelect: (block: Block) => void
}

interface BlockOption {
  value: string
  label: string
  block: Block
}

type PickerOption =
  | BlockOption
  | { label: string; className: string; options: BlockOption[] }

const PANEL_WIDTH = 336
const PANEL_MAX_HEIGHT = 384
const SEARCH_HEIGHT = 46
const RESULTS_PADDING = 6
const VIEWPORT_MARGIN = 8

const PICKER_THEME: ThemeConfig = {
  components: {
    Select: { optionActiveBg: '#edf3ff' },
  },
}

const PICKER_STYLES = {
  root: {
    width: '100%',
    height: SEARCH_HEIGHT,
    border: '1px solid var(--border)',
    borderRadius: '14px 14px 0 0',
    backgroundColor: 'var(--popover)',
  },
  placeholder: { color: 'var(--muted-foreground)' },
  popup: {
    root: {
      padding: RESULTS_PADDING,
      border: '1px solid var(--border)',
      borderTop: 0,
      borderRadius: '0 0 14px 14px',
      boxShadow: 'none',
      backgroundColor: 'var(--popover)',
    },
    listItem: {
      minHeight: 32,
      padding: '6px 10px',
      borderRadius: 7,
      fontWeight: 500,
      color: 'var(--popover-foreground)',
    },
  },
} satisfies SelectProps<string, PickerOption>['styles']

function AddBlockCommand({
  screenX,
  screenY,
  autoFocus = true,
  onDestroy,
  onSelect,
}: AddBlockCommandProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const libraryWithBlocks = getLibraryWithBlocks()
  const options = Array.from(libraryWithBlocks, ([library, blocks]) => ({
    label: library,
    className:
      'min-h-0! px-2.5! pt-2! pb-1! text-[10px]! leading-4! font-semibold! tracking-wide text-muted-foreground!',
    options: blocks.map((block, index) => ({
      value: `${library}-${index}`,
      label: block.attrs?.label?.text ?? '未命名模块',
      block,
    })),
  }))

  const { innerWidth, innerHeight } = window
  const width = Math.min(PANEL_WIDTH, innerWidth - 2 * VIEWPORT_MARGIN)
  const height = Math.min(PANEL_MAX_HEIGHT, innerHeight - 2 * VIEWPORT_MARGIN)
  const left = Math.max(
    VIEWPORT_MARGIN,
    Math.min(screenX, innerWidth - width - VIEWPORT_MARGIN),
  )
  const top = Math.max(
    VIEWPORT_MARGIN,
    Math.min(screenY, innerHeight - height - VIEWPORT_MARGIN),
  )

  // 外部点击 + ESC 关闭（面板生命周期管理）
  useEffect(() => {
    function handlePointerDown(e: PointerEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onDestroy()
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !isComposingKey(e)) onDestroy()
    }
    // 延迟一帧注册，避免捕获到触发双击事件的残余 mousedown
    const timer = setTimeout(() => {
      document.addEventListener('pointerdown', handlePointerDown)
      document.addEventListener('keydown', handleKeyDown, true)
    }, 0)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [onDestroy])

  function handleSelect(block: Block) {
    onSelect(block)
    onDestroy()
  }

  return (
    <div
      ref={panelRef}
      className="fixed z-50 drop-shadow-[0_10px_24px_#0f172a2b]"
      style={{ left, top, width }}
    >
      <ConfigProvider theme={PICKER_THEME}>
        <Select<string, PickerOption>
          autoFocus={autoFocus}
          aria-label="搜索模块"
          placeholder="搜索模块…"
          prefix={
            <Search
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
          }
          suffix={null}
          size="large"
          variant="borderless"
          showSearch={{
            filterOption: (query, option) =>
              Boolean(
                option &&
                'block' in option &&
                option.label.toLowerCase().includes(query.toLowerCase()),
              ),
          }}
          open
          options={options}
          listHeight={height - SEARCH_HEIGHT - 2 * RESULTS_PADDING - 1}
          virtual={false}
          popupAlign={{ offset: [0, 0] }}
          styles={PICKER_STYLES}
          classNames={{
            popup: {
              list: '[&_.ant-select-dropdown-list-holder]:[scrollbar-width:thin] [&_.ant-select-dropdown-list-holder]:[scrollbar-color:var(--muted-foreground)_transparent]',
            },
          }}
          getPopupContainer={(trigger) => trigger.parentElement ?? trigger}
          notFoundContent={
            <p className="py-5 text-center text-sm text-muted-foreground">
              未找到匹配的模块
            </p>
          }
          onSelect={(_value, option) => {
            if ('block' in option) handleSelect(option.block)
          }}
        />
      </ConfigProvider>
    </div>
  )
}

export { AddBlockCommand }

import { LinkOutlined } from '@ant-design/icons'
import {
  Button,
  Card,
  Checkbox,
  ConfigProvider,
  Dropdown,
  Popover,
  Radio,
  theme,
} from 'antd'
import {
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  ListChecks,
  RotateCcw,
} from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { FONT_SIZE_OPTIONS } from '@/assets/constant'
import { createCommonService } from '@/lib/services/commonService'
import {
  TOUCH_CONTEXT_MENU_EVENT,
  type TouchContextMenuEvent,
} from '@/lib/interaction/canvas-tap'
import {
  createContextMenuService,
  selectContextNode,
  type ContextMenuService,
} from '@/lib/interaction/context-menu'
import { focusCanvas } from '@/lib/interaction/keyboard'
import { cn } from '@/lib/utils'
import { useGraphStore } from '@/store/graphStore'
import { useSubGraphStore } from '@/store/subGraphStore'
import { FontPropertiesDialog } from './FontPropertiesDialog'
import {
  AutoArrangeIcon,
  BackgroundColorIcon,
  CanvasGridIcon,
  CopyIcon,
  CutIcon,
  DecreaseFontIcon,
  FlipHorizontalIcon,
  FlipVerticalIcon,
  FontIcon,
  FormatIcon,
  ImageIcon,
  IncreaseFontIcon,
  LineColorIcon,
  LineStyleIcon,
  ModelFontIcon,
  ModuleNameIcon,
  OpenSubsystemIcon,
  PasteIcon,
  PreviewIcon,
  RotateLeftIcon,
  RotateRightIcon,
} from './icons'
import type { ModuleLabelVisibility } from '@/lib/graph/view/module-label-visibility'
import type { Cell, EventArgs, Node, PointLike } from '@antv/x6'
import type { MenuProps } from 'antd'
import type {
  ComponentProps,
  CSSProperties,
  MouseEvent as ReactMouseEvent,
} from 'react'

const commonService = createCommonService()
const MENU_ACTIONS_FOCUSING_CANVAS = new Set([
  'connect-from',
  'create-subsystem',
  'delete',
  'open',
  'open-tab',
  'select-all',
])

type ContextInfo = (
  | { type: 'blank' }
  | { type: 'toolbar' }
  | { type: 'node'; cell: Node }
  | { type: 'mask'; cell: Node }
  | { type: 'edge'; cell: Cell }
) & { touch?: boolean; pasteAt?: PointLike }

/**
 * 画布右键菜单（Ant Design 实现）。
 *
 * 桥接 X6 右键事件到 paper-container（trigger），
 * 本组件根据右键目标类型分发不同的菜单内容。
 * 当前桥接逻辑已内聚到本组件，确保菜单上下文先于打开事件更新。
 */
function ContextMenu({
  children,
  toolbarsVisible,
  onToggleToolbars,
  onOpenSolverConfig,
  onStartFormatPainter,
  onConnectFrom,
}: {
  children: React.ReactNode
  toolbarsVisible?: boolean
  onToggleToolbars?: () => void
  onOpenSolverConfig: () => void
  onStartFormatPainter: (source: Cell) => void
  onConnectFrom: (source: Node) => void
}) {
  const graph = useGraphStore((s) => s.graph)
  const [context, setContext] = useState<ContextInfo>({ type: 'blank' })
  const [open, setOpen] = useState(false)
  const [fontDialog, setFontDialog] =
    useState<ComponentProps<typeof FontPropertiesDialog>>()
  const [toolbarExpanded, setToolbarExpanded] = useState(true)
  const toolbarId = useId()
  const reducedMotion = useReducedMotion()
  const dispatchingMenuRef = useRef(false)

  // ── X6 事件 → 更新菜单上下文并触发 Ant Design 菜单 ────────────────────
  useEffect(() => {
    if (!graph) return
    const paper = graph.container.closest<HTMLElement>('.paper-container')
    if (!paper) return

    function openMenu(
      event: { clientX: number; clientY: number },
      cell?: Cell,
      touch = false,
      target?: EventTarget | null,
    ) {
      let context: ContextInfo = { type: 'blank', touch }
      if (cell?.isNode()) {
        selectContextNode(graph, cell)
        const isMask =
          target instanceof Element && target.closest('[data-mask="subsystem"]')
        context = { type: isMask ? 'mask' : 'node', cell, touch }
      } else if (cell?.isEdge()) {
        context = { type: 'edge', cell, touch }
      }
      const pasteAt = graph.clientToLocal(event.clientX, event.clientY)
      flushSync(() => setContext({ ...context, pasteAt }))
      dispatchingMenuRef.current = true
      try {
        paper?.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: event.clientX,
            clientY: event.clientY,
          }),
        )
      } finally {
        dispatchingMenuRef.current = false
      }
    }

    function onBlank(args: EventArgs['blank:contextmenu']) {
      args.e.stopPropagation()
      openMenu(args.e)
    }

    function onCell({ cell, e }: EventArgs['cell:contextmenu']) {
      e.stopPropagation()
      openMenu(e, cell, false, e.target)
    }

    function onTouchMenu({ event, cell }: TouchContextMenuEvent) {
      openMenu(event, cell, true, event.target)
    }

    graph.on('blank:contextmenu', onBlank)
    graph.on('cell:contextmenu', onCell)
    graph.on(TOUCH_CONTEXT_MENU_EVENT, onTouchMenu)
    return () => {
      graph.off('blank:contextmenu', onBlank)
      graph.off('cell:contextmenu', onCell)
      graph.off(TOUCH_CONTEXT_MENU_EVENT, onTouchMenu)
    }
  }, [graph])

  // ── 捕获阶段检测工具栏右键，并屏蔽非画布区域的残留右键 ──────────────────
  function onToolbarContextMenu(event: ReactMouseEvent<HTMLDivElement>) {
    if (dispatchingMenuRef.current) return
    const { target, currentTarget } = event
    if (!(target instanceof Element)) return
    const toolbar = target.closest('.canvas-float-toolbar')
    if (toolbar && currentTarget.contains(toolbar)) {
      flushSync(() => setContext({ type: 'toolbar' }))
      return
    }
    const canvasPaper = target.closest('.paper')
    if (canvasPaper && currentTarget.contains(canvasPaper)) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  const service = createContextMenuService(
    graph,
    'cell' in context ? context.cell : undefined,
    context.pasteAt,
  )
  const moduleLabelVisibility = useSyncExternalStore(
    service.subscribeCellChanges,
    service.getModuleLabelVisibility,
    service.getModuleLabelVisibility,
  )
  const items =
    context.type === 'toolbar'
      ? getToolbarMenuItems(toolbarsVisible, onToggleToolbars)
      : getContextMenuItems(context, service, onOpenSolverConfig, onConnectFrom)
  const toolbarToggleLabel = toolbarExpanded
    ? '收起悬浮工具栏'
    : '展开悬浮工具栏'

  function closeAfterToolbarAction(restoreFocus: boolean) {
    setOpen(false)
    if (restoreFocus && graph) focusCanvas(graph)
  }

  function openFontProperties() {
    setOpen(false)

    function closeFontDialog() {
      setFontDialog(undefined)
    }

    if (context.type === 'blank') {
      setFontDialog({
        scope: 'canvas',
        value: service.getCanvasFonts(),
        onConfirm: (fonts) => {
          service.setCanvasFonts(fonts)
          closeFontDialog()
        },
        onCancel: closeFontDialog,
      })
      return
    }

    setFontDialog({
      scope: 'cell',
      value: service.getLabelFont(),
      defaultFont: service.getDefaultLabelFont(),
      onConfirm: (font) => {
        service.setLabelFont(font)
        closeFontDialog()
      },
      onCancel: closeFontDialog,
    })
  }

  return (
    <>
      <Dropdown
        destroyOnHidden
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen)
          if (!nextOpen) setContext({ type: 'blank' })
        }}
        autoFocus
        trigger={['contextMenu']}
        transitionName=""
        menu={{
          items,
          onClick: ({ key }) => {
            if (graph && MENU_ACTIONS_FOCUSING_CANVAS.has(key))
              focusCanvas(graph)
          },
        }}
        popupRender={(menu) => (
          <div
            className="link-context-menu relative min-h-2 min-w-11"
            data-input={context.touch ? 'touch' : undefined}
          >
            {context.type !== 'toolbar' && context.type !== 'mask' && (
              <>
                <div
                  id={toolbarId}
                  className="absolute bottom-full left-0 z-10 mb-2"
                  inert={!toolbarExpanded}
                >
                  <AnimatePresence initial={false}>
                    {toolbarExpanded && (
                      <motion.div
                        key="floating-toolbar"
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 8 }}
                        transition={{ duration: reducedMotion ? 0 : 0.14 }}
                      >
                        <FloatingToolbar
                          key={
                            'cell' in context ? context.cell.id : context.type
                          }
                          context={context.type}
                          service={service}
                          moduleLabelVisibility={moduleLabelVisibility}
                          onOpenFontProperties={openFontProperties}
                          onFormatPainter={
                            'cell' in context
                              ? () => onStartFormatPainter(context.cell)
                              : undefined
                          }
                          onAction={closeAfterToolbarAction}
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
                <div className="pointer-events-none absolute inset-x-0 bottom-full z-20 flex h-2 items-center justify-center">
                  <Button
                    size="small"
                    className="pointer-events-auto"
                    title={toolbarToggleLabel}
                    aria-label={toolbarToggleLabel}
                    aria-controls={toolbarId}
                    aria-expanded={toolbarExpanded}
                    icon={
                      toolbarExpanded ? (
                        <ChevronDown size={14} aria-hidden />
                      ) : (
                        <ChevronUp size={14} aria-hidden />
                      )
                    }
                    style={{ width: 44, height: 18, borderRadius: 4 }}
                    onClick={() => setToolbarExpanded((expanded) => !expanded)}
                  />
                </div>
              </>
            )}
            {items.length > 0 && menu}
          </div>
        )}
      >
        <div
          className="flex min-h-0 min-w-0 flex-1"
          onContextMenuCapture={onToolbarContextMenu}
        >
          {children}
        </div>
      </Dropdown>
      {fontDialog && <FontPropertiesDialog {...fontDialog} />}
    </>
  )
}

// ── 空白区域 ─────────────────────────────────────────────────────────────

const TOOLBAR_ICON_SIZE = 20
const COMPACT_TOOLBAR_CONTROL_WIDTH = 44
const TOOLBAR_DROPDOWN_BUTTON_STYLE = {
  width: COMPACT_TOOLBAR_CONTROL_WIDTH,
  display: 'inline-grid',
  gridTemplateColumns: '22px max-content',
  justifyContent: 'start',
  justifyItems: 'center',
  gap: 4,
  paddingInline: 0,
} satisfies CSSProperties

function FloatingToolbar({
  context,
  service,
  moduleLabelVisibility,
  onOpenFontProperties,
  onFormatPainter,
  onAction,
}: {
  context: ContextInfo['type']
  service: ContextMenuService
  moduleLabelVisibility: ModuleLabelVisibility | undefined
  onOpenFontProperties: () => void
  onFormatPainter?: () => void
  onAction: (restoreFocus: boolean) => void
}) {
  const [fontSize, setFontSize] = useState(service.labelFontSize)
  const [canvasBackgroundColor, setCanvasBackgroundColor] = useState(
    service.getCanvasBackgroundColor,
  )
  const [canvasGridVisible, setCanvasGridVisible] = useState(
    service.isCanvasGridVisible,
  )
  const nodeBackgroundFill = useSyncExternalStore(
    service.subscribeCellChanges,
    service.getNodeBackgroundFill,
    service.getNodeBackgroundFill,
  )
  const lineColor = useSyncExternalStore(
    service.subscribeCellChanges,
    service.getLineColor,
    service.getLineColor,
  )
  const edgeLinePattern = useSyncExternalStore(
    service.subscribeCellChanges,
    service.getEdgeLinePattern,
    service.getEdgeLinePattern,
  )
  const subsystemContentPreviewEnabled = useSyncExternalStore(
    service.subscribeCellChanges,
    service.getSubsystemContentPreviewEnabled,
    service.getSubsystemContentPreviewEnabled,
  )
  const flipAxis = useSyncExternalStore(
    service.subscribeCellChanges,
    service.getFlipAxis,
    service.getFlipAxis,
  )

  function updateFontSize(size: number) {
    if (size === fontSize) return
    service.setLabelFontSize(size)
    setFontSize(size)
  }

  function updateCanvasBackgroundColor(color?: string) {
    if (color === undefined) service.resetCanvasBackgroundColor()
    else service.setCanvasBackgroundColor(color)
    setCanvasBackgroundColor(service.getCanvasBackgroundColor())
  }

  const operationMenu = {
    label: '操作',
    topActions: [
      {
        icon: <FormatIcon size={TOOLBAR_ICON_SIZE} />,
        label: '格式刷',
        onSelect: onFormatPainter,
        disabled: !onFormatPainter,
      },
      {
        icon: <AutoArrangeIcon size={TOOLBAR_ICON_SIZE} />,
        label: '自动排列',
        onSelect: service.autoArrange,
      },
      {
        icon: <ImageIcon size={TOOLBAR_ICON_SIZE} />,
        label: '模块图标',
        onSelect: service.changeModuleIcon,
        preserveFocus: true,
        disabled: !service.canSetModuleIcon,
      },
    ],
    bottomActions:
      context === 'blank'
        ? [
            {
              icon: <PasteIcon size={TOOLBAR_ICON_SIZE} />,
              label: '粘贴',
              onSelect: service.paste,
              disabled: !service.canPaste,
            },
          ]
        : [
            {
              icon: <CutIcon size={TOOLBAR_ICON_SIZE} />,
              label: '剪切',
              onSelect: service.cut,
            },
            {
              icon: <CopyIcon size={TOOLBAR_ICON_SIZE} />,
              label: '复制',
              onSelect: service.copy,
            },
            {
              icon: <PasteIcon size={TOOLBAR_ICON_SIZE} />,
              label: '粘贴',
              onSelect: service.paste,
              disabled: !service.canPaste,
            },
          ],
  } satisfies ToolbarGroupData

  const largerFontSize = FONT_SIZE_OPTIONS.find((size) => size > fontSize)
  const smallerFontSize = FONT_SIZE_OPTIONS.findLast((size) => size < fontSize)
  const fontSizeActions: ToolbarAction[] = [
    {
      label: '字体大小',
      control: <FontSizeMenu value={fontSize} onValueChange={updateFontSize} />,
    },
    {
      icon: <IncreaseFontIcon size={TOOLBAR_ICON_SIZE} />,
      label: '放大字体',
      onSelect: () => updateFontSize(largerFontSize ?? fontSize),
    },
    {
      icon: <DecreaseFontIcon size={TOOLBAR_ICON_SIZE} />,
      label: '缩小字体',
      onSelect: () => updateFontSize(smallerFontSize ?? fontSize),
    },
  ]
  const contentPreviewAction: ToolbarAction = {
    icon: <PreviewIcon size={TOOLBAR_ICON_SIZE} />,
    label: '内容预览',
    disabled: subsystemContentPreviewEnabled === undefined,
    pressed: subsystemContentPreviewEnabled,
    onSelect: service.toggleSubsystemContentPreview,
  }
  const moduleLabelAction: ToolbarAction = {
    label: '模块名称可见性',
    control: (
      <ModuleLabelMenu
        visibility={moduleLabelVisibility}
        onVisibilityChange={service.setModuleLabelVisibility}
      />
    ),
  }
  const backgroundColorAction: ToolbarAction = {
    icon: (
      <BackgroundColorIcon
        size={TOOLBAR_ICON_SIZE}
        color={context === 'node' ? nodeBackgroundFill : canvasBackgroundColor}
      />
    ),
    label: '背景颜色',
    disabled: context === 'node' && !service.canSetNodeBackgroundColor,
    allowTransparent: context === 'node',
    resetColorTitle: '恢复默认背景',
    onResetColor:
      context === 'node'
        ? service.resetNodeBackgroundColor
        : () => updateCanvasBackgroundColor(),
    onColorSelect:
      context === 'node'
        ? service.setNodeBackgroundColor
        : updateCanvasBackgroundColor,
  }
  const lineColorAction: ToolbarAction = {
    icon: <LineColorIcon size={TOOLBAR_ICON_SIZE} color={lineColor} />,
    label: '线条颜色',
    allowTransparent: true,
    resetColorTitle: '恢复默认线条颜色',
    onResetColor:
      context === 'edge'
        ? service.resetEdgeLineColor
        : service.resetNodeLineColor,
    onColorSelect:
      context === 'edge' ? service.setEdgeLineColor : service.setNodeLineColor,
  }
  const fontPropertiesAction: ToolbarAction = {
    icon: <FontIcon size={TOOLBAR_ICON_SIZE} />,
    label: '字体属性',
    disabled: !service.canSetLabelFont,
    onSelect: onOpenFontProperties,
  }
  const propertyMenu: ToolbarGroupData =
    context === 'blank'
      ? {
          label: '属性',
          topActions: [backgroundColorAction, moduleLabelAction],
          bottomActions: [
            {
              icon: <ModelFontIcon size={22} />,
              label: '全局画布字体',
              onSelect: onOpenFontProperties,
            },
            {
              icon: (
                <CanvasGridIcon
                  size={TOOLBAR_ICON_SIZE}
                  className={canvasGridVisible ? undefined : 'opacity-45'}
                />
              ),
              label: '背景方格',
              pressed: canvasGridVisible,
              onSelect: () => setCanvasGridVisible(service.toggleCanvasGrid()),
            },
          ],
        }
      : context === 'node'
        ? {
            label: '属性',
            topActions: [backgroundColorAction, ...fontSizeActions],
            bottomActions: [
              lineColorAction,
              moduleLabelAction,
              contentPreviewAction,
              fontPropertiesAction,
            ],
          }
        : {
            label: '属性',
            topActions: [
              {
                label: '线形',
                control: (
                  <EdgeLineStyleMenu
                    value={edgeLinePattern}
                    onValueChange={service.setEdgeLinePattern}
                  />
                ),
              },
              ...fontSizeActions,
            ],
            bottomActions: [
              lineColorAction,
              moduleLabelAction,
              contentPreviewAction,
              fontPropertiesAction,
            ],
          }

  const groups: ToolbarGroupData[] = [operationMenu, propertyMenu]
  if (context === 'node') {
    groups.push({
      label: '旋转',
      topActions: [
        {
          icon: <RotateRightIcon size={TOOLBAR_ICON_SIZE} />,
          label: '顺时针旋转',
          onSelect: service.rotateClockwise,
        },
        {
          icon: <RotateLeftIcon size={TOOLBAR_ICON_SIZE} />,
          label: '逆时针旋转',
          onSelect: service.rotateCounterclockwise,
        },
      ],
      bottomActions: [
        {
          icon: <FlipHorizontalIcon size={TOOLBAR_ICON_SIZE} />,
          label: '水平翻转',
          disabled: flipAxis !== 'horizontal',
          onSelect: () => service.flipNode('horizontal'),
        },
        {
          icon: <FlipVerticalIcon size={TOOLBAR_ICON_SIZE} />,
          label: '垂直翻转',
          disabled: flipAxis !== 'vertical',
          onSelect: () => service.flipNode('vertical'),
        },
      ],
    })
  }

  return (
    <ConfigProvider
      theme={{ components: { Button: { textHoverBg: 'transparent' } } }}
    >
      <Card
        className="link-context-toolbar w-max shadow-lg"
        styles={{ body: { display: 'flex', padding: 4 } }}
      >
        {groups.map((group, index) => (
          <ToolbarGroup
            key={group.label}
            group={group}
            separated={index > 0}
            onAction={group === operationMenu ? onAction : undefined}
          />
        ))}
      </Card>
    </ConfigProvider>
  )
}

type ToolbarAction = {
  icon?: React.ReactNode
  label: string
  onSelect?: () => void
  disabled?: boolean
  pressed?: boolean
  control?: React.ReactNode
  allowTransparent?: boolean
  preserveFocus?: boolean
  resetColorTitle?: string
  onResetColor?: () => void
  onColorSelect?: (color: string) => void
}
type ToolbarGroupData = {
  label: string
  topActions: ToolbarAction[]
  bottomActions: ToolbarAction[]
}

const FONT_SIZE_OPTION_HEIGHT = 24

function ToolbarGroup({
  group,
  separated,
  onAction,
}: {
  group: ToolbarGroupData
  separated: boolean
  onAction?: (restoreFocus: boolean) => void
}) {
  const columns = Math.max(group.topActions.length, group.bottomActions.length)

  return (
    <div
      role="group"
      aria-label={group.label}
      className={cn(
        'grid items-center justify-items-start gap-x-1.5 gap-y-0.5 px-1.5',
        separated && 'border-l',
      )}
      style={{
        gridTemplateColumns: `repeat(${columns}, max-content)`,
        gridTemplateRows: 'repeat(2, minmax(30px, auto))',
      }}
    >
      {group.topActions.map((action) => (
        <ToolbarActionItem key={action.label} {...action} onAction={onAction} />
      ))}
      {Array.from({ length: columns - group.topActions.length }).map(
        (_, index) => (
          <span key={index} aria-hidden />
        ),
      )}
      {group.bottomActions.map((action) => (
        <ToolbarActionItem key={action.label} {...action} onAction={onAction} />
      ))}
    </div>
  )
}

function ToolbarActionItem({
  icon,
  label,
  onSelect,
  disabled,
  pressed,
  control,
  allowTransparent,
  preserveFocus,
  resetColorTitle,
  onResetColor,
  onColorSelect,
  onAction,
}: ToolbarAction & { onAction?: (restoreFocus: boolean) => void }) {
  if (control) return control

  const item = (
    <Button
      type="text"
      size="small"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      disabled={disabled}
      icon={icon}
      style={onColorSelect ? TOOLBAR_DROPDOWN_BUTTON_STYLE : undefined}
      onClick={
        onSelect &&
        (() => {
          onSelect()
          onAction?.(!preserveFocus)
        })
      }
    >
      {onColorSelect && <ChevronDown size={10} aria-hidden />}
    </Button>
  )

  if (disabled) return item

  if (!onColorSelect) return item

  return (
    <Popover
      trigger="click"
      placement="bottomLeft"
      getPopupContainer={getToolbarPopupContainer}
      content={
        <ColorPalette
          allowTransparent={allowTransparent}
          resetColorTitle={resetColorTitle}
          onResetColor={onResetColor}
          onColorSelect={onColorSelect}
        />
      }
    >
      {item}
    </Popover>
  )
}

function getToolbarPopupContainer(trigger: HTMLElement) {
  return trigger.closest<HTMLElement>('.link-context-menu') ?? document.body
}

function FontSizeMenu({
  value,
  onValueChange,
}: {
  value: number
  onValueChange: (value: number) => void
}) {
  return (
    <ToolbarDropdown
      label={`字体大小 ${value}`}
      icon={<span className="tabular-nums">{value}</span>}
      menu={{
        items: FONT_SIZE_OPTIONS.map((size) => ({
          key: String(size),
          label: size,
          style: {
            minHeight: FONT_SIZE_OPTION_HEIGHT,
            lineHeight: `${FONT_SIZE_OPTION_HEIGHT}px`,
            padding: '0 8px',
          },
        })),
        selectedKeys: [String(value)],
        onClick: ({ key }) => onValueChange(Number(key)),
      }}
    />
  )
}

const EDGE_LINE_PATTERNS = [
  { label: '实线', key: 'none' },
  { label: '虚线', key: '6 3' },
  { label: '流动虚线', key: '6 4' },
]

function EdgeLineStyleMenu({
  value,
  onValueChange,
}: {
  value: string
  onValueChange: (value: string) => void
}) {
  return (
    <ToolbarDropdown
      label="线形"
      icon={<LineStyleIcon size={TOOLBAR_ICON_SIZE} />}
      menu={{
        items: EDGE_LINE_PATTERNS.map(({ key, label }) => ({
          key,
          'aria-label': label,
          label: (
            <svg
              viewBox="0 0 36 8"
              className="link-edge-line-preview mx-auto block h-2 w-9"
              aria-hidden
            >
              <path
                d="M0 4H36"
                stroke="currentColor"
                strokeWidth={1.5}
                strokeDasharray={key}
              />
            </svg>
          ),
        })),
        selectedKeys: [value],
        onClick: ({ key }) => onValueChange(key),
      }}
    />
  )
}

function ToolbarDropdown({
  label,
  icon,
  menu,
}: {
  label: string
  icon: React.ReactNode
  menu: MenuProps
}) {
  const [open, setOpen] = useState(false)
  const { token } = theme.useToken()

  return (
    <Dropdown
      trigger={['click']}
      placement="bottomLeft"
      autoFocus
      open={open}
      onOpenChange={setOpen}
      getPopupContainer={getToolbarPopupContainer}
      menu={{
        'aria-label': label,
        selectable: true,
        ...menu,
      }}
    >
      <Button
        type="text"
        size="small"
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        icon={icon}
        style={{
          ...TOOLBAR_DROPDOWN_BUTTON_STYLE,
          backgroundColor: open ? token.colorFill : undefined,
        }}
      >
        <ChevronDown size={10} aria-hidden />
      </Button>
    </Dropdown>
  )
}

function ModuleLabelMenu({
  visibility,
  onVisibilityChange,
}: {
  visibility: ModuleLabelVisibility | undefined
  onVisibilityChange: (visibility: ModuleLabelVisibility) => void
}) {
  const hideAutomaticModuleNames = useSubGraphStore(
    (state) => state.hideAutomaticModuleNames,
  )
  const setHideAutomaticModuleNames = useSubGraphStore(
    (state) => state.setHideAutomaticModuleNames,
  )

  return (
    <Popover
      trigger="click"
      placement="bottomLeft"
      getPopupContainer={getToolbarPopupContainer}
      content={
        <div className="flex flex-col gap-2">
          {visibility !== undefined && (
            <>
              <div className="font-medium">可见性</div>
              <Radio.Group
                aria-label="可见性"
                className="flex-col gap-2"
                value={visibility}
                onChange={(event) =>
                  onVisibilityChange(
                    event.target.value as ModuleLabelVisibility,
                  )
                }
              >
                <Radio value="auto">自动名称</Radio>
                <Radio value="show">名称打开</Radio>
                <Radio value="hide">名称关闭</Radio>
              </Radio.Group>
            </>
          )}
          <div
            className={cn(
              'font-medium',
              visibility !== undefined && 'border-t pt-2',
            )}
          >
            模型设置
          </div>
          <Checkbox
            checked={hideAutomaticModuleNames}
            onChange={(event) =>
              setHideAutomaticModuleNames(event.target.checked)
            }
          >
            隐藏自动模块名称
          </Checkbox>
        </div>
      }
    >
      <Button
        type="text"
        size="small"
        title="模块名称可见性"
        aria-label="模块名称可见性"
        icon={<ModuleNameIcon size={TOOLBAR_ICON_SIZE} />}
        style={TOOLBAR_DROPDOWN_BUTTON_STYLE}
      >
        <ChevronDown size={10} aria-hidden />
      </Button>
    </Popover>
  )
}

const STANDARD_COLORS = [
  '#1d4ed8',
  '#0f766e',
  '#ca8a04',
  '#9333ea',
  '#dc2626',
  '#ec4899',
  '#f97316',
  '#facc15',
  '#22c55e',
  '#06b6d4',
  '#3b82f6',
  '#64748b',
  '#f8fafc',
  '#d1d5db',
  '#6b7280',
  '#111827',
]

function ColorPalette({
  allowTransparent,
  resetColorTitle,
  onResetColor,
  onColorSelect,
}: {
  allowTransparent?: boolean
  resetColorTitle?: string
  onResetColor?: () => void
  onColorSelect: (color: string) => void
}) {
  const optionClassName =
    'flex items-center gap-1.5 rounded-sm pr-1.5 text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring'

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium">标准颜色</span>
      <div className="grid grid-cols-8 gap-1">
        {STANDARD_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            className="size-5 rounded-sm border border-foreground/20 outline-none focus-visible:ring-2 focus-visible:ring-ring forced-color-adjust-none"
            style={{ backgroundColor: color }}
            aria-label={color}
            title={color}
            onClick={() => onColorSelect(color)}
          />
        ))}
      </div>
      {onResetColor && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={optionClassName}
            title={resetColorTitle}
            onClick={onResetColor}
          >
            <RotateCcw
              className="size-5 rounded-sm border border-foreground/20 p-0.5"
              aria-hidden
            />
            默认
          </button>
          {allowTransparent && (
            <button
              type="button"
              className={optionClassName}
              onClick={() => onColorSelect('transparent')}
            >
              <span
                className="link-context-transparent-swatch size-5 rounded-sm border border-foreground/20"
                aria-hidden
              />
              透明
            </button>
          )}
        </div>
      )}
    </div>
  )
}

type ContextMenuItems = NonNullable<MenuProps['items']>

function unavailable(label: string, icon?: React.ReactNode) {
  return { key: `disabled-${label}`, label, disabled: true, icon }
}

function submenu(label: string, children: ContextMenuItems) {
  return { key: label, label, children }
}

function getBlankMenuItems(
  service: ContextMenuService,
  onOpenSolverConfig: () => void,
): ContextMenuItems {
  return [
    {
      key: 'solver-settings',
      label: '求解器设置',
      onClick: onOpenSolverConfig,
    },
    {
      key: 'select-all',
      label: '全选',
      icon: <ListChecks size={14} aria-hidden />,
      onClick: service.selectAll,
    },
    unavailable('自动连线 (Agent feat)'),
    unavailable('行为学习 (Agent feat)'),
  ]
}

// ── 悬浮工具栏 ──────────────────────────────────────────────────────────

function getToolbarMenuItems(
  visible?: boolean,
  onToggle?: () => void,
): ContextMenuItems {
  if (!onToggle) return []
  return [
    {
      key: 'toggle-toolbars',
      icon: visible ? (
        <EyeOff size={14} aria-hidden />
      ) : (
        <Eye size={14} aria-hidden />
      ),
      label: visible ? '隐藏悬浮工具' : '显示悬浮工具',
      onClick: onToggle,
    },
  ]
}

// ── Node ────────────────────────────────────────────────────────────────

function getNodeMenuItems(
  node: Node,
  service: ContextMenuService,
  touch = false,
): ContextMenuItems {
  const isSubsystem = node.getData()?.blockType === 'Subsystem'
  const title = isSubsystem
    ? 'Subsystem'
    : node.attr<string>('label/text') || node.getData()?.title || '模块'
  const items: ContextMenuItems = []
  if (isSubsystem) {
    items.push(
      {
        key: 'open',
        label: '打开',
        icon: <OpenSubsystemIcon />,
        onClick: service.openSubsystem,
      },
      {
        key: 'open-tab',
        label: '在新选项卡打开',
        onClick: service.openSubsystemInTab,
      },
    )
  }
  if (touch) {
    items.push({
      key: 'delete',
      label: '删除',
      onClick: service.remove,
      danger: true,
    })
  }

  const subsystemTypes: ContextMenuItems = [
    {
      key: 'create-subsystem',
      label: '常规子系统',
      onClick: service.createSubsystem,
      disabled: !service.canCreateSubsystem,
    },
    unavailable('原子子系统 (feat)'),
    unavailable('使能子系统 (feat)'),
    unavailable('触发子系统 (feat)'),
  ]
  if (isSubsystem) subsystemTypes.push(unavailable('函数调用子系统 (feat)'))

  return [
    {
      type: 'group',
      className: 'link-context-menu-name-group',
      label: title,
      children: items,
    },
    { key: 'parameters', label: '参数', onClick: service.openNodeParameters },
    submenu('基于所选内容创建子系统', subsystemTypes),
    ...(isSubsystem
      ? [
          {
            key: 'unmerge-subsystem',
            label: '展开',
            onClick: service.unmergeSubsystem,
          },
        ]
      : []),
    submenu('封装', [
      {
        key: 'mask-create',
        label: '创建封装',
        disabled: !isSubsystem || service.hasSubsystemMask,
        onClick: service.createSubsystemMask,
      },
      {
        key: 'mask-open',
        label: '查看封装内部',
        icon: <OpenSubsystemIcon />,
        disabled: !isSubsystem,
        onClick: service.openSubsystem,
      },
      {
        key: 'mask-parameters',
        label: '封装参数',
        disabled: !isSubsystem || !service.hasSubsystemMask,
        onClick: service.openNodeParameters,
      },
      {
        key: 'mask-add-image',
        label: '添加图像',
        icon: <ImageIcon />,
        disabled: !service.canSetModuleIcon,
        onClick: service.changeModuleIcon,
      },
      {
        key: 'mask-remove-image',
        label: '删除图像',
        disabled: !service.canRemoveModuleIcon,
        onClick: service.removeModuleIcon,
      },
    ]),
  ]
}

// ── Edge ────────────────────────────────────────────────────────────────

function getEdgeMenuItems(
  service: ContextMenuService,
  touch = false,
): ContextMenuItems {
  return [
    ...(touch
      ? [
          {
            type: 'group' as const,
            label: '信号',
            children: [
              {
                key: 'delete',
                label: '删除',
                onClick: service.remove,
                danger: true,
              },
            ],
          },
        ]
      : []),
    unavailable('跟踪信号 (feat)'),
    {
      type: 'group',
      label: '属性',
      children: [
        unavailable('记录信号 (feat)'),
        unavailable('在数据检查器中查看 (feat)'),
      ],
    },
    unavailable('转换为 Goto/From 模块 (feat)'),
  ]
}

function getMaskMenuItems(service: ContextMenuService): ContextMenuItems {
  return [
    unavailable('编辑封装 (feat)'),
    {
      key: 'mask-add-image',
      label: '添加图标图像',
      icon: <ImageIcon />,
      onClick: service.addSubsystemImage,
    },
    {
      key: 'mask-parameters',
      label: '封装参数',
      onClick: service.openNodeParameters,
    },
    {
      key: 'mask-open',
      label: '查看封装内部',
      icon: <OpenSubsystemIcon />,
      onClick: service.openSubsystem,
    },
  ]
}

function getContextMenuItems(
  context: Exclude<ContextInfo, { type: 'toolbar' }>,
  service: ContextMenuService,
  onOpenSolverConfig: () => void,
  onConnectFrom: (source: Node) => void,
): ContextMenuItems {
  switch (context.type) {
    case 'blank':
      return getBlankMenuItems(service, onOpenSolverConfig)
    case 'mask':
      return getMaskMenuItems(service)
    case 'node': {
      const { cell } = context
      const items = getNodeMenuItems(cell, service, Boolean(context.touch))
      if (context.touch) {
        items.push(
          { type: 'divider' },
          {
            key: 'connect-from',
            label: '从此模块连线',
            icon: <LinkOutlined aria-hidden />,
            disabled: !cell
              .getPorts()
              .some((port) => commonService.getPortGroup(port) === 'out'),
            onClick: () => onConnectFrom(cell),
          },
        )
      }
      return items
    }
    case 'edge':
      return getEdgeMenuItems(service, Boolean(context.touch))
  }
}

export { ContextMenu }

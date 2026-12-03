import {
  Button,
  ConfigProvider,
  Input,
  InputNumber,
  Modal,
  Select,
  Switch,
  Tabs,
  Transfer,
} from 'antd'
import zhCN from 'antd/locale/zh_CN'
import {
  ChevronRight,
  Code2,
  Gauge,
  Library,
  Paintbrush,
  SlidersHorizontal,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { useShallow } from 'zustand/shallow'
import { FONT_SIZE_OPTIONS } from '@/assets/constant'
import { getCanvasFontValues } from '@/lib/interaction/cell-format'
import { LOCAL_DRAFT_DELAY_MS } from '@/lib/model-autosave'
import { getLibraryNames } from '@/lib/stencil'
import { useConfigStore } from '@/store/configStore'
import { FontPropertiesDialog } from '../canvas/FontPropertiesDialog'
import { SETTINGS_RADIUS, SETTINGS_THEME } from '../settings-theme'
import type { AutoLayoutAlgorithm, SidebarPosition } from '@/store/configStore'
import './SettingModal.css'

// type ----------------------------------------------------
interface SettingModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

interface SettingItem {
  key: string
  label: string
  desc: string
}

// 模块常量 ----------------------------------------------------
const MODULE_LABEL_SIZE_OPTIONS = FONT_SIZE_OPTIONS.map((size) => ({
  label: `${size} px`,
  value: size,
}))

const AUTO_LAYOUT_OPTIONS: { label: string; value: AutoLayoutAlgorithm }[] = [
  { label: 'Dagre', value: 'dagre' },
  { label: 'ELK', value: 'elk' },
  { label: 'SStream', value: 'signal' },
]

const SIDEBAR_POSITION_OPTIONS: { label: string; value: SidebarPosition }[] = [
  { label: '左侧', value: 'left' },
  { label: '右侧', value: 'right' },
]

const SETTING_SCHEMA: Record<string, SettingItem[]> = {
  库函数: [
    {
      key: 'sidebarDefaultCollapsed',
      label: '默认折叠库函数',
      desc: '打开模型时收起库函数面板，点击侧边栏的库函数图标可展开。',
    },
    {
      key: 'stencilDefaultExpand',
      label: '库函数默认打开分组',
      desc: '开启后 stencil 面板中所有库函数分组默认展开。',
    },
    {
      key: 'stencilPreviewEnabled',
      label: '启用模块预览',
      desc: '开启后悬浮库函数模块时显示模块预览与参数。',
    },
  ],
  性能: [
    {
      key: 'selectionMovingRouterFallbackEnabled',
      label: '开启框选 Orth 回退',
      desc: '牺牲框选移动过程中的 Edge UI 表现换取性能。(模块数100+建议开启)',
    },
    {
      key: 'localDraftAutosaveEnabled',
      label: '自动保存本地草稿',
      desc: `停止修改 ${LOCAL_DRAFT_DELAY_MS / 1000} 秒后自动保存到此浏览器，下次打开模型时可恢复。`,
    },
  ],
}

// 子组件 ----------------------------------------------------
function ToggleRow({
  item,
  value,
  onChange,
}: {
  item: SettingItem
  value: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between">
      <div>
        <label className="text-sm font-medium" htmlFor={item.key}>
          {item.label}
        </label>
        <p className="text-xs text-muted-foreground">{item.desc}</p>
      </div>
      <Switch id={item.key} checked={value} onChange={onChange} />
    </div>
  )
}

function LibraryContent() {
  const {
    hiddenStencilGroups,
    sidebarDefaultCollapsed,
    stencilDefaultExpand,
    stencilPreviewEnabled,
    setSidebarDefaultCollapsed,
    setStencilDefaultExpand,
    setStencilPreviewEnabled,
    setHiddenStencilGroups,
  } = useConfigStore(
    useShallow((s) => ({
      hiddenStencilGroups: s.hiddenStencilGroups,
      sidebarDefaultCollapsed: s.sidebarDefaultCollapsed,
      stencilDefaultExpand: s.stencilDefaultExpand,
      stencilPreviewEnabled: s.stencilPreviewEnabled,
      setSidebarDefaultCollapsed: s.setSidebarDefaultCollapsed,
      setStencilDefaultExpand: s.setStencilDefaultExpand,
      setStencilPreviewEnabled: s.setStencilPreviewEnabled,
      setHiddenStencilGroups: s.setHiddenStencilGroups,
    })),
  )
  const [open, setOpen] = useState(false)
  const [keys, setKeys] = useState<string[]>([])
  const transferRef = useRef<HTMLDivElement>(null)
  const names = getLibraryNames()
  const nameSet = new Set(names)
  const hidden = hiddenStencilGroups.filter((name) => nameSet.has(name))
  const count = names.length - hidden.length
  const data = names.map((n) => ({ key: n, title: n }))

  return (
    <>
      <ToggleRow
        item={SETTING_SCHEMA['库函数'][0]}
        value={sidebarDefaultCollapsed}
        onChange={setSidebarDefaultCollapsed}
      />
      <ToggleRow
        item={SETTING_SCHEMA['库函数'][1]}
        value={stencilDefaultExpand}
        onChange={(v) => setStencilDefaultExpand(v)}
      />
      <ToggleRow
        item={SETTING_SCHEMA['库函数'][2]}
        value={stencilPreviewEnabled}
        onChange={(v) => setStencilPreviewEnabled(v)}
      />

      <div>
        <div className="flex items-center justify-between">
          <div>
            <div className="text-sm font-medium">自定义显示的库函数组</div>
            <p className="text-xs text-muted-foreground">
              当前显示 {count}/{names.length} 个分组
            </p>
          </div>
          <Button size="small" onClick={() => setOpen(!open)}>
            {open ? '收起' : '配置'}
          </Button>
        </div>
        {open && (
          <div ref={transferRef} className="relative mt-3 flex justify-center">
            <ConfigProvider
              locale={zhCN}
              getPopupContainer={() => transferRef.current || document.body}
            >
              <Transfer
                titles={['当前显示', '隐藏分组']}
                showSearch
                filterOption={(inputValue, item) =>
                  item.title.toLowerCase().includes(inputValue.toLowerCase())
                }
                dataSource={data}
                targetKeys={hidden}
                selectedKeys={keys}
                onChange={(next) => setHiddenStencilGroups(next as string[])}
                onSelectChange={(s, t) => setKeys([...s, ...t] as string[])}
                render={(item) => item.title}
                styles={{ section: { width: 220, height: 270 } }}
                footer={(_, info) =>
                  info?.direction === 'right' ? (
                    <Button
                      size="small"
                      style={{
                        display: 'flex',
                        margin: 8,
                        marginInlineStart: 'auto',
                      }}
                      onClick={() => setHiddenStencilGroups([])}
                    >
                      全部显示
                    </Button>
                  ) : null
                }
              />
            </ConfigProvider>
          </div>
        )}
      </div>
    </>
  )
}

function PerformanceContent() {
  const autosave = useConfigStore((state) => state.localDraftAutosaveEnabled)
  const setAutosave = useConfigStore(
    (state) => state.setLocalDraftAutosaveEnabled,
  )
  const {
    selectionMovingRouterFallbackEnabled,
    setSelectionMovingRouterFallbackEnabled,
  } = useConfigStore(
    useShallow((state) => ({
      selectionMovingRouterFallbackEnabled:
        state.selectionMovingRouterFallbackEnabled,
      setSelectionMovingRouterFallbackEnabled:
        state.setSelectionMovingRouterFallbackEnabled,
    })),
  )

  return (
    <>
      <ToggleRow
        item={SETTING_SCHEMA['性能'][0]}
        value={selectionMovingRouterFallbackEnabled}
        onChange={setSelectionMovingRouterFallbackEnabled}
      />
      <ToggleRow
        item={SETTING_SCHEMA['性能'][1]}
        value={autosave}
        onChange={setAutosave}
      />
    </>
  )
}

function AppearanceContent() {
  const [fontDialogOpen, setFontDialogOpen] = useState(false)
  const {
    autoLayoutAlgorithm,
    historyNoticeEnabled,
    edgeVertexVisible,
    moduleLabelGap,
    moduleLabelSize,
    sidebarPosition,
    setAutoLayoutAlgorithm,
    setHistoryNoticeEnabled,
    setEdgeVertexVisible,
    setModuleLabelGap,
    setModuleLabelSize,
    setSidebarPosition,
  } = useConfigStore(
    useShallow((state) => ({
      autoLayoutAlgorithm: state.autoLayoutAlgorithm,
      historyNoticeEnabled: state.historyNoticeEnabled,
      edgeVertexVisible: state.edgeVertexVisible,
      moduleLabelGap: state.moduleLabelGap,
      moduleLabelSize: state.moduleLabelSize,
      sidebarPosition: state.sidebarPosition,
      setAutoLayoutAlgorithm: state.setAutoLayoutAlgorithm,
      setHistoryNoticeEnabled: state.setHistoryNoticeEnabled,
      setEdgeVertexVisible: state.setEdgeVertexVisible,
      setModuleLabelGap: state.setModuleLabelGap,
      setModuleLabelSize: state.setModuleLabelSize,
      setSidebarPosition: state.setSidebarPosition,
    })),
  )

  return (
    <>
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-medium">侧边栏位置</div>
          <p className="text-xs text-muted-foreground">
            控制侧边栏及展开面板显示在工作区左侧或右侧。
          </p>
        </div>
        <Select<SidebarPosition>
          aria-label="侧边栏位置"
          className="w-28 shrink-0"
          options={SIDEBAR_POSITION_OPTIONS}
          value={sidebarPosition}
          onChange={setSidebarPosition}
        />
      </div>
      <div className="flex items-center justify-between gap-4">
        <div className="text-sm font-medium">自动布局算法</div>
        <Select<AutoLayoutAlgorithm>
          aria-label="自动布局算法"
          className="w-28 shrink-0"
          options={AUTO_LAYOUT_OPTIONS}
          value={autoLayoutAlgorithm}
          onChange={setAutoLayoutAlgorithm}
        />
      </div>
      <ToggleRow
        item={{
          key: 'historyNoticeEnabled',
          label: '撤销/重做变更提示',
          desc: '在画布上显示撤销或重做后发生的属性变更。',
        }}
        value={historyNoticeEnabled}
        onChange={setHistoryNoticeEnabled}
      />
      <ToggleRow
        item={{
          key: 'edgeVertexVisible',
          label: '显示 Edge 折点',
          desc: '关闭后折点仅在视觉上透明，仍可拖动调整连线。',
        }}
        value={edgeVertexVisible}
        onChange={setEdgeVertexVisible}
      />
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-medium">画布默认字体</div>
          <p className="text-xs text-muted-foreground">
            应用于所有模型中跟随主题的对象。
          </p>
        </div>
        <Button size="small" onClick={() => setFontDialogOpen(true)}>
          配置字体
        </Button>
      </div>
      {fontDialogOpen && (
        <FontPropertiesDialog
          scope="canvas"
          value={getCanvasFontValues(useConfigStore.getState().canvasFonts)}
          onCancel={() => setFontDialogOpen(false)}
          onConfirm={(fonts) => {
            useConfigStore.getState().setCanvasFonts(fonts)
            setFontDialogOpen(false)
          }}
        />
      )}
      <details className="group">
        <summary className="link-settings-summary flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm font-medium hover:bg-muted">
          <SlidersHorizontal className="size-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">视觉参数</span>
          <ChevronRight
            className="size-4 shrink-0 group-open:rotate-90"
            aria-hidden="true"
          />
        </summary>
        <div className="ms-3 flex flex-col gap-3 border-s border-border py-1 ps-3">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium">模块标签间距</div>
              <p className="text-xs text-muted-foreground">
                标签与模块本体的距离
              </p>
            </div>
            <InputNumber<number>
              aria-label="模块标签间距"
              size="small"
              min={0}
              max={20}
              precision={0}
              suffix="px"
              style={{ width: 92 }}
              value={moduleLabelGap}
              onChange={(value) => {
                if (value !== null) setModuleLabelGap(value)
              }}
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium">模块标签字号</div>
              <p className="text-xs text-muted-foreground">
                模块库中名称的字体大小
              </p>
            </div>
            <Select<number>
              aria-label="模块标签字号"
              size="small"
              style={{ width: 92 }}
              value={moduleLabelSize}
              options={MODULE_LABEL_SIZE_OPTIONS}
              onChange={setModuleLabelSize}
            />
          </div>
        </div>
      </details>
    </>
  )
}

function DeveloperContent() {
  const {
    localSolverDebugEnabled,
    localSolverPort,
    printDtoEnabled,
    setLocalSolverDebugEnabled,
    setLocalSolverPort,
    setPrintDtoEnabled,
  } = useConfigStore(
    useShallow((state) => ({
      localSolverDebugEnabled: state.localSolverDebugEnabled,
      localSolverPort: state.localSolverPort,
      printDtoEnabled: state.printDtoEnabled,
      setLocalSolverDebugEnabled: state.setLocalSolverDebugEnabled,
      setLocalSolverPort: state.setLocalSolverPort,
      setPrintDtoEnabled: state.setPrintDtoEnabled,
    })),
  )

  return (
    <>
      <ToggleRow
        item={{
          key: 'printDtoEnabled',
          label: '打印 DTO',
          desc: '开启后在运行、编译和保存时将对应数据输出到控制台。',
        }}
        value={printDtoEnabled}
        onChange={setPrintDtoEnabled}
      />
      <ToggleRow
        item={{
          key: 'localSolverDebugEnabled',
          label: '打开本地 Link 求解器调试',
          desc: '开启后连接本机 Link 求解器；关闭时使用线上求解服务。',
        }}
        value={localSolverDebugEnabled}
        onChange={setLocalSolverDebugEnabled}
      />
      <div className="flex flex-col gap-2">
        <div>
          <label className="text-sm font-medium" htmlFor="localSolverPort">
            监听端口
          </label>
          <p
            id="localSolverPortDescription"
            className="text-xs text-muted-foreground"
          >
            本地 Link 求解器监听端口，未输入时默认使用 8071。
          </p>
        </div>
        <Input
          id="localSolverPort"
          aria-describedby="localSolverPortDescription"
          type="number"
          min={1}
          max={65535}
          inputMode="numeric"
          placeholder="8071"
          value={localSolverPort}
          disabled={!localSolverDebugEnabled}
          onChange={(event) => setLocalSolverPort(event.target.value)}
          style={{ width: 112, maxWidth: '100%' }}
        />
      </div>
    </>
  )
}

// UI -------------------------------------------------------
const NAV_ITEMS = [
  { name: '库函数', icon: Library, content: LibraryContent },
  { name: '性能', icon: Gauge, content: PerformanceContent },
  { name: '外观', icon: Paintbrush, content: AppearanceContent },
  {
    name: '开发者模式',
    icon: Code2,
    content: DeveloperContent,
    disabled: process.env.NODE_ENV === 'production',
  },
]

function SettingModal({ open, onOpenChange }: SettingModalProps) {
  const [activeNav, setActiveNav] = useState(NAV_ITEMS[0].name)

  return (
    <ConfigProvider theme={SETTINGS_THEME}>
      <Modal
        open={open}
        onCancel={() => onOpenChange(false)}
        title="设置"
        footer={null}
        width={760}
        centered
      >
        <Tabs
          aria-label="设置分类"
          tabPlacement="start"
          activeKey={activeNav}
          onChange={setActiveNav}
          destroyOnHidden
          className="link-settings-tabs"
          styles={{
            root: { height: 'min(340px, 65vh)' },
            header: { width: 144, flexShrink: 0 },
            item: {
              margin: '0 8px 4px 0',
              padding: '6px 10px',
              borderRadius: SETTINGS_RADIUS,
            },
            body: {
              height: '100%',
              minWidth: 0,
              overflow: 'auto',
              scrollbarGutter: 'stable',
            },
          }}
          items={NAV_ITEMS.map(
            ({ name, icon: Icon, content: Content, disabled }) => ({
              key: name,
              label: name,
              icon: <Icon className="size-4" />,
              disabled,
              children: (
                <div className="flex min-h-full flex-col gap-3 pr-2">
                  <h2 className="text-base font-semibold">{name}</h2>
                  <Content />
                </div>
              ),
            }),
          )}
        />
      </Modal>
    </ConfigProvider>
  )
}

export { SettingModal }

import { Graph, Stencil } from '@antv/x6'
import { debounce } from 'lodash-es'
import { shallow } from 'zustand/shallow'
import { MIN_RESIZABLE_WIDTH, STENCIL_GROUP_PADDING } from '@/assets/constant'
import { createCommonService } from '@/lib/common'
import {
  clearEdgeInsertionPreview,
  updateEdgeInsertionPreview,
} from '@/lib/graph/edge-insertion'
import { assignUniqueIOLabel } from '@/lib/graph/subsystem'
import { createInteractiveService } from '@/lib/interaction/interactive'
import { createLadderNode } from '@/lib/ladder/blockNode'
import {
  createStencilLayoutService,
  type StencilContentArea,
} from '@/lib/stencil/layout'
import { createPermissionService } from '@/lib/stencil/permission'
import { useConfigStore } from '@/store/configStore'
import { useGraphStore } from '@/store/graphStore'
import type { BlockResources } from '@/lib/client/blocks'
import type { TextMatchOptions } from '@/lib/common'
import type { Block, BlockData } from '@/lib/schemas/stencil'
import type { Node } from '@antv/x6'

// 模块常量 ----------------------------------------------------
const permissionService = createPermissionService()
const commonService = createCommonService()
const interactiveService = createInteractiveService()
const SEARCH_OPTIONS: TextMatchOptions = {
  regex: false,
  caseSensitive: false,
  wholeWord: false,
}
const STENCIL_CONTENT_SELECTOR = '.x6-widget-stencil-content'
const STENCIL_DRAG_LEFT_PORT_OFFSET = 9

// 模块级：供外部读取当前已加载的库名列表
let loadedLibraryNames: string[] = []
// 模块级：供外部读取当前已加载的库 → Block[] 映射
let loadedLibraryWithBlocks: Map<string, Block[]> = new Map()
class ManagedStencil extends Stencil {
  public getManagedGroupGraph(groupName: string): Graph | undefined {
    return this.getGraph(groupName)
  }

  /** 触发关键词过滤 */
  public setKeyword(keyword: string): void {
    this.filter(keyword, this.options.search)
  }
}

function createStencilTooltip(
  stencil: ManagedStencil,
  groupNames: string[],
  getOriginalLabel: (node: Node) => string,
) {
  const tooltip = document.createElement('aside')
  tooltip.className = 'stencil-node-preview'
  tooltip.hidden = true

  const previewCanvas = document.createElement('div')
  previewCanvas.className = 'stencil-node-preview-canvas'
  const title = document.createElement('h2')
  const size = document.createElement('p')
  const params = document.createElement('table')
  params.className = 'stencil-node-preview-params'
  const paramsHead = params.createTHead()
  const headerRow = paramsHead.insertRow()
  const paramHeader = document.createElement('th')
  const valueHeader = document.createElement('th')
  paramHeader.textContent = '参数'
  valueHeader.textContent = '默认值'
  headerRow.append(paramHeader, valueHeader)
  const paramsBody = params.createTBody()
  tooltip.append(previewCanvas, title, size, params)
  document.body.appendChild(tooltip)

  const previewGraph = new Graph({
    container: previewCanvas,
    width: 260,
    height: 160,
    interacting: false,
    panning: false,
    mousewheel: false,
    background: { color: 'transparent' },
  })

  function hide() {
    tooltip.hidden = true
  }

  function show(node: Node, anchor: Element) {
    if (!useConfigStore.getState().stencilPreviewEnabled) return

    const data = node.getData<BlockData>()
    const previewNode = node.clone()
    const { width, height } = previewNode.getSize()
    previewNode.attr('label/text', '')
    previewNode.attr('label/textWrap', null)
    previewNode.position(0, 0)
    previewGraph.resetCells([previewNode])
    previewGraph.zoomToFit({
      padding: 0,
      minScale: 1.5,
      maxScale: 2,
      preserveAspectRatio: true,
    })

    title.textContent =
      getOriginalLabel(node).trim() || data?.title || data?.blockType
    size.textContent = `Size: ${width} x ${height}`
    paramsBody.replaceChildren()

    const paramValues = data?.paramValues ?? {}
    const paramLabels = data?.paramLables ?? {}
    const entries = Object.entries(paramValues)
    if (entries.length) {
      for (const [key, value] of entries) {
        const row = paramsBody.insertRow()
        const paramCell = row.insertCell()
        const valueCell = row.insertCell()
        paramCell.textContent = paramLabels[key] || key
        valueCell.textContent = String(value)
      }
    } else {
      const row = paramsBody.insertRow()
      const cell = row.insertCell()
      cell.colSpan = 2
      cell.textContent = '暂无参数'
    }

    tooltip.hidden = false
    tooltip.style.visibility = 'hidden'
    const anchorRect = anchor.getBoundingClientRect()
    const stencilRect = stencil.container.getBoundingClientRect()
    const tooltipRect = tooltip.getBoundingClientRect()
    const isRightSidebar = useConfigStore.getState().sidebarPosition === 'right'
    if (isRightSidebar) {
      tooltip.dataset.side = 'left'
      tooltip.style.left = `${Math.max(8, stencilRect.left - tooltipRect.width - 10)}px`
    } else {
      delete tooltip.dataset.side
      tooltip.style.left = `${stencilRect.right + 10}px`
    }
    tooltip.style.top = `${Math.min(
      Math.max(
        8,
        anchorRect.top + anchorRect.height / 2 - tooltipRect.height / 2,
      ),
      window.innerHeight - tooltipRect.height - 8,
    )}px`
    tooltip.style.visibility = 'visible'
  }

  const graphs = groupNames.map((name) => stencil.getManagedGroupGraph(name))
  for (const graph of graphs) {
    if (!graph) continue
    graph.on('node:mouseenter', ({ node, view }) => show(node, view.container))
    graph.on('node:mouseleave', hide)
    graph.on('node:mousedown', hide)
  }
  window.addEventListener('resize', hide)
  stencil.container.addEventListener('scroll', hide, true)
  const unsubPreview = useConfigStore.subscribe(
    (state) => state.stencilPreviewEnabled,
    (enabled) => {
      if (!enabled) hide()
    },
  )

  return () => {
    unsubPreview()
    window.removeEventListener('resize', hide)
    stencil.container.removeEventListener('scroll', hide, true)
    previewGraph.dispose()
    tooltip.remove()
  }
}

// ── 测试：Subsystem block 数据 ────────────────────────────────────────────────
const SUBSYSTEM_TEST_BLOCK = {
  shape: 'subsystem-block',
  width: 100,
  height: 60,
  attrs: {
    body: {
      fill: '#ffffff',
    },
    foreignObject: {
      refWidth: '100%',
      refHeight: null,
      refY: '100%',
    },
    label: {
      text: 'Subsystem',
      style: {
        width: 'fit-content',
        height: 'auto',
        whiteSpace: 'pre',
        marginLeft: '50%',
        transform: 'translateX(-50%)',
      },
    },
  },
  ports: {
    items: [
      { id: 'i1', group: 'inSYS' },
      { id: 'o1', group: 'outSYS' },
    ],
    groups: {
      inSYS: {
        markup: [
          {
            tagName: 'path',
            selector: 'portBody',
            attrs: { d: 'M 0 0 -9 -5 -9 -3 -3 0 -9 3 -9 5 z' },
          },
        ],
        z: 1,
        attrs: {
          portBody: {
            magnet: true,
            stroke: '#000000',
            strokeWidth: 10,
            strokeOpacity: 0,
          },
          text: { fontSize: 12, fontWeight: 'bold' },
        },
        position: { name: 'left' },
        label: {
          markup: { tagName: 'text', selector: 'text', textContent: 'In' },
          position: { name: 'right', args: { x: 2 } },
        },
      },
      outSYS: {
        markup: [
          {
            tagName: 'path',
            selector: 'portBody',
            attrs: { d: 'M 9 0 0 -5 0 -3 6 0 0 3 0 5 z' },
          },
        ],
        z: 1,
        attrs: {
          portBody: {
            magnet: true,
            stroke: '#000000',
            strokeWidth: 10,
            strokeOpacity: 0,
          },
          text: { fontSize: 12, fontWeight: 'bold' },
        },
        position: { name: 'right' },
        label: {
          markup: { tagName: 'text', selector: 'text', textContent: 'Out' },
          position: { name: 'left', args: { x: -2 } },
        },
      },
    },
  },
  data: {
    title: 'Subsystem',
    srcBlock: 'simulink/Ports & Subsystems/Subsystem',
    blockType: 'Subsystem',
    portTexts: ['In', 'Out'],
    description: 'Subsystem',
    paramLables: {},
    paramValues: {},
    level: 10,
  },
} as unknown as Block

// 测试组
const TEST_GROUP_NAME = 'beta'

// ── StencilService ───────────────────────────────────────────────────────────
function createStencilService() {
  const layoutService = createStencilLayoutService()

  /**
   * 模块级session 管理 components 内存
   * session 存在 ↔ stencil 已挂载；所有 per-session 状态和卸载统一处理
   */
  let session: {
    // 挂载 stencil.container 的 DOM 节点
    container: HTMLElement
    // ManagedStencil 实例
    stencil: ManagedStencil
    // 库名 → Block[] 映射
    libraryWithBlock: Map<string, Block[]>
    // 容器宽度
    stencilWidth: number
    // stencil 内容区 DOM，挂载后唯一，供布局宽度计算复用
    content: HTMLElement
    // 各分组包含 Label 的视觉占位，供 fitToContent 计算完整高度
    contentAreas: Map<string, StencilContentArea>
    dispose(): void
  } | null = null
  let currentKeyword = ''
  let stopEdgeInsertionPreview: (() => void) | null = null
  let searchOptions: TextMatchOptions = { ...SEARCH_OPTIONS }
  // 进入搜索模式前暂存的标准库各分组折叠状态（true = 已折叠）
  let savedLibraryGroupStates: Map<string, boolean> | null = null
  // 上一次的视图模式，用于检测 library ↔ results 切换
  let prevViewMode: 'library' | 'results' = 'library'

  function startEdgeInsertionPreview(
    node: Node,
    draggingGraph: Graph,
    targetGraph: Graph,
    leftPortOffset: number,
  ) {
    stopEdgeInsertionPreview?.()

    let registrationTimer: ReturnType<typeof setTimeout> | null = setTimeout(
      () => {
        registrationTimer = null

        const moveHandler = () => {
          const draggingView = draggingGraph.findViewByCell(node)
          const body = draggingView?.findOne('body')
          if (!draggingView || !body) {
            cleanup()
            return
          }
          // Stencil 为左侧输入端口预留了视觉偏移；先恢复这个基础偏移，再以画布中的
          // 吸附点为准追加拖拽层位移，避免基础偏移被重复计入距离计算。
          const baseOffsetX = -leftPortOffset
          draggingGraph.container.style.transform = baseOffsetX
            ? `translateX(${baseOffsetX}px)`
            : ''
          const snapped = updateEdgeInsertionPreview(targetGraph, node)
          if (!snapped) return

          const snapClient = targetGraph.localToClient(
            node.getBBox().getCenter(),
          )
          // 只用 body 的可见中心对齐吸附点。NodeView 的包围盒还包含 label，使用它会
          // 让 Stencil 模块与画布模块采用不同的视觉中心，从而产生吸附偏移。
          const visibleBBox = body.getBoundingClientRect()
          const visibleCenter = {
            x: visibleBBox.left + visibleBBox.width / 2,
            y: visibleBBox.top + visibleBBox.height / 2,
          }
          const translate = {
            x: baseOffsetX + snapClient.x - visibleCenter.x,
            y: snapClient.y - visibleCenter.y,
          }
          draggingGraph.container.style.transform = `translate(${translate.x}px, ${translate.y}px)`
        }

        const endHandler = () => setTimeout(cleanup, 0)

        const cleanup = () => {
          if (stopEdgeInsertionPreview !== cleanup) return
          document.removeEventListener('pointermove', moveHandler)
          document.removeEventListener('pointerup', endHandler)
          document.removeEventListener('pointercancel', endHandler)
          draggingGraph.container.style.transform = ''
          clearEdgeInsertionPreview(targetGraph, node.id)
          stopEdgeInsertionPreview = null
        }

        document.addEventListener('pointermove', moveHandler)
        document.addEventListener('pointerup', endHandler, { once: true })
        document.addEventListener('pointercancel', endHandler, { once: true })
        stopEdgeInsertionPreview = cleanup
      },
      0,
    )

    stopEdgeInsertionPreview = () => {
      if (registrationTimer) clearTimeout(registrationTimer)
      registrationTimer = null
      draggingGraph.container.style.transform = ''
      clearEdgeInsertionPreview(targetGraph, node.id)
      stopEdgeInsertionPreview = null
    }
  }

  function fitGroupsToLayout(): void {
    if (!session) return

    const { stencil, libraryWithBlock, contentAreas } = session
    for (const libraryName of libraryWithBlock.keys()) {
      const groupGraph = stencil.getManagedGroupGraph(libraryName)
      const contentArea = contentAreas.get(libraryName)
      if (!groupGraph || !contentArea) continue

      groupGraph.fitToContent({
        minWidth: session.stencilWidth,
        maxWidth: session.stencilWidth,
        gridWidth: 1,
        gridHeight: 1,
        padding: { bottom: stencil.options.stencilGraphPadding },
        contentArea,
      })
    }
  }

  // 创建并挂载 Stencil，返回是否成功
  async function create(
    container: HTMLElement,
    { blocks, libraries }: BlockResources,
  ): Promise<boolean> {
    const graph = useGraphStore.getState().graph
    if (!graph) return false
    const { betaGroupEnabled, hiddenStencilGroups, stencilDefaultExpand } =
      useConfigStore.getState()
    const libraryWithBlock = new Map(
      permissionService
        .filterAccessLibraries(libraries)
        .map((library) => [
          library.name.toUpperCase(),
          blocks
            .filter(
              (item) =>
                item.libraryId === library.id &&
                permissionService.canAccessBlock(item.type, item.libraryId),
            )
            .map((item) => item.block),
        ]),
    )

    // ── 测试：push 测试组（独立分组，不干扰后端数据） ──
    libraryWithBlock.set(TEST_GROUP_NAME, [SUBSYSTEM_TEST_BLOCK])
    libraryWithBlock.set('LAD CONTROL', [createLadderNode()])

    // 缓存库名和 Block 列表供外部读取
    loadedLibraryNames = Array.from(libraryWithBlock.keys())
    loadedLibraryWithBlocks = libraryWithBlock

    const stencilWidth = container.clientWidth
    const contentAreas = new Map<string, StencilContentArea>()
    const stencil = new ManagedStencil({
      target: graph,
      stencilGraphWidth: stencilWidth,
      stencilGraphHeight: 0,
      layout(model, group) {
        // 内部元素变化 如后期feat 用户新增Block
        // setKeyword → X6 内部 filter → layout 回调
        const content = this.container.querySelector<HTMLElement>(
          STENCIL_CONTENT_SELECTOR,
        )
        const areaWidth = layoutService.getLayoutAreaWidth(
          content ?? undefined,
          container.clientWidth,
        )
        const contentArea = layoutService.applyGridLayout(model, areaWidth)
        if (group) contentAreas.set(group.name, contentArea)
      },
      groups: Array.from(libraryWithBlock, ([name]) => ({
        name,
        title: name,
        collapsed: !stencilDefaultExpand,
      })),
      search(cell, keyword) {
        const labelText = layoutService.getOriginalLabel(cell)
        return commonService.isTextMatched(labelText, keyword, searchOptions)
      },
      placeholder: 'TO_BLOCK_NAME',
      stencilGraphPadding: STENCIL_GROUP_PADDING,
      notFoundText: 'NOT FOUND',
      // 拖拽预处理：增加节点阴影，调整宽高
      getDragNode(node, { draggingGraph, targetGraph }) {
        const res = node.clone()
        layoutService.restoreLabelPresentation(res, node)
        const hasLeftPort = res
          .getPorts()
          .some((port) => port.group?.toLowerCase().startsWith('in'))
        const leftPortOffset = hasLeftPort
          ? STENCIL_DRAG_LEFT_PORT_OFFSET * targetGraph.zoom()
          : 0
        draggingGraph.container.style.transform = leftPortOffset
          ? `translateX(${-leftPortOffset}px)`
          : ''
        interactiveService.prepareCatalogNodeForPlacement(res)
        // 拖拽预览隐藏模块名称，避免 foreignObject 被裁剪。
        res.attr('label/text', '')
        // // 更新port id 确保唯一性
        // res.getPorts().forEach((port) => {
        //   if (port.id) res.portProp(port.id, 'id', StringExt.uuid())
        // })
        startEdgeInsertionPreview(
          res,
          draggingGraph,
          targetGraph,
          leftPortOffset,
        )
        return res
      },
      getDropNode(draggingNode, { sourceNode, targetGraph }) {
        const res = draggingNode.clone()
        // 恢复拖拽时清空的 label
        res.attr('label/text', layoutService.getOriginalLabel(sourceNode))
        assignUniqueIOLabel(targetGraph, res)
        return res
      },
    })

    container.appendChild(stencil.container)
    const content = stencil.container.querySelector<HTMLElement>(
      STENCIL_CONTENT_SELECTOR,
    )!

    // 加载全部分组节点（隐藏组通过 display:none 控制）
    for (const [libraryName, blockList] of libraryWithBlock) {
      stencil.load(
        blockList.map(interactiveService.createCatalogNode),
        libraryName,
      )
    }
    const disposeTooltip = createStencilTooltip(
      stencil,
      Array.from(libraryWithBlock.keys()),
      layoutService.getOriginalLabel,
    )

    // 初始隐藏已配置的分组以及默认关闭的 Beta 分组
    for (const libraryName of libraryWithBlock.keys()) {
      const isHidden =
        libraryName === TEST_GROUP_NAME
          ? !betaGroupEnabled
          : hiddenStencilGroups.includes(libraryName)
      if (!isHidden) continue
      const groupElem = container.querySelector<HTMLElement>(
        `[data-name="${libraryName}"]`,
      )
      if (groupElem) groupElem.style.display = 'none'
    }

    // ── 所有 per-session 的 observer / debounce 在此创建，统一在 session.dispose() 中卸载 ──
    const syncContainerWidth = debounce(() => {
      if (session?.stencil !== stencil) return
      const nextWidth = container.clientWidth
      if (
        nextWidth < MIN_RESIZABLE_WIDTH ||
        nextWidth === session.stencilWidth
      ) {
        return
      }
      resize(nextWidth)
    }, 300)

    // ResizeObserver 监听容器宽度变化
    const containerResizeObserver = new ResizeObserver(syncContainerWidth)
    containerResizeObserver.observe(container)

    const keepSearchGroupExpanded = ({ name }: { name: string }) => {
      if (prevViewMode !== 'results') return

      // X6 在 group:collapse 事件触发后才写入 collapsed class，下一微任务再恢复展开。
      queueMicrotask(() => {
        if (session?.stencil === stencil && prevViewMode === 'results') {
          stencil.expandGroup(name)
        }
      })
    }
    stencil.on('group:collapse', keepSearchGroupExpanded)

    session = {
      container,
      stencil,
      libraryWithBlock,
      stencilWidth: container.clientWidth,
      content,
      contentAreas,
      dispose() {
        stencil.off('group:collapse', keepSearchGroupExpanded)
        disposeTooltip?.()
        stopEdgeInsertionPreview?.()
        syncContainerWidth.cancel()
        containerResizeObserver.disconnect()
        stencil.dispose()
        container.replaceChildren()
      },
    }
    fitGroupsToLayout()
    if (document.fonts.status === 'loading') {
      void document.fonts.ready.then(() => {
        if (session?.stencil === stencil) resize(container.clientWidth)
      })
    }

    // 配置变化时自动同步（subscribeWithSelector 自动过滤无关字段）
    const unsubExpand = useConfigStore.subscribe(
      (state) => state.stencilDefaultExpand,
      () => syncStencilDefaultExpand(),
    )
    const unsubHidden = useConfigStore.subscribe(
      (state) => state.hiddenStencilGroups,
      () => syncHiddenGroups(),
    )
    const unsubBetaGroup = useConfigStore.subscribe(
      (state) => state.betaGroupEnabled,
      () => syncHiddenGroups(),
    )
    const unsubLabelAppearance = useConfigStore.subscribe(
      ({ moduleLabelGap, moduleLabelSize }) => [
        moduleLabelGap,
        moduleLabelSize,
      ],
      () => {
        if (session?.stencil === stencil) resize(session.stencilWidth)
      },
      { equalityFn: shallow },
    )
    // session dispose 时取消订阅
    const origDispose = session.dispose
    session.dispose = () => {
      unsubExpand()
      unsubHidden()
      unsubBetaGroup()
      unsubLabelAppearance()
      origDispose()
    }

    return true
  }

  function dispose(): void {
    session?.dispose()
    session = null
    savedLibraryGroupStates = null
    prevViewMode = 'library'
  }

  function syncSearchKeyword(
    keyword: string,
    viewMode: 'library' | 'results',
  ): void {
    const enteringSearch = prevViewMode === 'library' && viewMode === 'results'
    const leavingSearch = prevViewMode === 'results' && viewMode === 'library'
    prevViewMode = viewMode

    currentKeyword =
      viewMode === 'results' ? keyword.trim() || '空串默认全搜确保返回404' : ''

    if (session) {
      if (
        enteringSearch ||
        (viewMode === 'results' && !savedLibraryGroupStates)
      ) {
        // 进入搜索模式：保存当前各分组折叠状态
        savedLibraryGroupStates = new Map(
          Array.from(session.libraryWithBlock.keys()).map((name) => [
            name,
            session!.stencil.isGroupCollapsed(name),
          ]),
        )
      }

      session.stencil.setKeyword(currentKeyword)

      if (viewMode === 'results') {
        // 匹配结果不使用标准库的折叠状态，分组始终展开
        session.stencil.expandGroups()
      } else if (leavingSearch && savedLibraryGroupStates) {
        // 离开搜索模式：清除过滤后再恢复标准库保存的折叠状态
        for (const [name, collapsed] of savedLibraryGroupStates) {
          if (collapsed) {
            session.stencil.collapseGroup(name)
          } else {
            session.stencil.expandGroup(name)
          }
        }
        savedLibraryGroupStates = null
      }
    }

    fitGroupsToLayout()
  }
  /**
   * @description Stencil 宽度更新 重排 group
   * @param newWidth
   */
  function resize(newWidth: number): void {
    if (!session || !session.libraryWithBlock.size) return
    // 更新宽度
    session.stencilWidth = newWidth
    const areaWidth = layoutService.getLayoutAreaWidth(
      session.content,
      newWidth,
    )
    const { stencil, libraryWithBlock } = session

    // 有搜索词时：layout 由 setKeyword → X6 filter → layout 回调完成
    if (currentKeyword) {
      stencil.setKeyword(currentKeyword)
      fitGroupsToLayout()
      return
    }

    // 对每个库分组图直接调整尺寸和节点布局
    for (const libraryName of libraryWithBlock.keys()) {
      const groupGraph = stencil.getManagedGroupGraph(libraryName)
      if (!groupGraph) continue

      const contentArea = layoutService.applyGridLayout(
        groupGraph.model,
        areaWidth,
      )
      session.contentAreas.set(libraryName, contentArea)
    }
    fitGroupsToLayout()
  }

  function collapseAll(): void {
    session?.stencil.collapseGroups()
  }

  function expandAll(): void {
    session?.stencil.expandGroups()
  }

  function onCollapsedChange(collapsed: boolean): void {
    if (!session) return
    if (!collapsed && session.libraryWithBlock.size) {
      resize(session.container.clientWidth)
    }
  }

  function configSearchOptions(nextOptions: Partial<TextMatchOptions>): void {
    searchOptions = { ...searchOptions, ...nextOptions }
  }

  function getLibraryNames(): string[] {
    return loadedLibraryNames.filter((name) => name !== TEST_GROUP_NAME)
  }

  function syncStencilDefaultExpand(): void {
    if (!session) return
    const { stencilDefaultExpand } = useConfigStore.getState()
    if (savedLibraryGroupStates) {
      for (const name of savedLibraryGroupStates.keys()) {
        savedLibraryGroupStates.set(name, !stencilDefaultExpand)
      }
      return
    }

    if (stencilDefaultExpand) {
      session.stencil.expandGroups()
    } else {
      session.stencil.collapseGroups()
    }
  }

  function syncHiddenGroups(): void {
    if (!session) return

    const { betaGroupEnabled, hiddenStencilGroups } = useConfigStore.getState()

    for (const libraryName of session.libraryWithBlock.keys()) {
      const isHidden =
        libraryName === TEST_GROUP_NAME
          ? !betaGroupEnabled
          : hiddenStencilGroups.includes(libraryName)
      const groupElem = session.container.querySelector<HTMLElement>(
        `[data-name="${libraryName}"]`,
      )
      if (groupElem) {
        groupElem.style.display = isHidden ? 'none' : ''
      }
    }
  }

  return {
    create,
    dispose,
    resize,
    collapseAll,
    expandAll,
    onCollapsedChange,
    configSearchOptions,
    syncSearchKeyword,
    syncHiddenGroups,
    syncStencilDefaultExpand,
    getLibraryNames,
  }
}

const getLibraryNames = () =>
  loadedLibraryNames.filter((name) => name !== TEST_GROUP_NAME)
const getLibraryWithBlocks = () => {
  if (useConfigStore.getState().betaGroupEnabled) {
    return loadedLibraryWithBlocks
  }
  return new Map(
    Array.from(loadedLibraryWithBlocks).filter(
      ([name]) => name !== TEST_GROUP_NAME,
    ),
  )
}

/** 切换当前已挂载的 Stencil Group；未挂载时不执行。 */

export { createStencilService, getLibraryNames, getLibraryWithBlocks }

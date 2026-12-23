import { SearchOutlined } from '@ant-design/icons'
import { Button, ConfigProvider, Input, Tabs, Tooltip } from 'antd'
import { ChevronsDownUp, ChevronsUpDown } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { createStencilService } from '@/lib/stencil'
import { useGraphStore } from '@/store/graphStore'
import type { BlockResources } from '@/lib/client/blocks'
import type { TextMatchOptions } from '@/lib/services/commonService'
import './StencilPanel.css'

// type ----------------------------------------------------
interface SearchRuleItem {
  key: keyof TextMatchOptions
  label: string
  text: string
}
type ActionsProps = {
  collapseAll: () => void
  expandAll: () => void
}
type SearchBarProps = {
  keyword: string
  searchOptions: TextMatchOptions
  viewMode: 'library' | 'results'
  setViewMode: (mode: 'library' | 'results') => void
  toggleRule: (ruleKey: keyof TextMatchOptions) => void
  updateKeyword: (keyword: string) => void
}
type StencilController = {
  actions: ActionsProps
  search: SearchBarProps
  stencilContainerRef: React.RefObject<HTMLDivElement | null>
}
type StencilLoadProps = {
  blockResources: BlockResources
  onReady: () => void
  onLoadError: (error: unknown) => void
}

// 模块常量 ----------------------------------------------------
const SEARCH_OPTIONS: TextMatchOptions = {
  regex: false,
  caseSensitive: false,
  wholeWord: false,
}
const SEARCH_RULE_ITEMS: SearchRuleItem[] = [
  { key: 'caseSensitive', label: '匹配大小写', text: 'Aa' },
  { key: 'wholeWord', label: '全字匹配', text: 'ab' },
  { key: 'regex', label: '正则匹配', text: '.*' },
]
const stencilService = createStencilService()

// hooks ------------------------------------------------------
function usePanelController({
  blockResources,
  onReady,
  onLoadError,
}: StencilLoadProps): StencilController {
  const graph = useGraphStore((s) => s.graph)
  const stencilContainerRef = useRef<HTMLDivElement>(null)
  // 用户搜索词
  const [keyword, setKeyword] = useState('')
  // 当前的搜索视图模式，library 是显示库分组，results 是显示搜索结果
  const [viewMode, setViewModeState] = useState<'library' | 'results'>(
    'library',
  )
  // 搜索选项，如是否启用正则、大小写匹配和全字匹配
  const [searchOptions, setSearchOptions] =
    useState<TextMatchOptions>(SEARCH_OPTIONS)

  const syncSearchState = useEffectEvent(() => {
    stencilService.configSearchOptions(searchOptions)
    stencilService.syncSearchKeyword(keyword, viewMode)
  })
  const notifyReady = useEffectEvent(onReady)
  const notifyLoadError = useEffectEvent(onLoadError)
  /**
   * 挂载Effect，创建Stencil实例并在组件卸载时销毁实例
   */
  useEffect(() => {
    const container = stencilContainerRef.current
    if (!graph || !container) return
    const lifecycle = new AbortController()

    const initStencil = async () => {
      try {
        const created = await stencilService.create(container, blockResources)
        if (lifecycle.signal.aborted) return
        if (!created) throw new Error('模块库初始化失败')
        syncSearchState()
        notifyReady()
      } catch (error) {
        if (!lifecycle.signal.aborted) notifyLoadError(error)
      }
    }
    void initStencil()

    return () => {
      lifecycle.abort()
      stencilService.dispose()
    }
  }, [blockResources, graph])

  useEffect(() => {
    const container = stencilContainerRef.current
    if (!container) return

    const finishCollapse = (event: TransitionEvent) => {
      if (event.propertyName !== 'height') return
      const group = event.target
      if (
        !(group instanceof HTMLElement) ||
        !group.classList.contains('x6-widget-stencil-group') ||
        !group.classList.contains('is-collapsing')
      )
        return

      group.classList.remove('is-collapsing')
    }

    const observer = new MutationObserver((records) => {
      records.forEach((record) => {
        const group = record.target
        if (
          !(group instanceof HTMLElement) ||
          !group.classList.contains('x6-widget-stencil-group')
        )
          return

        const wasCollapsed =
          record.oldValue?.split(/\s+/).includes('collapsed') ?? false
        if (
          !wasCollapsed &&
          group.classList.contains('collapsed') &&
          !group.classList.contains('is-collapsing')
        ) {
          group.classList.add('is-collapsing')
        } else if (
          !group.classList.contains('collapsed') &&
          group.classList.contains('is-collapsing')
        ) {
          group.classList.remove('is-collapsing')
        }
      })
    })

    observer.observe(container, {
      attributes: true,
      attributeFilter: ['class'],
      attributeOldValue: true,
      subtree: true,
    })
    container.addEventListener('transitionend', finishCollapse)
    container.addEventListener('transitioncancel', finishCollapse)

    return () => {
      observer.disconnect()
      container.removeEventListener('transitionend', finishCollapse)
      container.removeEventListener('transitioncancel', finishCollapse)
    }
  }, [])

  /**
   * SearchBar 相关的 Effect
   */
  useEffect(() => {
    syncSearchState()
  }, [keyword, searchOptions, viewMode])

  // 更新搜索词和视图模式的函数，自动切换模式
  function updateKeyword(nextKeyword: string) {
    setKeyword(nextKeyword)
    setViewModeState(nextKeyword.trim() ? 'results' : 'library')
  }

  function toggleRule(ruleKey: keyof TextMatchOptions) {
    setSearchOptions((value) => ({
      ...value,
      [ruleKey]: !value[ruleKey],
    }))
  }

  return {
    actions: {
      collapseAll: () => stencilService.collapseAll(),
      expandAll: () => stencilService.expandAll(),
    },
    search: {
      keyword,
      searchOptions,
      toggleRule,
      setViewMode: setViewModeState,
      updateKeyword,
      viewMode,
    },
    stencilContainerRef,
  }
}

// UI ---------------------------------------------------------
function StencilLayout(props: StencilLoadProps) {
  const { actions, search, stencilContainerRef } = usePanelController(props)
  //TODO 参考百度贴吧的 hover悬浮效果，增加用户交互体验
  return (
    // 左侧面板禁用波纹 按需使用
    <ConfigProvider wave={{ disabled: true }}>
      <div className="stencil-wrapper">
        <Actions {...actions} />
        <SearchBar {...search} />
        <div ref={stencilContainerRef} className="stencil-mount"></div>
      </div>
    </ConfigProvider>
  )
}

// Stencil actions 组件，包含展开和折叠分组按钮
function Actions({ collapseAll, expandAll }: ActionsProps) {
  return (
    <div className="stencil-actions">
      <Tooltip title="展开分组" mouseEnterDelay={0.2} placement="bottom">
        <Button
          size="small"
          className="stencil-icon-btn"
          aria-label="展开分组"
          icon={<ChevronsUpDown size={17} aria-hidden />}
          onClick={expandAll}
        />
      </Tooltip>
      <Tooltip title="折叠分组" mouseEnterDelay={0.2} placement="bottom">
        <Button
          size="small"
          className="stencil-icon-btn"
          aria-label="折叠分组"
          icon={<ChevronsDownUp size={17} aria-hidden />}
          onClick={collapseAll}
        />
      </Tooltip>
    </div>
  )
}

// Stencil 搜索组件，包含搜索输入和搜索规则设置
function SearchBar(props: SearchBarProps) {
  const {
    keyword,
    searchOptions,
    toggleRule,
    updateKeyword,
    setViewMode,
    viewMode,
  } = props
  const searchKeyword = keyword.trim()

  return (
    <div className="stencil-search-shell">
      <div className="stencil-search-row">
        <Input
          size="small"
          className="stencil-search-input"
          placeholder="BLK_NAME"
          value={keyword}
          onChange={(event) => updateKeyword(event.target.value)}
          prefix={<SearchOutlined className="stencil-search-icon" />}
          suffix={
            <div className="stencil-search-rules">
              {SEARCH_RULE_ITEMS.map((item) => (
                <Tooltip
                  key={item.key}
                  title={item.label}
                  mouseEnterDelay={0.3}
                >
                  <Button
                    type="text"
                    size="small"
                    className="stencil-search-rule-trigger"
                    data-active={searchOptions[item.key]}
                    aria-label={item.label}
                    aria-pressed={searchOptions[item.key]}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => toggleRule(item.key)}
                  >
                    <span data-rule={item.key}>{item.text}</span>
                  </Button>
                </Tooltip>
              ))}
            </div>
          }
        />
      </div>
      <Tabs
        type="card"
        size="small"
        animated
        tabBarGutter={0.3}
        activeKey={viewMode}
        onChange={(key) => setViewMode(key as 'library' | 'results')}
        className="stencil-search-nav"
        items={[
          { key: 'library', label: '标准库' },
          {
            key: 'results',
            label: `匹配结果:${searchKeyword}`,
          },
        ]}
      />
    </div>
  )
}

export { StencilLayout }

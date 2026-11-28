import {
  closestCenter,
  DndContext,
  PointerSensor,
  useSensor,
} from '@dnd-kit/core'
import {
  horizontalListSortingStrategy,
  SortableContext,
  useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Button, Dropdown, Tabs, Tag, Tooltip, Typography } from 'antd'
import { ArrowBigLeft, ArrowBigRight, ArrowBigUp } from 'lucide-react'
import {
  cloneElement,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from 'react'
import { useShallow } from 'zustand/shallow'
import { useSubGraphStore } from '@/store/subGraphStore'
import { useSubSystemTabStore } from '@/store/subSystemTabStore'
import { VirtualKeyboard } from './VirtualKeyboard'
import type { DragEndEvent } from '@dnd-kit/core'
import type { TabsProps } from 'antd'
import './SubsystemTabBar.css'

type TabBarLayout = 'navigation' | 'keyboard' | 'name-only'

function horizontalInsets(style: CSSStyleDeclaration) {
  return (
    parseFloat(style.paddingInlineStart) +
    parseFloat(style.paddingInlineEnd) +
    parseFloat(style.borderInlineStartWidth) +
    parseFloat(style.borderInlineEndWidth)
  )
}

interface DraggableTabPaneProps extends React.HTMLAttributes<HTMLDivElement> {
  'data-node-key': string
  canClose: boolean
  onClose: (key: string) => void
  onCloseOthers: (key: string) => void
}

function DraggableTabNode({
  className,
  canClose,
  onClose,
  onCloseOthers,
  ...props
}: Readonly<DraggableTabPaneProps>) {
  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({ id: props['data-node-key'] })

  const style: CSSProperties = {
    ...props.style,
    transform: CSS.Translate.toString(transform),
    transition,
    cursor: 'move',
  }

  const tabNode = cloneElement(
    props.children as ReactElement,
    {
      ref: setNodeRef,
      style,
      ...attributes,
      ...listeners,
    } as Record<string, unknown>,
  )

  return (
    <Dropdown
      trigger={['contextMenu']}
      menu={{
        items: [
          { key: 'close', label: '关闭选项卡', disabled: !canClose },
          {
            key: 'close-others',
            label: '关闭其他选项卡',
            disabled: !canClose,
          },
        ],
        onClick: ({ key }) => {
          if (key === 'close') onClose(props['data-node-key'])
          if (key === 'close-others') onCloseOthers(props['data-node-key'])
        },
      }}
    >
      {tabNode}
    </Dropdown>
  )
}

function SubsystemTabBar() {
  const { tabs, activeKey } = useSubSystemTabStore(
    useShallow((s) => ({
      tabs: s.tabs,
      activeKey: s.activeKey,
    })),
  )
  const { rootId, subGraphsData, modelName, isDirty } = useSubGraphStore(
    useShallow((s) => ({
      rootId: s.rootId,
      subGraphsData: s.subGraphs,
      modelName: s.modelName,
      isDirty: s.isDirty,
    })),
  )
  const goBack = useSubSystemTabStore((s) => s.goBack)
  const goForward = useSubSystemTabStore((s) => s.goForward)
  const goUp = useSubSystemTabStore((s) => s.goUp)
  const setActiveTab = useSubSystemTabStore((s) => s.setActiveTab)
  const closeTab = useSubSystemTabStore((s) => s.closeTab)
  const closeOtherTabs = useSubSystemTabStore((s) => s.closeOtherTabs)
  const reorderTabs = useSubSystemTabStore((s) => s.reorderTabs)

  const sensor = useSensor(PointerSensor, {
    activationConstraint: { distance: 10 },
  })
  const tabBarRef = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<TabBarLayout>('navigation')

  useLayoutEffect(() => {
    const tabBar = tabBarRef.current
    const navigation = tabBar?.querySelector('.subsystem-tab-bar__navigation')
    const actions = tabBar?.querySelector('.subsystem-tab-bar__model-name')
    const keyboard = actions?.querySelector('.subsystem-tab-bar__keyboard')
    const name = actions?.querySelector('.subsystem-tab-bar__name-text')
    const tag = name?.parentElement
    if (!tabBar || !navigation || !actions || !keyboard || !name || !tag) return

    const fitControls = () => {
      const actionsStyle = getComputedStyle(actions)
      const nameWidth =
        name.scrollWidth + horizontalInsets(getComputedStyle(tag))
      const nameSpace = horizontalInsets(actionsStyle) + nameWidth
      const keyboardSpace =
        nameSpace +
        keyboard.getBoundingClientRect().width +
        parseFloat(actionsStyle.columnGap)
      const navigationSpace =
        keyboardSpace + navigation.getBoundingClientRect().width
      const width = tabBar.getBoundingClientRect().width

      if (width >= navigationSpace) setLayout('navigation')
      else if (width >= keyboardSpace) setLayout('keyboard')
      else setLayout('name-only')
    }

    fitControls()
    const observer = new ResizeObserver(fitControls)
    observer.observe(tabBar)
    observer.observe(name)
    return () => observer.disconnect()
  }, [modelName, isDirty])

  const activeTab = tabs.find((t) => t.key === activeKey)
  const canGoBack = !!activeTab && activeTab.historyIndex > 0
  const canGoForward =
    !!activeTab && activeTab.historyIndex < activeTab.history.length - 1
  const canGoUp =
    !!activeTab && !!subGraphsData[activeTab.currentSubGraphId]?.parentId

  const tabItems: NonNullable<TabsProps['items']> = tabs.map((tab) => ({
    key: tab.key,
    label:
      tab.currentSubGraphId === rootId
        ? 'root'
        : (subGraphsData[tab.currentSubGraphId]?.name ?? tab.currentSubGraphId),
    children: null,
    closable: tabs.length > 1,
  }))

  function onDragEnd({ active, over }: DragEndEvent) {
    if (active.id !== over?.id) {
      reorderTabs(active.id as string, over?.id as string)
    }
  }

  function onEdit(
    targetKey: React.MouseEvent | React.KeyboardEvent | string,
    action: 'add' | 'remove',
  ) {
    if (action === 'remove') closeTab(targetKey as string)
  }

  return (
    <div ref={tabBarRef} className="subsystem-tab-bar" data-layout={layout}>
      <div className="subsystem-tab-bar__main">
        <div className="subsystem-tab-bar__navigation">
          <Tooltip title="回退">
            <Button
              type="text"
              icon={
                <ArrowBigLeft fill="currentColor" size={24} strokeWidth={1} />
              }
              disabled={!canGoBack}
              onClick={goBack}
            />
          </Tooltip>
          <Tooltip title="前进">
            <Button
              type="text"
              icon={
                <ArrowBigRight fill="currentColor" size={24} strokeWidth={1} />
              }
              disabled={!canGoForward}
              onClick={goForward}
            />
          </Tooltip>
          <Tooltip title="返回上一级图层">
            <Button
              type="text"
              icon={
                <ArrowBigUp fill="currentColor" size={24} strokeWidth={1} />
              }
              disabled={!canGoUp}
              onClick={goUp}
            />
          </Tooltip>
        </div>
        <div className="subsystem-tab-bar__tabs">
          <Tabs
            className="subsystem-tabs"
            type="editable-card"
            size="small"
            hideAdd
            activeKey={activeKey}
            onChange={(key) => setActiveTab(key)}
            onEdit={onEdit}
            items={tabItems}
            renderTabBar={(tabBarProps, DefaultTabBar) => (
              <DndContext
                sensors={[sensor]}
                onDragEnd={onDragEnd}
                collisionDetection={closestCenter}
              >
                <SortableContext
                  items={tabs.map((i) => i.key)}
                  strategy={horizontalListSortingStrategy}
                >
                  <DefaultTabBar {...tabBarProps}>
                    {(node) => (
                      <DraggableTabNode
                        {...(node as React.ReactElement<DraggableTabPaneProps>)
                          .props}
                        key={node.key}
                        canClose={tabs.length > 1}
                        onClose={closeTab}
                        onCloseOthers={closeOtherTabs}
                      >
                        {node}
                      </DraggableTabNode>
                    )}
                  </DefaultTabBar>
                </SortableContext>
              </DndContext>
            )}
          />
        </div>
      </div>
      {/* 项目名区域 */}
      <div className="subsystem-tab-bar__model-name">
        <VirtualKeyboard />
        <Tag color={isDirty ? 'orange' : 'green'} variant="outlined">
          <Typography.Text className="subsystem-tab-bar__name-text">
            {isDirty ? ' *' : ''}
            {modelName}
          </Typography.Text>
        </Tag>
      </div>
    </div>
  )
}

export { SubsystemTabBar }

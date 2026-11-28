import { Button, Tabs } from 'antd'
import { XIcon } from 'lucide-react'
import { useShallow } from 'zustand/shallow'
import { useBottomPanelStore } from '@/store/bottomPanelStore'
import { HierarchyPanel } from './HierarchyPanel'
import { SearchPanel } from './SearchPanel'
import { SignalAnalysisPanel } from './SignalAnalysisPanel'
import type { BottomPanelId } from '@/store/bottomPanelStore'
import type { ReactNode } from 'react'

const PANEL_REGISTRY: Record<
  BottomPanelId,
  { label: string; content: ReactNode }
> = {
  search: { label: '搜索', content: <SearchPanel /> },
  hierarchy: { label: '系统层级', content: <HierarchyPanel /> },
  'signal-analysis': { label: '信号分析', content: <SignalAnalysisPanel /> },
}

function BottomPanel() {
  const { openTabs, activeTab, visible } = useBottomPanelStore(
    useShallow((state) => ({
      openTabs: state.openTabs,
      activeTab: state.activeTab,
      visible: state.visible,
    })),
  )
  const setActiveTab = useBottomPanelStore((state) => state.setActiveTab)
  const closePanel = useBottomPanelStore((state) => state.closePanel)

  if (!visible || !activeTab) return null

  return (
    <Tabs
      activeKey={activeTab}
      className="bottom-panel"
      size="small"
      destroyOnHidden
      tabBarGutter={12}
      onChange={(panelId) => setActiveTab(panelId as BottomPanelId)}
      items={openTabs.map((panelId) => ({
        key: panelId,
        label: PANEL_REGISTRY[panelId].label,
        children: PANEL_REGISTRY[panelId].content,
      }))}
      tabBarExtraContent={
        <Button
          type="text"
          size="small"
          aria-label="关闭底部面板"
          onClick={closePanel}
          icon={<XIcon size={14} />}
        />
      }
    />
  )
}

export { BottomPanel }

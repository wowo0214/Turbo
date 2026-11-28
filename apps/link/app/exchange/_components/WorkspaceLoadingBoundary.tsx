import { Spin } from 'antd'
import type { GraphLoadingStage } from '@/hooks/useGraphViewport'
import type { ReactNode } from 'react'

export function WorkspaceLoadingBoundary({
  stage,
  children,
  showInitializingStage = true,
}: {
  stage: GraphLoadingStage
  children: ReactNode
  showInitializingStage?: boolean
}) {
  const ready = stage === 'ready'
  return (
    <div
      className="workspace-loading-boundary"
      data-workspace-stage={stage}
      aria-busy={!ready}
    >
      <div className="workspace-loading-content" inert={!ready}>
        {children}
      </div>
      {showInitializingStage && stage === 'initializing' && (
        <div
          className="workspace-loading-stage"
          role="status"
          aria-label="正在初始化工作区"
        >
          <Spin percent="auto" />
        </div>
      )}
    </div>
  )
}

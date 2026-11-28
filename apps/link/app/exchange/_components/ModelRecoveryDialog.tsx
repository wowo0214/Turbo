import { Alert, Button, Modal, Tag } from 'antd'
import { Clock3, File, Save, Server, TriangleAlert } from 'lucide-react'
import type { ModelAutosaveInfo } from '@/lib/model-autosave'
import './model-recovery.css'

function formatSavedTime(value: string | number | null | undefined) {
  if (value == null) return '未记录'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleString('zh-CN')
}

function relativeSavedTime(savedAt: number | null) {
  if (savedAt == null) return '未记录'
  const seconds = Math.max(0, Math.floor((Date.now() - savedAt) / 1000))
  if (seconds < 60) return '刚刚'
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`
  return formatSavedTime(savedAt)
}

export function ModelRecoveryDialog({
  open,
  autosave,
  lastUpdate,
  onChoose,
}: {
  open: boolean
  autosave: ModelAutosaveInfo
  lastUpdate?: string
  onChoose: (source: 'database' | 'autosave' | 'discard') => void
}) {
  const olderBase = lastUpdate !== autosave.baseRevision
  return (
    <Modal
      open={open}
      title={
        <span className="model-recovery-title">
          <TriangleAlert />
          恢复本地草稿
        </span>
      }
      width={600}
      centered
      footer={null}
      closable={false}
      mask={{ closable: false }}
      keyboard={false}
      className="model-recovery"
    >
      <Alert
        showIcon
        type="warning"
        title={olderBase ? '草稿基于较早的数据库版本' : '发现未保存的本地草稿'}
        description={
          olderBase
            ? '数据库版本已有更新。恢复草稿后，请核对内容再保存。'
            : '请选择恢复草稿，或继续使用数据库版本。'
        }
      />
      <div className="model-recovery-options">
        <section className="model-recovery-option">
          <Server className="model-recovery-hero" aria-hidden="true" />
          <h3>数据库版本</h3>
          <div className="model-recovery-details">
            <div className="model-recovery-detail">
              <Clock3 aria-hidden="true" />
              <div>
                <span>上次保存：</span>
                <strong>{formatSavedTime(lastUpdate)}</strong>
              </div>
            </div>
            <div className="model-recovery-detail">
              <File aria-hidden="true" />
              <div>
                <span>版本：</span>
                <Tag color="blue">稳定</Tag>
              </div>
            </div>
          </div>
          <Button
            block
            type="primary"
            icon={<Server size={14} />}
            onClick={() => onChoose('database')}
          >
            加载数据库版本
          </Button>
        </section>
        <section className="model-recovery-option model-recovery-option-autosave">
          <Save className="model-recovery-hero" aria-hidden="true" />
          <h3>本地草稿</h3>
          <div className="model-recovery-details">
            <div className="model-recovery-detail">
              <Clock3 aria-hidden="true" />
              <div>
                <span>已自动保存：</span>
                <strong
                  className="model-recovery-time"
                  title={formatSavedTime(autosave.savedAt)}
                >
                  {relativeSavedTime(autosave.savedAt)}
                </strong>
                <small>{formatSavedTime(autosave.savedAt)}</small>
              </div>
            </div>
            <div className="model-recovery-detail">
              <File aria-hidden="true" />
              <div>
                <span>大小：</span>
                <strong>{(autosave.sizeBytes / 1024).toFixed(1)} KB</strong>
              </div>
            </div>
            <div className="model-recovery-detail">
              <i className="model-recovery-dot" />
              <Tag color="orange">可能包含未保存的更改</Tag>
            </div>
          </div>
          <Button
            block
            icon={<Save size={14} />}
            onClick={() => onChoose('autosave')}
          >
            恢复本地草稿
          </Button>
        </section>
      </div>
      <Button
        block
        type="text"
        danger
        className="model-recovery-discard"
        onClick={() => onChoose('discard')}
      >
        放弃自动保存并加载数据库版本
      </Button>
    </Modal>
  )
}

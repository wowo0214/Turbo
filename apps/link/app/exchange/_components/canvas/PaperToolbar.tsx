import {
  ArrowLeftOutlined,
  BuildOutlined,
  CheckCircleOutlined,
  CloudDownloadOutlined,
  FolderOutlined,
  PlayCircleOutlined,
  SaveOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import {
  App as AntdApp,
  Button,
  Divider,
  Dropdown,
  Modal,
  Popover,
  Progress,
  Space,
  Tooltip,
} from 'antd'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { COMPILE_MODEL_EVENT, SAVE_MODEL_EVENT } from '@/assets/constant'
import { startCompilation } from '@/lib/client/compilation'
import { saveModel } from '@/lib/client/diagram-models'
import { downloadLinkModel, downloadLinkTheme } from '@/lib/client/link-file'
import { startSimulation } from '@/lib/client/simulation'
import { createCommonService } from '@/lib/common'
import { captureCommittedGraph } from '@/lib/graph/committed-graph'
import { buildGraphModelDTO } from '@/lib/graph/subsystem'
import { getActiveModelDraft } from '@/lib/model-autosave'
import { useNcslabContextStore } from '@/lib/ncslab-context'
import { getModelExportName } from '@/lib/utils'
import { useConfigStore } from '@/store/configStore'
import { useGraphStore } from '@/store/graphStore'
import { useInterpreterStore } from '@/store/interpreterStore'
import { useSimulationStore } from '@/store/simulationStore'
import { saveEntryGraphModel, useSubGraphStore } from '@/store/subGraphStore'
import type { Graph } from '@antv/x6'

const commonService = createCommonService()
const primaryModifierKey = commonService.getPrimaryModifierKey()
const primaryModifierLabel = primaryModifierKey === 'metaKey' ? '⌘' : 'Ctrl+'

function getUserId(userId: number | string | undefined): number {
  if (userId == null || (typeof userId === 'string' && !userId.trim()))
    throw new Error('缺少有效的 userId')
  const numericUserId = Number(userId)
  if (!Number.isInteger(numericUserId)) throw new Error('缺少有效的 userId')
  return numericUserId
}

function isCurrentGraph(graph: Graph) {
  return useGraphStore.getState().graph === graph && !graph.disposed
}

function PaperToolbar({
  modelId,
  canPersist,
  onModelSaved,
  onReturn,
}: {
  modelId?: number | string
  canPersist: boolean
  onModelSaved: () => void
  onReturn: () => void
}) {
  const { message } = AntdApp.useApp()
  const graph = useGraphStore((s) => s.graph)
  const syncGraph = useSubGraphStore((s) => s.syncGraph)
  const isDirty = useSubGraphStore((s) => s.isDirty)
  const modelName = useSubGraphStore((s) => s.modelName)
  const ncslabContext = useNcslabContextStore((state) => state.context)
  const [saving, setSaving] = useState(false)
  const saveInFlight = useRef(false)
  const compileInFlight = useRef(false)
  const [returnDialogOpen, setReturnDialogOpen] = useState(false)
  const [compiling, setCompiling] = useState(false)
  const [compilationPercent, setCompilationPercent] = useState(0)

  const isSimulating = useSimulationStore((state) => state.isRunning)
  const simulationPercent = useSimulationStore(
    (state) => state.progress?.percent ?? 0,
  )
  const canSave = canPersist && !!graph && modelId != null && isDirty && !saving
  const numericModelId = Number(modelId)
  const hasCompileModelId = modelId != null && Number.isInteger(numericModelId)

  async function handleSave() {
    const draft = getActiveModelDraft()
    if (
      !canPersist ||
      saveInFlight.current ||
      !graph ||
      modelId == null ||
      draft?.modelId !== modelId
    )
      return false
    const currentGraphJson = captureCommittedGraph(graph)
    const store = useSubGraphStore.getState()
    store.syncGraph(currentGraphJson)
    store.recomputeDirty()
    if (!useSubGraphStore.getState().isDirty) return false
    if (useConfigStore.getState().printDtoEnabled) {
      console.log(JSON.stringify(currentGraphJson, null, 2))
    }
    const submitted = {
      graphModel: store.exportEntryGraphModel(),
      config: structuredClone(useInterpreterStore.getState().config),
    }
    const finishSave = draft.beginSave(submitted)
    saveInFlight.current = true
    setSaving(true)
    try {
      const revision = await saveModel({ modelId, ...submitted })
      onModelSaved()
      const stillEditing = getActiveModelDraft() === draft
      if (stillEditing) {
        syncGraph(captureCommittedGraph(graph))
        store.markSaved(submitted)
      }
      try {
        draft.saved(revision, submitted)
      } catch (error) {
        if (stillEditing) {
          message.warning(
            `模型已保存，但本地草稿更新失败：${error instanceof Error ? error.message : String(error)}`,
          )
        }
      }
      if (stillEditing) message.success('模型保存成功')
      return stillEditing
    } catch (error) {
      if (getActiveModelDraft() === draft) {
        message.error(error instanceof Error ? error.message : '模型保存失败')
      }
      return false
    } finally {
      finishSave()
      saveInFlight.current = false
      setSaving(false)
    }
  }

  function handleReturn() {
    if (saving || !graph) return
    syncGraph(captureCommittedGraph(graph))
    useSubGraphStore.getState().recomputeDirty()
    if (useSubGraphStore.getState().isDirty) setReturnDialogOpen(true)
    else onReturn()
  }

  function discardAndReturn() {
    if (saving) return
    try {
      if (canPersist) getActiveModelDraft()?.discard()
      setReturnDialogOpen(false)
      onReturn()
    } catch (error) {
      message.error(
        `无法清除本地草稿：${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  async function saveAndReturn() {
    if (!(await handleSave())) return
    if (useSubGraphStore.getState().isDirty) {
      message.info('保存期间产生了新的修改，请再次保存后返回')
      return
    }
    setReturnDialogOpen(false)
    onReturn()
  }

  function handleExportModel(includeTheme = false) {
    if (!graph) return
    const graphModel = saveEntryGraphModel(graph)
    const config = useInterpreterStore.getState().config
    downloadLinkModel(
      getModelExportName(modelName),
      { graphModel, config },
      includeTheme,
    )
  }

  async function handleRun() {
    if (!graph || useSimulationStore.getState().isRunning) return
    const simulation = useSimulationStore.getState()
    const runConfig = structuredClone(useInterpreterStore.getState().config)
    simulation.setRunning(true)
    try {
      syncGraph(captureCommittedGraph(graph))
      const model = await buildGraphModelDTO({
        userId: getUserId(ncslabContext?.user.id),
      })
      if (!isCurrentGraph(graph)) return
      if (useConfigStore.getState().printDtoEnabled) {
        console.log(JSON.stringify(model, null, 2))
      }
      await startSimulation({
        model,
        onProgress: (progress) => {
          if (isCurrentGraph(graph)) simulation.setProgress(progress)
        },
        onResults: (results) => {
          if (isCurrentGraph(graph)) simulation.setResults(results, runConfig)
        },
      })
      if (isCurrentGraph(graph)) message.success('运行完成')
    } catch (error) {
      if (!isCurrentGraph(graph)) return
      const text = error instanceof Error ? error.message : String(error)
      simulation.setError(text)
      message.error(text)
    } finally {
      if (isCurrentGraph(graph)) simulation.setRunning(false)
    }
  }

  async function handleCompile() {
    if (!graph || compileInFlight.current || compiling || !hasCompileModelId)
      return
    compileInFlight.current = true
    setCompiling(true)
    setCompilationPercent(0)
    syncGraph(captureCommittedGraph(graph))
    try {
      const model = await buildGraphModelDTO({
        purpose: 'compilation',
        userId: getUserId(ncslabContext?.user.id),
        modelId: numericModelId,
      })
      if (!isCurrentGraph(graph)) return
      if (useConfigStore.getState().printDtoEnabled) {
        console.log(JSON.stringify(model, null, 2))
      }
      await startCompilation({
        model,
        onProgress: ({ percent }) => {
          if (isCurrentGraph(graph)) setCompilationPercent(percent)
        },
        onWarning: (warning, blocks) => {
          if (!isCurrentGraph(graph)) return
          message.warning(
            blocks?.length ? `${warning}（${blocks.join(' → ')}）` : warning,
          )
        },
      })
      if (isCurrentGraph(graph)) message.success('编译完成')
    } catch (error) {
      if (isCurrentGraph(graph))
        message.error(error instanceof Error ? error.message : String(error))
    } finally {
      compileInFlight.current = false
      if (isCurrentGraph(graph)) setCompiling(false)
    }
  }

  const saveFromShortcut = useEffectEvent(() => void handleSave())
  const compileFromShortcut = useEffectEvent(() => void handleCompile())
  useEffect(() => {
    if (!graph) return
    const save = () => saveFromShortcut()
    const compile = () => compileFromShortcut()
    if (canPersist) graph.on(SAVE_MODEL_EVENT, save)
    graph.on(COMPILE_MODEL_EVENT, compile)
    return () => {
      if (canPersist) graph.off(SAVE_MODEL_EVENT, save)
      graph.off(COMPILE_MODEL_EVENT, compile)
    }
  }, [canPersist, graph])

  return (
    <>
      <Space size={12} align="center">
        <Space size={8} align="center">
          <Button
            size="small"
            icon={<ArrowLeftOutlined />}
            disabled={saving}
            onClick={handleReturn}
          >
            返回
          </Button>

          <Dropdown
            trigger={['click']}
            menu={{
              items: [
                canPersist
                  ? {
                      key: 'save',
                      icon: <SaveOutlined />,
                      label: `保存 (${primaryModifierLabel}S)`,
                      disabled: !canSave,
                      onClick: () => void handleSave(),
                    }
                  : null,
                {
                  key: 'export-model',
                  label: '导出模型',
                  disabled: !graph,
                  onClick: () => handleExportModel(),
                },
                {
                  key: 'export-theme',
                  label: '导出主题',
                  onClick: downloadLinkTheme,
                },
                {
                  key: 'export-model-and-theme',
                  label: '导出模型和主题',
                  disabled: !graph,
                  onClick: () => handleExportModel(true),
                },
              ],
            }}
          >
            <Button size="small" loading={saving} icon={<FolderOutlined />}>
              文件
            </Button>
          </Dropdown>
        </Space>

        <Divider orientation="vertical" />

        <Space size={8} align="center">
          <Tooltip title="仿真" mouseEnterDelay={0.3}>
            <Button size="small" icon={<ThunderboltOutlined />} disabled>
              仿真
            </Button>
          </Tooltip>

          <Popover
            open={isSimulating}
            trigger={[]}
            placement="bottom"
            title="仿真进度"
            styles={{ content: { width: 200 } }}
            content={
              <Progress
                aria-label="仿真进度"
                percent={simulationPercent}
                status="active"
              />
            }
          >
            <Button
              size="small"
              color="green"
              variant="outlined"
              icon={<PlayCircleOutlined />}
              loading={isSimulating}
              onClick={() => void handleRun()}
            >
              运行
            </Button>
          </Popover>
        </Space>

        <Divider orientation="vertical" />

        <Space size={8} align="center">
          <Tooltip
            title={`编译 (${primaryModifierLabel}B)`}
            mouseEnterDelay={0.3}
          >
            <Button
              size="small"
              aria-keyshortcuts={
                primaryModifierKey === 'metaKey' ? 'Meta+B' : 'Control+B'
              }
              icon={<BuildOutlined />}
              loading={compiling}
              disabled={!graph || !hasCompileModelId}
              onClick={() => void handleCompile()}
            >
              {compiling ? `编译 ${compilationPercent}%` : '编译'}
            </Button>
          </Tooltip>

          <Tooltip title="下载到目标设备" mouseEnterDelay={0.3}>
            <Button size="small" disabled icon={<CloudDownloadOutlined />}>
              下载到目标设备
            </Button>
          </Tooltip>

          <Tooltip title="验证模型" mouseEnterDelay={0.3}>
            <Button size="small" disabled icon={<CheckCircleOutlined />}>
              验证模型
            </Button>
          </Tooltip>
        </Space>
      </Space>

      <Modal
        open={returnDialogOpen}
        title="未保存的更改"
        onCancel={() => {
          if (!saving) setReturnDialogOpen(false)
        }}
        closable={!saving}
        mask={{ closable: !saving }}
        footer={[
          <Button
            key="cancel"
            disabled={saving}
            onClick={() => setReturnDialogOpen(false)}
          >
            取消
          </Button>,
          <Button
            key="discard"
            danger
            disabled={saving}
            onClick={discardAndReturn}
          >
            放弃更改
          </Button>,
          canPersist ? (
            <Button
              key="save"
              type="primary"
              loading={saving}
              disabled={!canSave}
              onClick={() => void saveAndReturn()}
            >
              保存
            </Button>
          ) : (
            <Button
              key="export"
              type="primary"
              onClick={() => handleExportModel()}
            >
              保存模型
            </Button>
          ),
        ]}
      >
        {canPersist
          ? '您有未保存的更改。您想要做什么？'
          : '更改仅保留在当前画布，返回前可以导出模型。'}
      </Modal>
    </>
  )
}

export { PaperToolbar }

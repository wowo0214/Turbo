import {
  ArrowLeftOutlined,
  BuildOutlined,
  CheckCircleOutlined,
  CloudDownloadOutlined,
  FolderOutlined,
  PlayCircleOutlined,
  SaveOutlined,
} from '@ant-design/icons'
import {
  App as AntdApp,
  Button,
  Divider,
  Dropdown,
  Input,
  Modal,
  Popover,
  Progress,
  Space,
  Tooltip,
} from 'antd'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { z } from 'zod'
import { COMPILE_MODEL_EVENT, SAVE_MODEL_EVENT } from '@/assets/constant'
import { startCompilation } from '@/lib/client/compilation'
import { createDiagramModel, saveModel } from '@/lib/client/diagram-models'
import { startSimulation } from '@/lib/client/simulation'
import { captureCommittedGraph } from '@/lib/graph/edge/committed-graph'
import { pageTool, registerPageTools } from '@/lib/mcp/register'
import { getActiveModelDraft } from '@/lib/model/autosave'
import { downloadLinkModel, downloadLinkTheme } from '@/lib/model/file'
import { createCommonService } from '@/lib/services/commonService'
import { getModelExportName } from '@/lib/utils'
import { useConfigStore } from '@/store/configStore'
import { useGraphStore } from '@/store/graphStore'
import { useInterpreterStore } from '@/store/interpreterStore'
import { useNcslabContextStore } from '@/store/ncslabContextStore'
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

function checkToolbarToolTarget({
  expected,
  modelId,
  graph,
  saveInFlight,
}: {
  expected: number | string
  modelId: number | string | undefined
  graph: Graph | null | undefined
  saveInFlight: boolean
}) {
  if (
    expected !== modelId ||
    !graph ||
    graph.disposed ||
    graph.container.closest('[inert]') ||
    !graph.container.closest('[data-workspace-stage="ready"]') ||
    document
      .querySelector('[role="dialog"][aria-modal="true"]')
      ?.checkVisibility()
  )
    throw new Error('EDITOR_INACTIVE')
  if (graph.model.hasActiveBatch()) throw new Error('EDITOR_BUSY')
  if (saveInFlight) throw new Error('SAVE_BUSY')
}

async function runToolbarSimulation({
  graph,
  userId,
  signal,
  message,
}: {
  graph: Graph
  userId: number | string | undefined
  signal: AbortSignal
  message: {
    success: (content: string) => void
    error: (content: string) => void
  }
}) {
  const simulation = useSimulationStore.getState()
  if (simulation.isRunning || simulation.solverStatus !== 'connected') return
  const runConfig = structuredClone(useInterpreterStore.getState().config)
  simulation.clearLadderSnapshots()
  simulation.setRunning(true)
  try {
    useSubGraphStore.getState().syncGraph(captureCommittedGraph(graph))
    const model = commonService.buildGraphModelDTO({
      userId: getUserId(userId),
    })
    if (signal.aborted || !isCurrentGraph(graph)) return
    if (useConfigStore.getState().printDtoEnabled) {
      console.log(JSON.stringify(model, null, 2))
    }
    await startSimulation({
      model,
      signal,
      onProgress: (progress) => {
        if (!signal.aborted && isCurrentGraph(graph))
          simulation.setProgress(progress)
      },
      onResults: (results) => {
        if (!signal.aborted && isCurrentGraph(graph))
          simulation.setResults(results, runConfig)
      },
      onLadderUpdate: (update) => {
        if (!signal.aborted && isCurrentGraph(graph))
          simulation.setLadderUpdate(update)
      },
    })
    if (!signal.aborted && isCurrentGraph(graph)) message.success('运行完成')
  } catch (error) {
    if (signal.aborted || !isCurrentGraph(graph)) return
    const text = error instanceof Error ? error.message : String(error)
    simulation.setError(text)
    message.error(text)
  } finally {
    if (isCurrentGraph(graph)) simulation.setRunning(false)
  }
}

async function runToolbarCompilation({
  graph,
  userId,
  modelId,
  signal,
  message,
  onPercent,
}: {
  graph: Graph
  userId: number | string | undefined
  modelId: number
  signal: AbortSignal
  message: {
    success: (content: string) => void
    warning: (content: string) => void
    error: (content: string) => void
  }
  onPercent: (percent: number) => void
}) {
  useSubGraphStore.getState().syncGraph(captureCommittedGraph(graph))
  try {
    const model = commonService.buildGraphModelDTO({
      purpose: 'compilation',
      userId: getUserId(userId),
      modelId,
    })
    if (signal.aborted || !isCurrentGraph(graph)) return
    if (useConfigStore.getState().printDtoEnabled) {
      console.log(JSON.stringify(model, null, 2))
    }
    await startCompilation({
      model,
      signal,
      onProgress: ({ percent }) => {
        if (signal.aborted || !isCurrentGraph(graph)) return
        useSimulationStore.getState().setSolverStatus('connected')
        onPercent(percent)
      },
      onWarning: (warning, blocks) => {
        if (signal.aborted || !isCurrentGraph(graph)) return
        message.warning(
          blocks?.length ? `${warning}（${blocks.join(' → ')}）` : warning,
        )
      },
    })
    if (!signal.aborted && isCurrentGraph(graph)) message.success('编译完成')
  } catch (error) {
    if (signal.aborted || !isCurrentGraph(graph)) return
    const text = error instanceof Error ? error.message : String(error)
    if (text.includes('无法连接') || text.includes('意外关闭')) {
      useSimulationStore.getState().setSolverStatus('disconnected')
    }
    message.error(text)
  }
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
  const runAbortRef = useRef<AbortController | null>(null)
  const compileAbortRef = useRef<AbortController | null>(null)
  const [returnDialogOpen, setReturnDialogOpen] = useState(false)
  const [saveAsOpen, setSaveAsOpen] = useState(false)
  const [saveAsName, setSaveAsName] = useState('')
  const [saveAsReturnAfter, setSaveAsReturnAfter] = useState(false)
  const [compiling, setCompiling] = useState(false)
  const [compilationPercent, setCompilationPercent] = useState(0)

  const isSimulating = useSimulationStore((state) => state.isRunning)
  const solverStatus = useSimulationStore((state) => state.solverStatus)
  const solverReady = solverStatus === 'connected'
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
      return {
        status: 'error' as const,
        error: saveInFlight.current ? 'SAVE_BUSY' : 'EDITOR_INACTIVE',
      }
    const currentGraphJson = captureCommittedGraph(graph)
    const store = useSubGraphStore.getState()
    store.syncGraph(currentGraphJson)
    store.recomputeDirty()
    if (!useSubGraphStore.getState().isDirty)
      return { status: 'unchanged' as const, stillEditing: true }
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
      const revision = await saveModel({
        modelId,
        ...submitted,
        expectedRevision: draft.databaseRevision,
      })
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
      return { status: 'saved' as const, revision, stillEditing }
    } catch (error) {
      if (getActiveModelDraft() === draft) {
        message.error(error instanceof Error ? error.message : '模型保存失败')
      }
      return {
        status: 'error' as const,
        error: error instanceof Error ? error.message : String(error),
      }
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

  function checkToolTarget(expected: number | string) {
    checkToolbarToolTarget({
      expected,
      modelId,
      graph,
      saveInFlight: saveInFlight.current,
    })
  }
  const returnFromTool = useEffectEvent((expected: number | string) => {
    checkToolTarget(expected)
    const store = useSubGraphStore.getState()
    store.syncGraph(captureCommittedGraph(graph!))
    store.recomputeDirty()
    if (store.isDirty)
      return { error: 'UNSAVED_CHANGES', modelId, returnedToDirectory: false }
    onReturn()
    return { modelId, returnedToDirectory: true }
  })
  const saveFromTool = useEffectEvent(
    async (expected: number | string, returnToDirectory: boolean) => {
      checkToolTarget(expected)
      const saved = await handleSave()
      if (saved.status === 'error') throw new Error(saved.error)
      const dirty = saved.stillEditing
        ? useSubGraphStore.getState().isDirty
        : null
      const returnedToDirectory = returnToDirectory && dirty === false
      if (returnedToDirectory) onReturn()
      return {
        status: saved.status,
        modelId,
        revision: saved.revision,
        dirty,
        returnedToDirectory,
      }
    },
  )
  useEffect(() => {
    if (!graph || modelId == null) return
    const tools = [
      pageTool(
        'link_return_to_directory',
        '从当前模型返回目录。有未保存的改动时返回 UNSAVED_CHANGES 并保留画布。',
        z.strictObject({ modelId: z.union([z.number(), z.string()]) }),
        false,
        ({ modelId }) => returnFromTool(modelId),
      ),
    ]
    if (canPersist)
      tools.push(
        pageTool(
          'link_save_model',
          '保存当前模型。status 为 saved 或 unchanged；写入成功返回 revision。仅当请求返回且画布干净时返回目录，以 returnedToDirectory 为准。dirty 为 null 表示编辑器已切换。',
          z.strictObject({
            modelId: z.union([z.number(), z.string()]),
            returnToDirectory: z.boolean().optional(),
          }),
          false,
          ({ modelId, returnToDirectory }) =>
            saveFromTool(modelId, returnToDirectory ?? false),
        ),
      )
    return registerPageTools(tools)
  }, [canPersist, graph, modelId])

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
    const saved = await handleSave()
    if (saved.status === 'error' || !saved.stillEditing) return
    if (useSubGraphStore.getState().isDirty) {
      message.info('保存期间产生了新的修改，请再次保存后返回')
      return
    }
    setReturnDialogOpen(false)
    onReturn()
  }

  async function handleExportModel(includeTheme = false) {
    if (!graph) return
    try {
      const graphModel = saveEntryGraphModel(graph)
      const config = useInterpreterStore.getState().config
      await downloadLinkModel(
        getModelExportName(modelName),
        { graphModel, config },
        includeTheme,
      )
    } catch (error) {
      message.error(error instanceof Error ? error.message : '模型导出失败')
    }
  }

  function openSaveAsModal(returnAfter: boolean) {
    if (!graph || saving) return
    setSaveAsName(`${(modelName || 'model').trim()}_copy`)
    setSaveAsReturnAfter(returnAfter)
    setReturnDialogOpen(false)
    setSaveAsOpen(true)
  }

  async function handleSaveAsPrivate() {
    if (!graph || saveInFlight.current) return
    const trimmedName = saveAsName.trim()
    if (!trimmedName) {
      message.warning('请输入模型名称')
      return
    }

    const currentGraphJson = captureCommittedGraph(graph)
    const store = useSubGraphStore.getState()
    store.syncGraph(currentGraphJson)
    const submitted = {
      graphModel: store.exportEntryGraphModel(),
      config: structuredClone(useInterpreterStore.getState().config),
    }

    saveInFlight.current = true
    setSaving(true)
    try {
      await createDiagramModel({
        modelName: trimmedName,
        description: '',
        ...submitted,
      })
      onModelSaved()
      if (!isCurrentGraph(graph)) return
      syncGraph(captureCommittedGraph(graph))
      store.markSaved(submitted)
      setSaveAsOpen(false)
      message.success('已保存为私有模型')
      if (saveAsReturnAfter) onReturn()
    } catch (error) {
      message.error(
        error instanceof Error ? error.message : '保存为私有模型失败',
      )
    } finally {
      saveInFlight.current = false
      setSaving(false)
    }
  }

  useEffect(() => {
    return () => {
      runAbortRef.current?.abort()
      runAbortRef.current = null
      compileAbortRef.current?.abort()
      compileAbortRef.current = null
    }
  }, [graph])

  async function handleRun() {
    if (!graph) return
    const simulation = useSimulationStore.getState()
    if (simulation.isRunning || simulation.solverStatus !== 'connected') return
    runAbortRef.current?.abort()
    const controller = new AbortController()
    runAbortRef.current = controller
    try {
      await runToolbarSimulation({
        graph,
        userId: ncslabContext?.user.id,
        signal: controller.signal,
        message,
      })
    } finally {
      if (runAbortRef.current === controller) runAbortRef.current = null
    }
  }

  async function handleCompile() {
    if (
      !graph ||
      compileInFlight.current ||
      compiling ||
      !hasCompileModelId ||
      useSimulationStore.getState().solverStatus !== 'connected'
    )
      return
    compileAbortRef.current?.abort()
    const controller = new AbortController()
    compileAbortRef.current = controller
    compileInFlight.current = true
    setCompiling(true)
    setCompilationPercent(0)
    try {
      await runToolbarCompilation({
        graph,
        userId: ncslabContext?.user.id,
        modelId: numericModelId,
        signal: controller.signal,
        message,
        onPercent: setCompilationPercent,
      })
    } finally {
      if (compileAbortRef.current === controller) compileAbortRef.current = null
      compileInFlight.current = false
      if (isCurrentGraph(graph)) setCompiling(false)
    }
  }

  const saveFromShortcut = useEffectEvent(() => {
    if (canPersist) void handleSave()
    else openSaveAsModal(false)
  })
  const compileFromShortcut = useEffectEvent(() => void handleCompile())
  useEffect(() => {
    if (!graph) return
    const save = () => saveFromShortcut()
    const compile = () => compileFromShortcut()
    graph.on(SAVE_MODEL_EVENT, save)
    graph.on(COMPILE_MODEL_EVENT, compile)
    return () => {
      graph.off(SAVE_MODEL_EVENT, save)
      graph.off(COMPILE_MODEL_EVENT, compile)
    }
  }, [graph])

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
                {
                  key: 'save',
                  icon: <SaveOutlined />,
                  label: canPersist
                    ? `保存 (${primaryModifierLabel}S)`
                    : `保存为私有模型 (${primaryModifierLabel}S)`,
                  disabled: canPersist ? !canSave : !graph || saving,
                  onClick: () => {
                    if (canPersist) void handleSave()
                    else openSaveAsModal(false)
                  },
                },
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
          <Tooltip
            title={
              solverReady ? `编译 (${primaryModifierLabel}B)` : '求解器未连接'
            }
            mouseEnterDelay={0.3}
          >
            <Button
              size="small"
              aria-keyshortcuts={
                primaryModifierKey === 'metaKey' ? 'Meta+B' : 'Control+B'
              }
              icon={<BuildOutlined />}
              loading={compiling}
              disabled={!graph || !hasCompileModelId || !solverReady}
              onClick={() => void handleCompile()}
            >
              {compiling ? `编译 ${compilationPercent}%` : '编译'}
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
            <Tooltip
              title={solverReady ? undefined : '求解器未连接'}
              mouseEnterDelay={0.3}
            >
              <Button
                size="small"
                color="green"
                variant="outlined"
                icon={<PlayCircleOutlined />}
                loading={isSimulating}
                disabled={!graph || !solverReady}
                onClick={() => void handleRun()}
              >
                运行
              </Button>
            </Tooltip>
          </Popover>
        </Space>

        <Divider orientation="vertical" />

        <Space size={8} align="center">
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
              key="save-as-private"
              type="primary"
              loading={saving}
              onClick={() => openSaveAsModal(true)}
            >
              保存为私有模型
            </Button>
          ),
        ]}
      >
        {canPersist
          ? '您有未保存的更改。您想要做什么？'
          : '公共模型不可直接修改，您可以将当前画布保存为私有模型，或放弃更改返回。'}
      </Modal>

      <Modal
        open={saveAsOpen}
        title="保存为私有模型"
        okText="保存"
        cancelText="取消"
        confirmLoading={saving}
        closable={!saving}
        mask={{ closable: !saving }}
        onCancel={() => {
          if (!saving) setSaveAsOpen(false)
        }}
        onOk={() => void handleSaveAsPrivate()}
      >
        <div className="flex flex-col gap-2 py-1">
          <span className="text-xs text-muted-foreground">
            将当前画布上的最新修改保存为您的私有模型：
          </span>
          <Input
            value={saveAsName}
            maxLength={100}
            autoFocus
            placeholder="请输入私有模型名称"
            disabled={saving}
            onChange={(event) => setSaveAsName(event.target.value)}
            onPressEnter={() => void handleSaveAsPrivate()}
          />
        </div>
      </Modal>
    </>
  )
}

export {
  checkToolbarToolTarget,
  PaperToolbar,
  runToolbarCompilation,
  runToolbarSimulation,
}

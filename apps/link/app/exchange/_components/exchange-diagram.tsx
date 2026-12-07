import {
  ArrowUpOutlined,
  CloudTwoTone,
  DeleteOutlined,
  EditOutlined,
  PlayCircleOutlined,
  UploadOutlined,
} from '@ant-design/icons'
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Empty,
  Form,
  Input,
  message,
  Modal,
  Space,
  Table,
  Tooltip,
  Upload,
} from 'antd'
import { useEffect, useEffectEvent, useState } from 'react'
import { z } from 'zod'
import { ROOT_GRAPH_ID } from '@/assets/constant'
import { loadBlockCatalog } from '@/lib/client/blocks'
import {
  createDiagramModel,
  deleteDiagramModel,
  DiagramModelRequestError,
  listDiagramModels,
  getDiagramModel,
  saveModel,
  shareDiagramModel,
  unshareDiagramModel,
  updateDiagramModel,
} from '@/lib/client/diagram-models'
import {
  getImportedModelName,
  parseImportedLinkModel,
  parseImportedLinkTheme,
  readLinkFile,
} from '@/lib/client/link-file'
import { pageTool, registerPageTools } from '@/lib/mcp/register'
import { getModelRecovery, pendingModelSave } from '@/lib/model-autosave'
import { upgradeModelCatalog } from '@/lib/model-file/upgrade-model'
import { useNcslabContextStore } from '@/lib/ncslab-context'
import { useConfigStore } from '@/store/configStore'
import { DEFAULT_INTERPRETER_CONFIG } from '@/store/interpreterStore'
import { WorkspaceLoadingBoundary } from './WorkspaceLoadingBoundary'
import type { LinkFile } from '@/lib/client/link-file'
import type {
  DiagramModelSummary,
  EntryGraphModel,
} from '@/lib/schemas/graph-model'
import type { TableColumnsType } from 'antd'

type ModelFormValues = { modelName: string; description: string }
type DialogState =
  | { type: 'create' }
  | { type: 'update'; model: DiagramModelSummary }
  | null
const ICON_STYLE = { fontSize: 20 }
type LinkFileImport = {
  file: LinkFile
  modelName: string
  importModel: boolean
  applyTheme: boolean
}
const sameId = (a: number | string, b: number | string) =>
  String(a) === String(b)
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : '请求失败，请稍后重试'

function compareRecentlyUpdated(
  a: DiagramModelSummary,
  b: DiagramModelSummary,
) {
  return b.lastUpdate.localeCompare(a.lastUpdate) || Number(b.id) - Number(a.id)
}

function formatLastUpdate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function createEmptyGraphModel(catalogVersion: number): EntryGraphModel {
  return {
    catalogVersion,
    currentGraphId: ROOT_GRAPH_ID,
    rootId: ROOT_GRAPH_ID,
    hideAutomaticModuleNames: true,
    subGraphs: {
      [ROOT_GRAPH_ID]: {
        id: ROOT_GRAPH_ID,
        name: ROOT_GRAPH_ID,
        deep: 0,
        parentId: null,
        childrenIds: [],
        graphJson: { cells: [] },
      },
    },
  }
}

async function createEmptyModel(modelName: string, description: string) {
  const catalog = await loadBlockCatalog()
  return createDiagramModel({
    modelName,
    description,
    graphModel: createEmptyGraphModel(catalog.version),
    config: DEFAULT_INTERPRETER_CONFIG,
  })
}

function ExchangeDiagram({
  active,
  openingKey,
  catalogFailure,
  directoryVersion,
  onReload,
  onOpenModel,
}: {
  active: boolean
  openingKey: string | null
  catalogFailure: {
    message: string
    onRetry: () => void
    onCancel: () => void
  } | null
  directoryVersion: number
  onReload: () => void
  onOpenModel: (id: DiagramModelSummary['id'], openingKey: string) => void
}) {
  const [openTooltipKey, setOpenTooltipKey] = useState<string | null>(null)
  const runtimeContext = useNcslabContextStore((state) => state.context)
  const contextError = useNcslabContextStore((state) => state.error)
  const [messageApi, messageHolder] = message.useMessage()
  const [form] = Form.useForm<ModelFormValues>()
  const [publicModels, setPublicModels] = useState<DiagramModelSummary[]>([])
  const [upgradeCatalogVersion, setUpgradeCatalogVersion] = useState<number>()
  const [privateModels, setPrivateModels] = useState<DiagramModelSummary[]>([])
  const [loadedListKey, setLoadedListKey] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<{
    listKey: string
    message: string
  } | null>(null)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [dialogLoading, setDialogLoading] = useState(false)
  const [linkImport, setLinkImport] = useState<LinkFileImport | null>(null)
  const [readingFile, setReadingFile] = useState(false)
  const [importingFile, setImportingFile] = useState(false)
  const currentUser = runtimeContext?.user
  const userId = currentUser?.id
  const isAdmin = currentUser?.isAdmin === true
  const listKey = `${userId}:${directoryVersion}`
  const hasLoaded = loadedListKey === listKey
  const currentLoadError =
    loadError?.listKey === listKey ? loadError.message : null
  const exchangeReady = hasLoaded || currentLoadError != null

  const openFromTool = useEffectEvent((id: DiagramModelSummary['id']) =>
    onOpenModel(id, String(id)),
  )
  useEffect(() => {
    if (
      !active ||
      !hasLoaded ||
      userId == null ||
      dialog ||
      linkImport ||
      openingKey
    )
      return
    return registerPageTools([
      pageTool(
        'link_list_models',
        '读取当前账号的公共及私有模型目录。',
        z.strictObject({}),
        true,
        listDiagramModels,
      ),
      pageTool(
        'link_create_model',
        '创建新的私有空白模型并打开。重名时返回错误。',
        z.strictObject({
          name: z.string().trim().min(1).max(100),
          description: z.string().max(500).optional(),
        }),
        false,
        async ({ name, description }, signal) => {
          const model = await createEmptyModel(name, description ?? '')
          if (!signal?.aborted) {
            setPrivateModels((items) =>
              [...items, model].sort(compareRecentlyUpdated),
            )
            openFromTool(model.id)
          }
          return { modelId: model.id, modelName: model.modelName }
        },
      ),
      pageTool(
        'link_open_model',
        '按模型 ID 打开目录内的模型。',
        z.strictObject({ modelId: z.number().int().positive() }),
        false,
        ({ modelId }) => {
          openFromTool(modelId)
          return { modelId }
        },
      ),
    ])
  }, [active, hasLoaded, userId, dialog, linkImport, openingKey])

  useEffect(() => {
    if (userId == null) return
    let cancelled = false
    const fetchModels = async () => {
      try {
        const result = await listDiagramModels()
        if (cancelled) return
        setUpgradeCatalogVersion(result.upgradeCatalogVersion)
        setPublicModels(result.publicModels)
        setPrivateModels(result.privateModels)
        setLoadedListKey(listKey)
        setLoadError(null)
      } catch (error) {
        if (cancelled) return
        setPublicModels([])
        setPrivateModels([])
        setLoadError({ listKey, message: errorText(error) })
      }
    }
    void fetchModels()
    return () => {
      cancelled = true
    }
  }, [userId, listKey])

  const showCreate = () => {
    setDialog({ type: 'create' })
    form.setFieldsValue({
      modelName: `unnamed${Math.floor(100000 + Math.random() * 900000)}`,
      description: '',
    })
  }
  const showUpdate = (model: DiagramModelSummary) => {
    setDialog({ type: 'update', model })
    form.setFieldsValue({
      modelName: model.modelName,
      description: model.description ?? '',
    })
  }
  const closeDialog = () => {
    setDialog(null)
    form.resetFields()
  }
  const replaceModel = (updated: DiagramModelSummary) => {
    const syncList = (items: DiagramModelSummary[]) =>
      items.some((item) => sameId(item.id, updated.id))
        ? items
            .map((item) => (sameId(item.id, updated.id) ? updated : item))
            .sort(compareRecentlyUpdated)
        : items
    setPublicModels(syncList)
    setPrivateModels(syncList)
  }

  const submitDialog = async () => {
    if (!dialog) return
    let values: Awaited<ReturnType<typeof form.validateFields>>
    try {
      values = await form.validateFields()
    } catch {
      return
    }
    setDialogLoading(true)
    try {
      if (dialog.type === 'create') {
        const modelName = values.modelName.trim()
        const created = await createEmptyModel(
          modelName,
          values.description?.trim() ?? '',
        )
        setPrivateModels((items) =>
          [...items, created].sort(compareRecentlyUpdated),
        )
        messageApi.success('模型创建成功')
      } else {
        replaceModel(
          await updateDiagramModel(dialog.model.id, {
            modelName: values.modelName.trim(),
            description: values.description?.trim() ?? '',
          }),
        )
        messageApi.success('模型信息更新成功')
      }
      closeDialog()
    } catch (error) {
      if (error instanceof DiagramModelRequestError && error.status === 409) {
        messageApi.warning('模型名称已存在，请修改后重试')
        form.getFieldInstance('modelName')?.focus()
      } else messageApi.error(errorText(error))
    } finally {
      setDialogLoading(false)
    }
  }

  async function openLinkFile(file: File) {
    setReadingFile(true)
    try {
      let content: LinkFile
      if (/\.slx$/i.test(file.name)) {
        const { readSlxTemplate } = await import('@/lib/slx/read-template')
        const { model, warning } = await readSlxTemplate(file)
        content = { model }
        if (warning) messageApi.warning(warning)
      } else content = await readLinkFile(file)
      setLinkImport({
        file: content,
        modelName: getImportedModelName(file.name, 'theme' in content),
        importModel: 'model' in content,
        applyTheme: !('model' in content),
      })
    } catch (error) {
      messageApi.error(errorText(error))
    } finally {
      setReadingFile(false)
    }
  }

  async function submitLinkImport() {
    if (!linkImport || importingFile) return
    const modelName = linkImport.modelName.trim()
    let modelCreated = false
    setImportingFile(true)
    try {
      const model = linkImport.importModel
        ? await parseImportedLinkModel(linkImport.file.model)
        : undefined
      const importedTheme = linkImport.applyTheme
        ? parseImportedLinkTheme(linkImport.file.theme)
        : undefined
      if (model) {
        const created = await createDiagramModel({
          ...model,
          modelName,
          description: '',
        })
        setPrivateModels((items) =>
          [...items, created].sort(compareRecentlyUpdated),
        )
        modelCreated = true
      }
      if (importedTheme) useConfigStore.getState().setTheme(importedTheme)
      setLinkImport(null)
      messageApi.success(
        model
          ? importedTheme
            ? '模型已导入，主题已应用'
            : '模型已导入'
          : '主题已应用',
      )
    } catch (error) {
      if (modelCreated) {
        setLinkImport(null)
        messageApi.warning(`模型已导入，主题应用失败：${errorText(error)}`)
      } else if (
        error instanceof DiagramModelRequestError &&
        error.status === 409
      ) {
        messageApi.warning('模型名称已存在，请修改后重试')
      } else messageApi.error(errorText(error))
    } finally {
      setImportingFile(false)
    }
  }

  const shareModel = (model: DiagramModelSummary) =>
    Modal.confirm({
      title: `确认将模型“${model.modelName}”设为公开？`,
      content:
        '公开后将同步展示在公共算法模型列表，所有用户可见；如需撤销可随时取消共享。',
      okText: '分享',
      cancelText: '取消',
      async onOk() {
        try {
          const shared = await shareDiagramModel(model.id)
          setPrivateModels((items) =>
            items
              .map((item) => (sameId(item.id, shared.id) ? shared : item))
              .sort(compareRecentlyUpdated),
          )
          setPublicModels((items) =>
            [
              ...items.filter((item) => !sameId(item.id, shared.id)),
              shared,
            ].sort(compareRecentlyUpdated),
          )
          messageApi.success('模型已设为公开')
        } catch (error) {
          messageApi.error(errorText(error))
          throw error
        }
      },
    })

  const unshareModel = (model: DiagramModelSummary) =>
    Modal.confirm({
      title: `确认取消共享模型“${model.modelName}”？`,
      content: '取消共享后将从公共算法模型列表移除，仅模型拥有者可见。',
      okText: '取消共享',
      cancelText: '取消',
      okButtonProps: { danger: true },
      async onOk() {
        try {
          const unshared = await unshareDiagramModel(model.id)
          setPublicModels((items) =>
            items.filter((item) => !sameId(item.id, model.id)),
          )
          if (canManage(unshared)) {
            setPrivateModels((items) =>
              [
                ...items.filter((item) => !sameId(item.id, unshared.id)),
                unshared,
              ].sort(compareRecentlyUpdated),
            )
          }
          messageApi.success('已取消共享')
        } catch (error) {
          messageApi.error(errorText(error))
          throw error
        }
      },
    })

  const removeModel = (model: DiagramModelSummary) =>
    Modal.confirm({
      title: `确认删除模型“${model.modelName}”？`,
      content: '删除后无法恢复。',
      okText: '删除',
      cancelText: '取消',
      okButtonProps: { danger: true },
      async onOk() {
        try {
          await deleteDiagramModel(model.id)
          setPublicModels((items) =>
            items.filter((item) => !sameId(item.id, model.id)),
          )
          setPrivateModels((items) =>
            items.filter((item) => !sameId(item.id, model.id)),
          )
          messageApi.success('模型删除成功')
        } catch (error) {
          messageApi.error(errorText(error))
          throw error
        }
      },
    })

  const canManage = (model: DiagramModelSummary) =>
    currentUser != null && sameId(model.creatorId, currentUser.id)

  const upgradeableModels = privateModels.filter(
    (model) =>
      model.catalogVersion !== undefined &&
      upgradeCatalogVersion !== undefined &&
      model.catalogVersion < upgradeCatalogVersion &&
      canManage(model),
  )

  function reviewUpgrades() {
    if (userId == null || !upgradeCatalogVersion || !upgradeableModels.length)
      return
    Modal.confirm({
      title: `将 ${upgradeableModels.length} 个私有模型升级到模块库 v${upgradeCatalogVersion}？`,
      content: upgradeableModels.map((model) => model.modelName).join('、'),
      okText: '升级并保存',
      cancelText: '取消',
      async onOk() {
        const failed: string[] = []
        let upgraded = 0
        try {
          for (const model of upgradeableModels) {
            try {
              await pendingModelSave(userId, model.id)
              if (useNcslabContextStore.getState().context?.user.id !== userId)
                throw new Error('当前账号已切换')
              const detail = await getDiagramModel(model.id)
              if (detail.graphModel.catalogVersion === upgradeCatalogVersion)
                continue
              if (useNcslabContextStore.getState().context?.user.id !== userId)
                throw new Error('当前账号已切换')
              if (getModelRecovery(userId, detail))
                throw new Error('请先处理本地草稿')
              const graphModel = await upgradeModelCatalog(
                detail.graphModel,
                upgradeCatalogVersion,
                loadBlockCatalog,
              )
              if (useNcslabContextStore.getState().context?.user.id !== userId)
                throw new Error('当前账号已切换')
              await saveModel({
                modelId: model.id,
                graphModel,
                config: detail.config,
                expectedRevision: detail.lastUpdate,
              })
              upgraded++
            } catch (error) {
              failed.push(`${model.modelName}：${errorText(error)}`)
            }
          }
          onReload()
          if (failed.length)
            Modal.warning({
              title: `已升级 ${upgraded} 个模型，${failed.length} 个未完成`,
              content: (
                <ul>
                  {failed.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              ),
            })
          else
            void messageApi.success(
              `模型均已使用模块库 v${upgradeCatalogVersion}`,
            )
        } catch (error) {
          void messageApi.error(errorText(error))
          throw error
        }
      },
    })
  }

  const openDirectoryModel = (id: DiagramModelSummary['id'], key: string) => {
    if (openingKey != null) return
    setOpenTooltipKey(null)
    onOpenModel(id, key)
  }

  const openButton = (
    model: DiagramModelSummary,
    listType: 'public' | 'private',
  ) => {
    const tooltipKey = `${listType}:${model.id}`
    return (
      <Tooltip
        title="打开模型"
        open={active && openTooltipKey === tooltipKey && openingKey == null}
        onOpenChange={(open) => setOpenTooltipKey(open ? tooltipKey : null)}
      >
        <Button
          aria-label="打开模型"
          type="text"
          color="primary"
          variant="text"
          loading={openingKey === tooltipKey}
          icon={<PlayCircleOutlined style={ICON_STYLE} />}
          onClick={(event) => {
            event.stopPropagation()
            openDirectoryModel(model.id, tooltipKey)
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        />
      </Tooltip>
    )
  }

  const publicColumns: TableColumnsType<DiagramModelSummary> = [
    {
      title: '模型名',
      dataIndex: 'modelName',
      width: '20%',
      ellipsis: true,
    },
    {
      title: '描述',
      dataIndex: 'description',
      ellipsis: true,
      render: (description: string) => description.trim() || '—',
    },
    {
      title: '上次更新',
      dataIndex: 'lastUpdate',
      width: 300,
      render: formatLastUpdate,
      sorter: (a, b) => a.lastUpdate.localeCompare(b.lastUpdate),
    },
    {
      title: '操作',
      width: 160,
      render: (_, model) => (
        <Space size={0}>
          {openButton(model, 'public')}
          {isAdmin && (
            <Tooltip title="取消共享">
              <Button
                aria-label="取消共享模型"
                type="text"
                color="danger"
                variant="text"
                icon={
                  <CloudTwoTone
                    twoToneColor={['#ff4d4f', '#ffffff']}
                    style={ICON_STYLE}
                  />
                }
                onClick={(event) => {
                  event.stopPropagation()
                  unshareModel(model)
                }}
              />
            </Tooltip>
          )}
        </Space>
      ),
    },
  ]

  const privateColumns: TableColumnsType<DiagramModelSummary> = [
    {
      title: '模型名',
      dataIndex: 'modelName',
    },
    {
      title: '上次更新',
      dataIndex: 'lastUpdate',
      render: formatLastUpdate,
      sorter: (a, b) => a.lastUpdate.localeCompare(b.lastUpdate),
    },
    {
      title: (
        <div className="flex items-center justify-between">
          <span>模块库版本</span>
          <Tooltip title="一键升级">
            <span>
              <Button
                type="text"
                size="small"
                aria-label="一键升级"
                icon={<ArrowUpOutlined />}
                disabled={
                  !hasLoaded ||
                  !upgradeCatalogVersion ||
                  !upgradeableModels.length
                }
                onClick={reviewUpgrades}
              />
            </span>
          </Tooltip>
        </div>
      ),
      width: 175,
      render: (_, model) =>
        model.catalogVersion ? `v${model.catalogVersion}` : '—',
    },
    {
      title: '操作',
      width: 180,
      render: (_, model) => (
        <Space size={0}>
          {openButton(model, 'private')}
          {canManage(model) && (
            <Tooltip title="更新图表">
              <Button
                aria-label="重命名模型"
                type="text"
                color="primary"
                variant="text"
                icon={<EditOutlined style={ICON_STYLE} />}
                onClick={(event) => {
                  event.stopPropagation()
                  showUpdate(model)
                }}
              />
            </Tooltip>
          )}
          {isAdmin && (
            <Tooltip title={model.visibility === 'public' ? '已共享' : '分享'}>
              <Button
                aria-label={
                  model.visibility === 'public' ? '已共享' : '分享模型'
                }
                type="text"
                color="primary"
                variant="text"
                disabled={model.visibility === 'public'}
                icon={<CloudTwoTone style={ICON_STYLE} />}
                onClick={(event) => {
                  event.stopPropagation()
                  shareModel(model)
                }}
              />
            </Tooltip>
          )}
          {canManage(model) && (
            <Tooltip title="删除模型">
              <Button
                aria-label="删除模型"
                type="text"
                color="danger"
                variant="text"
                icon={<DeleteOutlined style={ICON_STYLE} />}
                onClick={(event) => {
                  event.stopPropagation()
                  removeModel(model)
                }}
              />
            </Tooltip>
          )}
        </Space>
      ),
    },
  ]

  if (!runtimeContext)
    return (
      <main
        className="h-full overflow-y-auto bg-[#f0f2f5] p-6"
        style={{ scrollbarGutter: 'stable' }}
      >
        {messageHolder}
        <Alert
          showIcon
          type="info"
          title="等待主应用上下文"
          description={contextError ?? '请由主应用发送当前用户信息。'}
        />
      </main>
    )

  return (
    <WorkspaceLoadingBoundary stage={exchangeReady ? 'ready' : 'initializing'}>
      <main
        className="h-full overflow-y-auto bg-[#f0f2f5] p-6"
        style={{ scrollbarGutter: 'stable' }}
      >
        {messageHolder}
        <h1 className="sr-only">算法模型目录</h1>
        <div className="flex flex-col gap-4">
          {currentLoadError && (
            <Alert
              showIcon
              type="error"
              title="模型目录加载失败"
              description={currentLoadError}
              action={<Button onClick={onReload}>重新加载</Button>}
            />
          )}
          {catalogFailure && (
            <Alert
              showIcon
              type="error"
              title="模块库加载失败"
              description={catalogFailure.message}
              action={
                <Space>
                  <Button onClick={catalogFailure.onRetry}>重试</Button>
                  <Button onClick={catalogFailure.onCancel}>取消打开</Button>
                </Space>
              }
            />
          )}
          <Card
            title={
              <h2 className="m-0 text-base font-semibold">公共算法模型</h2>
            }
            styles={{ body: { paddingTop: 12 } }}
          >
            <Table
              aria-label="公共算法模型"
              size="medium"
              rowClassName="font-normal"
              columns={publicColumns}
              tableLayout="fixed"
              scroll={{ x: 800 }}
              dataSource={hasLoaded ? publicModels : []}
              locale={{
                emptyText: hasLoaded ? (
                  <Empty description="暂无公共模型" />
                ) : (
                  <div role="status">
                    {currentLoadError ? '模型目录加载失败' : '正在加载模型…'}
                  </div>
                ),
              }}
              pagination={{
                pageSize: 5,
                showSizeChanger: false,
                placement: ['bottomEnd'],
              }}
              rowKey="id"
              onRow={(model) => ({
                onDoubleClick: () =>
                  openDirectoryModel(model.id, `public:${model.id}`),
              })}
            />
          </Card>
          <Card
            title={
              <h2 className="m-0 text-base font-semibold">私有算法模型</h2>
            }
            styles={{ body: { paddingTop: 12 } }}
          >
            <Space className="mb-3">
              <Button type="primary" onClick={showCreate}>
                创建新模型
              </Button>
              <Upload
                accept=".slx,.json"
                disabled={openingKey != null || readingFile}
                showUploadList={false}
                beforeUpload={(file) => {
                  if (/\.(slx|json)$/i.test(file.name)) void openLinkFile(file)
                  else messageApi.warning('请选择 .slx 或 .json 文件')
                  return Upload.LIST_IGNORE
                }}
              >
                <Button icon={<UploadOutlined />} loading={readingFile}>
                  上传文件
                </Button>
              </Upload>
            </Space>
            <Table
              aria-label="私有算法模型"
              size="medium"
              rowClassName="font-normal"
              columns={privateColumns}
              tableLayout="fixed"
              dataSource={hasLoaded ? privateModels : []}
              locale={{
                emptyText: hasLoaded ? (
                  <Empty description="暂无私有模型" />
                ) : (
                  <div role="status">
                    {currentLoadError ? '模型目录加载失败' : '正在加载模型…'}
                  </div>
                ),
              }}
              pagination={{
                pageSize: 5,
                showSizeChanger: false,
                placement: ['bottomEnd'],
              }}
              rowKey="id"
              onRow={(model) => ({ onDoubleClick: () => showUpdate(model) })}
            />
          </Card>
        </div>
        <Modal
          open={linkImport != null}
          title="导入 Link 文件"
          confirmLoading={importingFile}
          okText="确认导入"
          okButtonProps={{
            disabled:
              !linkImport ||
              (linkImport.importModel
                ? !linkImport.modelName.trim()
                : !linkImport.applyTheme),
          }}
          cancelText="取消"
          cancelButtonProps={{ disabled: importingFile }}
          closable={!importingFile}
          keyboard={!importingFile}
          mask={{ closable: !importingFile }}
          onCancel={() => setLinkImport(null)}
          onOk={() => void submitLinkImport()}
        >
          {linkImport && (
            <div className="flex flex-col gap-3">
              {'model' in linkImport.file && 'theme' in linkImport.file && (
                <Checkbox
                  checked={linkImport.importModel}
                  disabled={importingFile}
                  onChange={(event) =>
                    setLinkImport({
                      ...linkImport,
                      importModel: event.target.checked,
                    })
                  }
                >
                  导入为新模型
                </Checkbox>
              )}
              {linkImport.importModel && (
                <label className="flex flex-col gap-1">
                  模型名称
                  <Input
                    value={linkImport.modelName}
                    onChange={(event) =>
                      setLinkImport({
                        ...linkImport,
                        modelName: event.target.value,
                      })
                    }
                    maxLength={100}
                    disabled={importingFile}
                  />
                </label>
              )}
              {'theme' in linkImport.file && (
                <Checkbox
                  checked={linkImport.applyTheme}
                  disabled={importingFile}
                  onChange={(event) =>
                    setLinkImport({
                      ...linkImport,
                      applyTheme: event.target.checked,
                    })
                  }
                >
                  应用为当前全局主题
                </Checkbox>
              )}
            </div>
          )}
        </Modal>
        <Modal
          open={dialog != null}
          title={dialog?.type === 'create' ? '保存图表' : '更新图表'}
          width={600}
          confirmLoading={dialogLoading}
          okText={dialog?.type === 'create' ? '保存' : '更新'}
          cancelText="取消"
          onCancel={closeDialog}
          onOk={() => void submitDialog()}
          afterClose={() => form.resetFields()}
        >
          <Form
            form={form}
            layout="horizontal"
            requiredMark={false}
            labelCol={{ span: 6 }}
            wrapperCol={{ span: 14 }}
          >
            <Form.Item
              label="图表名称"
              name="modelName"
              rules={[
                { required: true, whitespace: true, message: '请输入模型名称' },
                { max: 100, message: '模型名称不能超过 100 个字符' },
                {
                  pattern: /^[a-zA-Z0-9_-]+$/,
                  message: '仅允许英文字母、数字、下划线和短横线',
                },
              ]}
            >
              <Input maxLength={100} placeholder="请输入图表名称" />
            </Form.Item>
            <Form.Item
              label="描述"
              name="description"
              rules={[{ max: 500, message: '描述不能超过 500 个字符' }]}
            >
              <Input.TextArea
                maxLength={500}
                rows={4}
                showCount
                placeholder="请输入图表描述"
              />
            </Form.Item>
            {dialog && (
              <div
                style={{
                  marginTop: 20,
                  padding: 10,
                  backgroundColor: '#f0f2f5',
                  borderRadius: 4,
                  fontSize: 12,
                  color: '#666',
                }}
              >
                <p style={{ margin: 0 }}>
                  <strong>备注:</strong>
                </p>
                <ul
                  style={{
                    margin: '5px 0 0 20px',
                    padding: 0,
                    listStyleType: 'disc',
                  }}
                >
                  <li>图表将保存当前的模块配置</li>
                  {dialog.type === 'update' && <li>更新将覆盖现有图表</li>}
                </ul>
              </div>
            )}
          </Form>
        </Modal>
      </main>
    </WorkspaceLoadingBoundary>
  )
}

export default ExchangeDiagram

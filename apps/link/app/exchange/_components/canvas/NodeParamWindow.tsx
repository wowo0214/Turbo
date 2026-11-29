import { CloseOutlined } from '@ant-design/icons'
import { Alert, Button, Form, Input, message, Select, Space } from 'antd'
import {
  routeNodeEdges,
  captureNodeRoutes,
  finishNodeRoutes,
} from 'libavoid-js/x6'
import { SlidersHorizontalIcon } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { CONTACT_ME_EMAIL } from '@/assets/constant'
import { UPDATE_BLOCK_PARAMS } from '@/lib/graph/block-param'
import {
  isMaskParamReference,
  MaskParamResolutionError,
  resolveMaskParamValue,
} from '@/lib/graph/mask-param'
import { blockParameterValuesSchema } from '@/lib/schemas/stencil'
import { useGraphStore } from '@/store/graphStore'
import { useSubGraphStore } from '@/store/subGraphStore'
import { FloatingWindow } from '../FloatingWindow'
import type { BlockData } from '@/lib/schemas/stencil'
import type { Graph, Node, NodeProperties } from '@antv/x6'

interface NodeParamWindowTarget {
  graphId: string
  nodeId: string
  snapshot: NodeProperties
  isOpen: () => boolean
}

function getSnapshotLabel(snapshot: NodeProperties): string {
  const label = snapshot.attrs?.label?.text
  return typeof label === 'string' ? label.trim() : ''
}

function getNodeRouteSignature(node: Node): string {
  return JSON.stringify({
    size: node.getSize(),
    ports: node.getPorts().map((port) => ({
      id: port.id ?? '',
      group: port.group ?? '',
      args: port.args ?? null,
    })),
  })
}

function activateTargetNode(target: NodeParamWindowTarget): {
  graph: Graph
  node: Node
} {
  const currentGraphId = useSubGraphStore.getState().currentGraphId
  if (currentGraphId !== target.graphId) {
    throw new Error(
      `Node ${target.nodeId} belongs to ${target.graphId}, current graph is ${currentGraphId}`,
    )
  }
  const graph = useGraphStore.getState().graph
  if (!graph) throw new Error('Graph is required')
  const node = graph.getCellById(target.nodeId)
  if (!node?.isNode()) {
    throw new Error(`Node ${target.nodeId} is required in ${target.graphId}`)
  }
  return { graph, node }
}

function isValidationError(error: unknown) {
  return !!error && typeof error === 'object' && 'errorFields' in error
}

function useCloseWhenNodeRemoved(
  target: NodeParamWindowTarget,
  onDestroy: () => void,
) {
  const graph = useGraphStore((state) => state.graph)
  const currentGraphId = useSubGraphStore((state) => state.currentGraphId)
  const handleDestroy = useEffectEvent(onDestroy)

  useEffect(() => {
    if (!graph || currentGraphId !== target.graphId) return
    if (!graph.getCellById(target.nodeId)) {
      handleDestroy()
      return
    }
    const onRemoved = ({ node }: { node: Node }) => {
      if (node.id === target.nodeId) handleDestroy()
    }
    graph.on('node:removed', onRemoved)
    return () => {
      graph.off('node:removed', onRemoved)
    }
  }, [graph, currentGraphId, target.graphId, target.nodeId])
}

// ── BlockParamWindow ────────────────────────────────────────────────────────

/**
 * @description 模块参数设置悬浮窗口
 */
function BlockParamWindow({
  windowId,
  target,
  onDestroy,
}: {
  windowId: string
  target: NodeParamWindowTarget
  onDestroy: () => void
}) {
  const [form] = Form.useForm<BlockData['paramValues']>()
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)
  useCloseWhenNodeRemoved(target, onDestroy)

  const data = target.snapshot.data as BlockData | undefined
  const nodeLabel = getSnapshotLabel(target.snapshot)
  const paramValues = data?.paramValues ?? {}
  const paramLables = data?.paramLables ?? {}
  const paramOptions = data?.paramOptions ?? {}
  const paramKeys = Object.keys(paramValues)
  const currentParamValues = Form.useWatch([], form) ?? paramValues
  const subGraphs = useSubGraphStore((state) => state.subGraphs)

  // TODO(feat/maskForm): 使用后端参数定义生成控件并执行声明式校验

  const handleOk = async () => {
    if (submittingRef.current) return
    submittingRef.current = true
    setSubmitting(true)
    try {
      const parsedParamValues = blockParameterValuesSchema.parse(
        await form.validateFields(),
      )
      if (!target.isOpen()) return
      const nextParamValues = Object.fromEntries(
        Object.entries(parsedParamValues).map(([key, value]) => [
          key,
          paramOptions?.[key]?.length ? value : value.trim(),
        ]),
      )
      const { graph, node } = activateTargetNode(target)
      const beforeRouteSignature = getNodeRouteSignature(node)
      graph.startBatch(UPDATE_BLOCK_PARAMS)
      captureNodeRoutes(graph, [node])
      try {
        node.setData(
          { paramValues: nextParamValues },
          { historyAction: UPDATE_BLOCK_PARAMS },
        )
        if (getNodeRouteSignature(node) !== beforeRouteSignature) {
          await routeNodeEdges(graph, [node], { reason: 'ports' })
        }
      } finally {
        finishNodeRoutes(graph, [node])
        graph.stopBatch(UPDATE_BLOCK_PARAMS)
      }
      onDestroy()
    } catch (error) {
      if (!isValidationError(error)) {
        console.error('参数保存失败:', error)
        void message.error('目标模块已不存在或参数无效，无法保存')
        onDestroy()
      }
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  function renderFormItem(key: string) {
    const label = paramLables?.[key] ?? key
    const options = paramOptions?.[key] ?? []
    const currentValue = currentParamValues[key] ?? ''
    let actualValue: string | null = null
    if (options.length === 0 && isMaskParamReference(currentValue)) {
      try {
        actualValue = resolveMaskParamValue(
          currentValue,
          target.graphId,
          subGraphs,
        )
      } catch (error) {
        if (!(error instanceof MaskParamResolutionError)) throw error
      }
    }
    const rules =
      key !== 'Inputs'
        ? undefined
        : data?.blockType === 'Sum'
          ? [
              {
                pattern: /^[+-]+$/,
                transform: (value: unknown) =>
                  typeof value === 'string' ? value.trim() : '',
                message: 'Sum 模块的输入符号只能包含 + 或 -',
              },
            ]
          : data?.blockType === 'Add'
            ? [
                {
                  pattern: /^[+-]*$/,
                  message: 'Add 模块的输入符号只能包含 + 或 -',
                },
              ]
            : data?.blockType === 'Product'
              ? [
                  {
                    pattern: /^[*/]*$/,
                    message: 'Product 模块的输入符号只能包含 * 或 /',
                  },
                ]
              : undefined

    return (
      <Form.Item key={key} label={label} colon={false}>
        <Space.Compact block>
          <Form.Item name={key} rules={rules} noStyle>
            {options.length > 0 ? (
              <Select
                options={options.map((option) => ({
                  label: option,
                  value: option,
                }))}
              />
            ) : (
              <Input style={{ flex: 1, minWidth: 0 }} />
            )}
          </Form.Item>
          {actualValue !== null && (
            <span className="mask-param-resolved-value" aria-label="解析值">
              {actualValue}
            </span>
          )}
        </Space.Compact>
      </Form.Item>
    )
  }

  return (
    <FloatingWindow
      windowId={windowId}
      graphId={target.graphId}
      title={`参数设置 — ${nodeLabel || '未定义模块名'}`}
      taskbarIcon={SlidersHorizontalIcon}
      defaultWidth={600}
      defaultHeight={188}
      minWidth={480}
      minHeight={188}
      autoFitHeight
      maxAutoHeight={520}
      onClose={onDestroy}
      footer={
        <>
          <Button size="small" className="rounded-md" onClick={onDestroy}>
            取消
          </Button>
          <Button
            type="primary"
            size="small"
            className="rounded-md"
            loading={submitting}
            disabled={submitting}
            onClick={handleOk}
          >
            确认
          </Button>
        </>
      }
    >
      {data?.description && (
        <div className="mb-4">
          <Alert type="info" title={data.description} showIcon />
        </div>
      )}
      <Form
        form={form}
        initialValues={paramValues}
        layout="horizontal"
        labelCol={{ span: 6 }}
        wrapperCol={{ span: 14 }}
        labelWrap
        validateTrigger="onBlur"
      >
        {paramKeys.map(renderFormItem)}
      </Form>
      {paramKeys.length === 0 && (
        <div className="py-6 text-center text-destructive">
          {` 当前模块暂无配置参数，如有需求请联系：${CONTACT_ME_EMAIL}`}
        </div>
      )}
    </FloatingWindow>
  )
}

// ── SubsystemParamWindow ────────────────────────────────────────────────────

type MaskParamItem = { name?: string; value?: string }

/**
 * @description 子系统封装参数悬浮窗口
 * 读取 node.data.maskParam，表单可动态增删参数项，确认后写回 maskParam
 */
function SubsystemParamWindow({
  windowId,
  target,
  onDestroy,
}: {
  windowId: string
  target: NodeParamWindowTarget
  onDestroy: () => void
}) {
  const [form] = Form.useForm<{ ModelName: string; list: MaskParamItem[] }>()
  useCloseWhenNodeRemoved(target, onDestroy)

  const data = target.snapshot.data as BlockData | undefined
  const nodeLabel = getSnapshotLabel(target.snapshot)
  const maskParam = data?.maskParam ?? {}

  // maskParam Record → [{name, value}]
  const initialList = Object.entries(maskParam).map(([name, value]) => ({
    name,
    value,
  }))
  const list = Form.useWatch('list', form) ?? initialList
  const subGraphs = useSubGraphStore((state) => state.subGraphs)

  function getActualValue(rawValue: string): {
    value: string
    error?: string
  } {
    try {
      return {
        value: resolveMaskParamValue(rawValue, target.graphId, subGraphs),
      }
    } catch (error) {
      if (error instanceof MaskParamResolutionError) {
        return { value: '解析失败', error: error.message }
      }
      return {
        value: '解析失败',
        error: error instanceof Error ? error.message : '解析失败',
      }
    }
  }

  const handleOk = async () => {
    try {
      const values = await form.validateFields()
      if (!target.isOpen()) return
      // [{name, value}] → Record<string, string>
      const result = Object.fromEntries(
        (values.list ?? []).flatMap((item) => {
          const name = item?.name?.trim()
          return name ? [[name, (item.value ?? '').trim()]] : []
        }),
      )
      activateTargetNode(target).node.setData({ maskParam: result })
      onDestroy()
    } catch (error) {
      if (!isValidationError(error)) {
        console.error('参数保存失败:', error)
        void message.error('目标子系统已不存在，无法保存参数')
        onDestroy()
      }
    }
  }

  return (
    <FloatingWindow
      windowId={windowId}
      graphId={target.graphId}
      title={`子系统封装参数 — ${nodeLabel || '未命名子系统'}`}
      taskbarIcon={SlidersHorizontalIcon}
      defaultWidth={720}
      defaultHeight={268}
      minWidth={560}
      minHeight={248}
      autoFitHeight
      maxAutoHeight={520}
      onClose={onDestroy}
      footer={
        <>
          <Button size="small" className="rounded-md" onClick={onDestroy}>
            取消
          </Button>
          <Button
            type="primary"
            size="small"
            className="rounded-md"
            onClick={handleOk}
          >
            确认
          </Button>
        </>
      }
    >
      {data?.description && (
        <div className="mb-4">
          <Alert type="info" title={data.description} showIcon />
        </div>
      )}
      <Form
        form={form}
        initialValues={{ ModelName: nodeLabel, list: initialList }}
        layout="horizontal"
        labelCol={{ span: 6 }}
        wrapperCol={{ span: 16 }}
        autoComplete="off"
        validateTrigger="onBlur"
      >
        {/* 封装模块名称（只读展示） */}
        <Form.Item label="封装模块名称" name="ModelName">
          <Input disabled />
        </Form.Item>

        {/* 动态参数列表 */}
        <Form.Item label="参数列表">
          <Form.List name="list">
            {(fields, { add, remove }) => (
              <div
                style={{ display: 'flex', flexDirection: 'column', rowGap: 11 }}
              >
                {fields.map((field) => {
                  const item = list[field.name] ?? {}
                  const actual = getActualValue(item.value ?? '')
                  const usesMaskParam = isMaskParamReference(item.value ?? '')
                  return (
                    <Space key={field.key} align="start">
                      <Form.Item
                        name={[field.name, 'name']}
                        rules={[
                          {
                            required: true,
                            whitespace: true,
                            message: '请输入参数名',
                          },
                          {
                            validator: (_, value) => {
                              const name = String(value ?? '').trim()
                              if (!name) return Promise.resolve()
                              if (!isMaskParamReference(name)) {
                                return Promise.reject(
                                  new Error(
                                    '封装参数名须以字母或下划线开头，且仅包含字母、数字和下划线',
                                  ),
                                )
                              }
                              const params: MaskParamItem[] =
                                form.getFieldValue('list') ?? []
                              const hasDuplicateName = params.some(
                                (param, index) =>
                                  index !== field.name &&
                                  param?.name?.trim() === name,
                              )
                              return hasDuplicateName
                                ? Promise.reject(
                                    new Error('封装参数名不能重复'),
                                  )
                                : Promise.resolve()
                            },
                          },
                        ]}
                      >
                        <Input
                          placeholder="封装参数名"
                          style={{ width: 150 }}
                        />
                      </Form.Item>
                      <Form.Item>
                        <Space.Compact>
                          <Form.Item
                            name={[field.name, 'value']}
                            rules={[
                              {
                                validator: (_, value) => {
                                  const { error } = getActualValue(
                                    String(value ?? ''),
                                  )
                                  return error
                                    ? Promise.reject(new Error(error))
                                    : Promise.resolve()
                                },
                              },
                            ]}
                            noStyle
                          >
                            <Input
                              placeholder="封装参数值"
                              status={
                                usesMaskParam && actual.error
                                  ? 'error'
                                  : undefined
                              }
                              style={{ width: usesMaskParam ? 184 : 280 }}
                            />
                          </Form.Item>
                          {usesMaskParam && (
                            <span
                              className="mask-param-resolved-value"
                              aria-label="解析值"
                            >
                              {actual.value}
                            </span>
                          )}
                        </Space.Compact>
                      </Form.Item>
                      <CloseOutlined
                        onClick={() => remove(field.name)}
                        style={{ cursor: 'pointer', marginTop: 6 }}
                      />
                    </Space>
                  )
                })}
                <Button type="dashed" onClick={() => add()} block>
                  + 添加参数
                </Button>
              </div>
            )}
          </Form.List>
        </Form.Item>
      </Form>
    </FloatingWindow>
  )
}

export { BlockParamWindow, SubsystemParamWindow }
export type { NodeParamWindowTarget }

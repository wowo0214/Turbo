import { z } from 'zod'
import { useNcslabContextStore } from '@/store/ncslabContextStore'
import {
  diagramModelDetailSchema,
  diagramModelListSchema,
  diagramModelSummarySchema,
  MODEL_REVISION_HEADER,
} from '@/lib/schemas/graph-model'
import type {
  CreateModelInput,
  ModelContent,
  UpdateModelInput,
} from '@/lib/schemas/graph-model'

class DiagramModelRequestError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'DiagramModelRequestError'
    this.status = status
  }
}

async function requestDiagramModel(path: string, init?: RequestInit) {
  const context = useNcslabContextStore.getState().context
  if (!context) throw new Error('缺少 userId 上下文')
  const query = new URLSearchParams({ userId: String(context.user.id) })
  const headers = new Headers(init?.headers)
  if (!headers.has('Accept')) headers.set('Accept', 'application/json')
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  headers.set('X-Antv-Capabilities', 'ladder-controller-v1')
  const response = await fetch(`/api${path}?${query}`, {
    ...init,
    credentials: 'omit',
    headers,
  })

  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new DiagramModelRequestError(
      response.status,
      body?.message || `请求失败（${response.status}）`,
    )
  }

  return response
}

async function readDiagramModel<T>(
  path: string,
  schema: z.ZodType<T>,
  init?: RequestInit,
) {
  const response = await requestDiagramModel(path, init)
  const body = await response.json().catch(() => null)
  init?.signal?.throwIfAborted()
  const result = z.object({ data: schema }).safeParse(body)
  if (!result.success)
    throw new DiagramModelRequestError(502, '模型服务返回了无效数据')
  return result.data.data
}

function listDiagramModels() {
  return readDiagramModel('/diagram-models', diagramModelListSchema)
}

function getDiagramModel(id: number | string, signal?: AbortSignal) {
  return readDiagramModel(
    `/diagram-models/${encodeURIComponent(id)}`,
    diagramModelDetailSchema,
    { signal },
  )
}

function createDiagramModel(input: CreateModelInput) {
  return readDiagramModel('/diagram-models', diagramModelSummarySchema, {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

function updateDiagramModel(id: number | string, input: UpdateModelInput) {
  return readDiagramModel(
    `/diagram-models/${encodeURIComponent(id)}`,
    diagramModelSummarySchema,
    { method: 'PATCH', body: JSON.stringify(input) },
  )
}

function shareDiagramModel(id: number | string) {
  return readDiagramModel(
    `/diagram-models/${encodeURIComponent(id)}/share`,
    diagramModelSummarySchema,
    { method: 'POST' },
  )
}

function unshareDiagramModel(id: number | string) {
  return readDiagramModel(
    `/diagram-models/${encodeURIComponent(id)}/share`,
    diagramModelSummarySchema,
    { method: 'DELETE' },
  )
}

async function deleteDiagramModel(id: number | string) {
  await requestDiagramModel(`/diagram-models/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

interface SaveModelInput extends ModelContent {
  expectedRevision?: string
  modelId: number | string
}

async function saveModel({
  modelId,
  graphModel,
  config,
  expectedRevision,
}: SaveModelInput) {
  const response = await requestDiagramModel(
    `/diagram-models/${encodeURIComponent(modelId)}/content`,
    {
      method: 'PUT',
      headers: expectedRevision
        ? { [MODEL_REVISION_HEADER]: expectedRevision }
        : undefined,
      body: JSON.stringify({ graphModel, config }),
    },
  )
  const revision = response.headers.get(MODEL_REVISION_HEADER)
  if (!revision) {
    throw new DiagramModelRequestError(502, '模型服务未返回保存版本')
  }
  return revision
}

export {
  createDiagramModel,
  deleteDiagramModel,
  DiagramModelRequestError,
  getDiagramModel,
  listDiagramModels,
  saveModel,
  shareDiagramModel,
  unshareDiagramModel,
  updateDiagramModel,
}

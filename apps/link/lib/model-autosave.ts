import { StringExt } from '@antv/x6'
import { isEqual } from 'lodash-es'
import { z } from 'zod'
import { modelContentSchema } from '@/lib/schemas/graph-model'
import { isSameGraphModel } from '@/store/subGraphStore'
import type {
  DiagramModelDetail,
  ModelContent,
} from '@/lib/schemas/graph-model'

const draftSchema = z.object({
  id: z.string(),
  baseRevision: z.string(),
  savedAt: z.number(),
  content: modelContentSchema,
})

type ModelDraft = z.infer<typeof draftSchema>

export type ModelAutosaveInfo = ModelDraft & { sizeBytes: number }

function autosaveKey(userId: number | string, modelId: number | string) {
  return `antv-link:autosave:v2:${encodeURIComponent(userId)}:${encodeURIComponent(modelId)}`
}

function readDraft(key: string) {
  const raw = localStorage.getItem(key)
  if (raw === null) return null
  try {
    const result = draftSchema.safeParse(JSON.parse(raw))
    if (!result.success) {
      localStorage.removeItem(key)
      return null
    }
    return {
      ...result.data,
      sizeBytes: new Blob([raw]).size,
    }
  } catch {
    localStorage.removeItem(key)
    return null
  }
}

export function isSameModelContent(left: ModelContent, right: ModelContent) {
  return (
    isSameGraphModel(left.graphModel, right.graphModel) &&
    isEqual(left.config, right.config)
  )
}

export function removeModelAutosave(
  userId: number | string,
  modelId: number | string,
  draftId: string,
) {
  const key = autosaveKey(userId, modelId)
  if (readDraft(key)?.id === draftId) localStorage.removeItem(key)
}

export function getModelRecovery(
  userId: number | string,
  detail: DiagramModelDetail,
): ModelAutosaveInfo | null {
  const draft = readDraft(autosaveKey(userId, detail.id))
  if (!draft || !isSameModelContent(draft.content, detail)) return draft
  removeModelAutosave(userId, detail.id, draft.id)
  return null
}

interface ModelDraftSession {
  readonly databaseRevision: string
  modelId: number | string
  flush: () => void
  beginSave: (submitted: ModelContent) => () => void
  saved: (revision: string, submitted: ModelContent) => void
  discard: () => void
  release: () => void
}

let activeDraft: ModelDraftSession | null = null
const pendingModelSaves = new Map<string, Promise<void>>()

export function pendingModelSave(
  userId: number | string,
  modelId: number | string,
) {
  return pendingModelSaves.get(autosaveKey(userId, modelId))
}

export function getActiveModelDraft() {
  return activeDraft
}

export function leaveActiveModelDraft() {
  activeDraft?.flush()
  activeDraft?.release()
}

export function startModelDraftSession({
  userId,
  modelId,
  revision,
  databaseRevision = revision,
  observedDraft,
  recovered,
  readCanvas,
  onError,
}: {
  userId: number | string
  modelId: number | string
  revision: string
  databaseRevision?: string
  observedDraft?: ModelAutosaveInfo
  recovered: boolean
  readCanvas: () => { content: ModelContent; dirty: boolean }
  onError: (error: unknown) => void
}) {
  const key = autosaveKey(userId, modelId)
  let expectedId = observedDraft?.id
  // 加载数据库版本后，放弃本次编辑时恢复原草稿。
  let preservedDraft = recovered ? undefined : observedDraft
  let ownsDraft = recovered
  let pendingSubmission: ModelContent | null = null

  function updateDraft(content: ModelContent | null) {
    const current = readDraft(key)
    if (current?.id !== expectedId && (content || current)) {
      throw new Error('另一个窗口已更新这个模型的本地草稿')
    }
    if (!content) {
      if (preservedDraft) {
        if (current?.id !== preservedDraft.id) {
          const { id, baseRevision, savedAt, content } = preservedDraft
          localStorage.setItem(
            key,
            JSON.stringify({ id, baseRevision, savedAt, content }),
          )
        }
      } else if (current) {
        localStorage.removeItem(key)
      }
      expectedId = preservedDraft?.id
      ownsDraft = false
      return
    }
    if (
      current?.baseRevision === revision &&
      current.content.graphModel.currentGraphId ===
        content.graphModel.currentGraphId &&
      isSameModelContent(current.content, content)
    ) {
      ownsDraft = true
      return
    }
    const draft: ModelDraft = {
      id: StringExt.uuid(),
      baseRevision: revision,
      savedAt: Date.now(),
      content,
    }
    localStorage.setItem(key, JSON.stringify(draft))
    expectedId = draft.id
    ownsDraft = true
  }

  function syncDraft(retireObservedDraft = false) {
    const { content, dirty } = readCanvas()
    const keepDraft =
      dirty ||
      (pendingSubmission !== null &&
        !isSameModelContent(content, pendingSubmission))
    if (keepDraft || ownsDraft || retireObservedDraft) {
      updateDraft(keepDraft ? content : null)
    }
  }

  const session: ModelDraftSession = {
    get databaseRevision() {
      return databaseRevision
    },
    modelId,
    flush() {
      if (activeDraft !== session) return
      try {
        syncDraft()
      } catch (error) {
        onError(error)
      }
    },
    beginSave(submitted) {
      pendingSubmission = submitted
      const { promise, resolve } = Promise.withResolvers<void>()
      pendingModelSaves.set(key, promise)
      return () => {
        pendingSubmission = null
        if (pendingModelSaves.get(key) === promise)
          pendingModelSaves.delete(key)
        resolve()
        session.flush()
      }
    },
    saved(committedRevision, submitted) {
      databaseRevision = committedRevision
      revision = committedRevision
      preservedDraft = undefined
      pendingSubmission = null
      if (activeDraft === session) {
        syncDraft(true)
        return
      }
      // 离开画布后只处理当前会话留下的草稿。
      const current = readDraft(key)
      if (!current || current.id !== expectedId || !ownsDraft) return
      updateDraft(
        isSameModelContent(current.content, submitted) ? null : current.content,
      )
    },
    discard() {
      updateDraft(null)
      session.release()
    },
    release() {
      if (activeDraft === session) activeDraft = null
    },
  }
  activeDraft = session
  return session
}

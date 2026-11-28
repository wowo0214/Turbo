import {
  isModelMarkupSafe,
  isModelTreeValid,
  modelContentSchema,
} from '@/lib/schemas/graph-model'
import { linkThemeSchema } from '@/lib/schemas/link-theme'
import { useConfigStore } from '@/store/configStore'
import type { ModelContent } from '@/lib/schemas/graph-model'

const VERSION = 1
const THEME_FILE_TYPE = 'link-theme'
const COMBINED_FILE_TYPE = 'link-model-and-theme'
const COMBINED_SUFFIX = '-model-and-theme'

type LinkFile = { model?: unknown; theme?: unknown }

function readTheme() {
  return linkThemeSchema.parse(useConfigStore.getState())
}

function downloadJson(name: string, data: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], {
      type: 'application/json;charset=utf-8',
    }),
  )
  const link = document.createElement('a')
  link.href = url
  link.download = `${name}.json`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

function downloadLinkTheme() {
  downloadJson('link-theme', {
    type: THEME_FILE_TYPE,
    version: VERSION,
    theme: readTheme(),
  })
}

function downloadLinkModel(
  name: string,
  model: ModelContent,
  includeTheme: boolean,
) {
  if (includeTheme) {
    downloadJson(`${name}${COMBINED_SUFFIX}`, {
      type: COMBINED_FILE_TYPE,
      version: VERSION,
      model,
      theme: readTheme(),
    })
  } else downloadJson(name, model)
}

function getImportedModelName(fileName: string, includesTheme: boolean) {
  const baseName = fileName.replace(/\.json$/i, '')
  const modelName =
    includesTheme && baseName.endsWith(COMBINED_SUFFIX)
      ? baseName.slice(0, -COMBINED_SUFFIX.length)
      : baseName
  return modelName.trim().slice(0, 100) || 'imported-model'
}

async function readLinkFile(file: File): Promise<LinkFile> {
  let value: unknown
  try {
    value = JSON.parse(await file.text())
  } catch {
    throw new Error('无法读取 JSON 文件')
  }
  if (value && typeof value === 'object') {
    if ('graphModel' in value && 'config' in value) return { model: value }
    if (
      'type' in value &&
      (value.type === THEME_FILE_TYPE || value.type === COMBINED_FILE_TYPE)
    ) {
      if (!('version' in value) || value.version !== VERSION)
        throw new Error('此文件版本暂不支持')
      if ('theme' in value) {
        if (value.type === THEME_FILE_TYPE) return { theme: value.theme }
        if ('model' in value) return { model: value.model, theme: value.theme }
      }
    }
  }
  throw new Error('请选择 Link 导出的模型或主题文件')
}

function parseImportedLinkModel(value: unknown) {
  const result = modelContentSchema.safeParse(value)
  if (!result.success) {
    const customIssue = result.error.issues.find(
      (issue) =>
        issue.code === 'custom' &&
        (issue.message === '模型的子系统层级无效' ||
          issue.message === '模型包含不受支持的图形内容'),
    )
    throw new Error(customIssue?.message ?? '模型数据格式无效')
  }
  const model = result.data
  if (!isModelTreeValid(model.graphModel))
    throw new Error('模型的子系统层级无效')
  if (!isModelMarkupSafe(model.graphModel))
    throw new Error('模型包含不受支持的图形内容')
  return model
}

function parseImportedLinkTheme(value: unknown) {
  const result = linkThemeSchema.safeParse(value)
  if (!result.success) throw new Error('主题数据格式无效')
  return result.data
}

export {
  downloadLinkModel,
  downloadLinkTheme,
  getImportedModelName,
  parseImportedLinkModel,
  parseImportedLinkTheme,
  readLinkFile,
}
export type { LinkFile }

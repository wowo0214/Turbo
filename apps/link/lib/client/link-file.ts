import { createBlockTemplate } from '@/lib/block-catalog/metadata'
import {
  compactModel,
  expandModel,
  TEMPLATE_MODEL_TYPE,
  templateModelHeader,
} from '@/lib/model-file/template-model'
import { modelContentSchema } from '@/lib/schemas/graph-model'
import { linkThemeSchema } from '@/lib/schemas/link-theme'
import { useConfigStore } from '@/store/configStore'
import { loadBlockCatalog } from './blocks'
import type { ModelContent } from '@/lib/schemas/graph-model'

const THEME_VERSION = 1
const COMBINED_VERSION = 2
const THEME_FILE_TYPE = 'link-theme'
const COMBINED_FILE_TYPE = 'link-model-and-theme'
const COMBINED_SUFFIX = '-model-and-theme'

type LinkFile = { model?: unknown; theme?: unknown }

function readTheme() {
  return linkThemeSchema.parse(useConfigStore.getState())
}

function downloadJson(name: string, data: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data)], {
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
    version: THEME_VERSION,
    theme: readTheme(),
  })
}

async function loadFileTemplates(version?: number) {
  const catalog = await loadBlockCatalog(version)
  const templates = new Map(
    catalog.blocks.map((block) => {
      const visual = catalog.templates[block.template]
      if (!visual) throw new Error(`模块模板不存在：${block.template}`)
      return [block.type, createBlockTemplate(block, visual)] as const
    }),
  )
  return { version: catalog.version, templates }
}

async function packLinkModel(model: ModelContent) {
  const catalog = await loadFileTemplates(model.graphModel.catalogVersion)
  return compactModel(model, catalog.version, catalog.templates)
}

async function downloadLinkModel(
  name: string,
  model: ModelContent,
  includeTheme: boolean,
) {
  const packed = await packLinkModel(model)
  if (includeTheme) {
    downloadJson(`${name}${COMBINED_SUFFIX}`, {
      type: COMBINED_FILE_TYPE,
      version: COMBINED_VERSION,
      model: packed,
      theme: readTheme(),
    })
  } else downloadJson(name, packed)
}

function getImportedModelName(fileName: string, includesTheme: boolean) {
  const baseName = fileName.replace(/\.(?:json|slx)$/i, '')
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
    if ('type' in value) {
      if (value.type === TEMPLATE_MODEL_TYPE) return { model: value }
      if (value.type === THEME_FILE_TYPE) {
        if (!('version' in value) || value.version !== THEME_VERSION)
          throw new Error('此文件版本暂不支持')
        if ('theme' in value) return { theme: value.theme }
      }
      if (value.type === COMBINED_FILE_TYPE) {
        if (
          !('version' in value) ||
          (value.version !== 1 && value.version !== COMBINED_VERSION)
        )
          throw new Error('此文件版本暂不支持')
        if ('model' in value && 'theme' in value)
          return { model: value.model, theme: value.theme }
      }
    }
    if ('graphModel' in value && 'config' in value) return { model: value }
  }
  throw new Error('请选择 Link 导出的模型或主题文件')
}

async function parseImportedLinkModel(value: unknown) {
  let model = value
  if (
    value &&
    typeof value === 'object' &&
    'type' in value &&
    value.type === TEMPLATE_MODEL_TYPE
  ) {
    const header = templateModelHeader.safeParse(value)
    if (!header.success) throw new Error('模型文件版本不支持或模块库版本无效')
    const { templates } = await loadFileTemplates(header.data.catalogVersion)
    model = expandModel(value, templates)
  }
  const result = modelContentSchema.safeParse(model)
  if (!result.success) {
    const customIssue = result.error.issues.find(
      (issue) =>
        issue.code === 'custom' &&
        (issue.message === '模型的子系统层级无效' ||
          issue.message === '模型包含不受支持的图形内容'),
    )
    throw new Error(customIssue?.message ?? '模型数据格式无效')
  }
  return result.data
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
  packLinkModel,
  parseImportedLinkModel,
  parseImportedLinkTheme,
  readLinkFile,
}
export type { LinkFile }

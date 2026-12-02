import { createBlockMetadata } from '@/lib/block-catalog/metadata'
import { blockCatalogSchema, blockLibrariesSchema } from '@/lib/schemas/stencil'
import type { Block, BlockCatalog, BlockLibrary } from '@/lib/schemas/stencil'

interface BlockResource {
  type: string
  block: Block
  libraryId: number
}

interface BlockResources {
  version: number
  blocks: BlockResource[]
  libraries: BlockLibrary[]
}

let catalogBlocks = new Map<string, Block>()
let blockDefaultWidths = new Map<string, number>()
let cachedResources: BlockResources | undefined
const catalogs = new Map<number, BlockCatalog>()

export function getCatalogBlock(type: string) {
  return catalogBlocks.get(type)
}

export function getBlockTemplateBody(type: string) {
  return getCatalogBlock(type)?.attrs.body
}

export function getBlockDefaultWidth(type: string) {
  return blockDefaultWidths.get(type)
}

export async function loadBlockCatalog(version?: number, signal?: AbortSignal) {
  const cached = version === undefined ? undefined : catalogs.get(version)
  if (cached) return cached
  const url =
    version === undefined
      ? '/api/antvblocks'
      : `/api/antvblocks?version=${version}`
  const response = await fetch(url, { signal })
  if (!response.ok) {
    if (version !== undefined && response.status === 404)
      throw new Error(`找不到模型使用的模块库 v${version}`)
    throw new Error(`模块库读取失败（HTTP ${response.status}）`)
  }
  const { data } = blockCatalogSchema.parse(await response.json())
  if (version !== undefined && version !== data.version)
    throw new Error('模块库版本不匹配')
  catalogs.set(data.version, data)
  return data
}

function catalogBlocksByLibrary(data: BlockCatalog) {
  const definitions = new Map(data.blocks.map((block) => [block.type, block]))
  const resources = data.memberships.flatMap(({ libraryId, blocks }) => {
    return blocks.map(({ type, label }) => {
      const definition = definitions.get(type)
      if (!definition) throw new Error(`模块定义不存在：${type}`)
      const template = data.templates[definition.template]
      if (!template) throw new Error(`模块模板不存在：${definition.template}`)
      return {
        type,
        libraryId,
        block: createBlockMetadata(definition, template, label),
      }
    })
  })
  return {
    blocks: resources,
    defaultWidths: new Map(
      data.blocks.map(({ type, view }) => [type, view.width]),
    ),
  }
}

/**
 * 获取 Stencil Block Library 分组数据
 * @returns BlockLibrary[]
 */
async function fetchBlockLibrary(signal: AbortSignal): Promise<BlockLibrary[]> {
  try {
    const response = await fetch('/api/library', { signal })
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`)
    }
    const { data } = blockLibrariesSchema.parse(await response.json())
    return data
  } catch (error) {
    if (!signal.aborted) console.error('Failed to fetch block library:', error)
    throw error
  }
}

async function fetchBlockResources(
  signal: AbortSignal,
  version?: number,
): Promise<BlockResources> {
  signal.throwIfAborted()
  const data = await loadBlockCatalog(version, signal)
  signal.throwIfAborted()
  if (cachedResources?.version === data.version) return cachedResources
  const libraries = await fetchBlockLibrary(signal)
  signal.throwIfAborted()
  const { blocks, defaultWidths } = catalogBlocksByLibrary(data)
  catalogBlocks = new Map(blocks.map(({ type, block }) => [type, block]))
  blockDefaultWidths = defaultWidths
  cachedResources = { version: data.version, blocks, libraries }
  return cachedResources
}

export { fetchBlockResources }
export type { BlockResource, BlockResources }

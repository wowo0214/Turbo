import { createBlockMetadata } from '@/lib/block-catalog/metadata'
import { blockCatalogSchema, blockLibrariesSchema } from '@/lib/schemas/stencil'
import type { Block, BlockLibrary } from '@/lib/schemas/stencil'

interface BlockResource {
  type: string
  block: Block
  libraryId: number
}

interface BlockResources {
  blocks: BlockResource[]
  libraries: BlockLibrary[]
}

let catalogBlocks = new Map<string, Block>()
let blockDefaultWidths = new Map<string, number>()
let cachedResources: BlockResources | undefined

export function getCatalogBlock(type: string) {
  return catalogBlocks.get(type)
}

export function getBlockTemplateBody(type: string) {
  return getCatalogBlock(type)?.attrs.body
}

export function getBlockDefaultWidth(type: string) {
  return blockDefaultWidths.get(type)
}

/**
 * 获取 Stencil Block 数据
 */
async function fetchBlocks(signal: AbortSignal) {
  try {
    const response = await fetch('/api/antvblocks', { signal })
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`)
    }
    const { data } = blockCatalogSchema.parse(await response.json())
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
  } catch (error) {
    if (!signal.aborted) console.error('Failed to fetch blocks:', error)
    throw error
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
): Promise<BlockResources> {
  signal.throwIfAborted()
  if (cachedResources) return cachedResources

  const [{ blocks, defaultWidths }, libraries] = await Promise.all([
    fetchBlocks(signal),
    fetchBlockLibrary(signal),
  ])
  signal.throwIfAborted()
  catalogBlocks = new Map(blocks.map(({ type, block }) => [type, block]))
  blockDefaultWidths = defaultWidths
  cachedResources = { blocks, libraries }
  return cachedResources
}

export { fetchBlockResources }
export type { BlockResource, BlockResources }

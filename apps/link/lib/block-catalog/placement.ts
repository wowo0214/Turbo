import { moduleIconAttrs } from '@/assets/x6Model'
import { IMAGE_FILE_MAX_MIB, IMAGE_FILE_MAX_SIZE } from '@/lib/image-file'
import { createInteractiveService } from '@/lib/interaction/interactive'
import { getLibraryWithBlocks } from '@/lib/stencil'
import type { Block, BlockData } from '@/lib/schemas/stencil'
import type { Graph } from '@antv/x6'

type PlaceBlockInput = {
  type: string
  x: number
  y: number
  parameters?: BlockData['paramValues']
  image?: string
}

type PlacedBlock = {
  id: string
  name: string
  ports: { id: string; group: string }[]
}

declare global {
  interface Window {
    linkBlockCatalog?: { addBlock: (input: PlaceBlockInput) => PlacedBlock }
  }
}

const interactiveService = createInteractiveService()
const inputPatterns = new Map([
  ['Sum', /^[+-]+$/],
  ['Add', /^[+-]*$/],
  ['Product', /^[*/]*$/],
])

function applyParameterOverrides(
  block: Block,
  parameters: BlockData['paramValues'],
) {
  const { blockType, paramValues, paramOptions } = block.data
  const inputPattern = inputPatterns.get(blockType)
  for (const [name, value] of Object.entries(parameters)) {
    if (!Object.hasOwn(paramValues, name))
      throw new Error(`未知模块参数：${name}`)
    if (typeof value !== 'string') {
      throw new Error(`参数 ${name} 必须是字符串`)
    }
    const options = paramOptions?.[name]
    if (
      options?.length &&
      value !== paramValues[name] &&
      !options.includes(value)
    ) {
      throw new Error(`参数 ${name} 的可选值：${options.join('、')}`)
    }
    if (name === 'Inputs' && inputPattern) {
      const input = blockType === 'Sum' ? value.trim() : value
      if (!inputPattern.test(input)) {
        throw new Error(`${blockType} 的输入符号不符合参数规则`)
      }
      paramValues[name] = input
    } else {
      paramValues[name] = value
    }
  }
}

function applyImageOverride(block: Block, image: string) {
  const dataImage =
    /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/
  const localImage = /^\/stencil\/icons\/[a-z0-9-]+\.(?:png|svg)$/
  if (
    !localImage.test(image) &&
    !(
      image.length <= Math.ceil(IMAGE_FILE_MAX_SIZE / 3) * 4 + 32 &&
      dataImage.test(image)
    )
  ) {
    throw new Error(
      `图片必须是 Link 内置图片路径或不超过 ${IMAGE_FILE_MAX_MIB} MiB 的栅格图片 data URL`,
    )
  }
  const markup = Array.isArray(block.markup) ? block.markup : []
  const imagePart = markup.find(
    (part) => part.tagName === 'image' && part.selector,
  )
  const selector = imagePart?.selector ?? 'image'
  if (!imagePart) {
    block.markup = [
      ...markup.slice(0, 1),
      { tagName: 'image', selector },
      ...markup.slice(1),
    ]
  }
  block.attrs[selector] = {
    ...(block.attrs[selector] ?? moduleIconAttrs),
    xlinkHref: image,
  }
  if (selector === 'thumb') block.data.imageMode = 'custom'
}

export function registerCatalogPlacement(graph: Graph) {
  const catalog = {
    addBlock({ type, x, y, parameters, image }: PlaceBlockInput): PlacedBlock {
      const target = document.elementFromPoint(x, y)
      if (!target || !graph.container.contains(target)) {
        throw new Error('添加位置必须在当前画布内')
      }
      const source = Array.from(getLibraryWithBlocks().values())
        .flat()
        .find((block) => block.data.type === type)
      if (!source) throw new Error(`当前目录没有可用模块：${type}`)

      const block = structuredClone(source)
      if (parameters) applyParameterOverrides(block, parameters)
      if (image) applyImageOverride(block, image)
      const point = graph.snapToGrid(x, y)
      const node = interactiveService.addNodeFromBlock(block, point.x, point.y)
      if (!node) throw new Error('模型画布未就绪')
      return {
        id: node.id,
        name: node.attr<string>('label/text') ?? block.data.title,
        ports: node
          .getPorts()
          .flatMap(({ id, group }) => (id && group ? [{ id, group }] : [])),
      }
    },
  }
  window.linkBlockCatalog = catalog
  return () => {
    if (window.linkBlockCatalog === catalog) delete window.linkBlockCatalog
  }
}

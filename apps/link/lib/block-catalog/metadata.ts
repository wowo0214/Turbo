import { blockSchema } from '@/lib/schemas/stencil'
import portRules from './port-rules.json'
import type { BlockDefinition, BlockTemplate } from '@/lib/schemas/stencil'

const rules: Record<
  string,
  (typeof portRules.blocks)[keyof typeof portRules.blocks]
> = portRules.blocks
const portGroups: Record<string, unknown> = portRules.groups

export function createBlockMetadata(
  definition: BlockDefinition,
  template: BlockTemplate,
  libraryLabel?: string,
) {
  const { type, label, solver, parameters, metadata, view, image } = definition
  const rule = rules[type]
  if (!rule) throw new Error(`模块端口规则不存在：${type}`)

  const attrs: BlockDefinition['view']['attrs'] = {
    ...view.attrs,
    body: template.body,
    label: { ...view.attrs.label, text: label },
  }
  if (image) {
    const slot = template.markup.find(
      (part) => part.tagName === 'image',
    )?.selector
    if (!slot) throw new Error(`模块模板缺少图片槽：${type}`)
    attrs[slot] = { ...attrs[slot], xlinkHref: image }
  }
  const paramValues: Record<string, string> = {}
  const paramLables: Record<string, string> = {}
  const paramOptions: Record<string, string[]> = {}
  for (const [key, parameter] of Object.entries(parameters)) {
    if (parameter.default !== undefined) paramValues[key] = parameter.default
    if (parameter.label !== undefined) paramLables[key] = parameter.label
    if (parameter.options !== undefined) paramOptions[key] = parameter.options
  }

  return blockSchema.parse({
    ...view,
    markup: template.markup,
    attrs,
    ports: { groups: portGroups[rule.groups], items: rule.items },
    data: {
      ...metadata,
      ...solver,
      type,
      title: libraryLabel ?? label,
      paramValues,
      paramLables,
      paramOptions,
    },
  })
}

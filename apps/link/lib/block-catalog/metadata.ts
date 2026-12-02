import { blockSchema } from '@/lib/schemas/stencil'
import portRules from './port-rules.json'
import type { BlockDefinition, BlockTemplate } from '@/lib/schemas/stencil'

const portStyles: Record<
  string,
  Record<string, string | number>
> = portRules.styles
const portParts: Record<string, Record<string, unknown> | undefined> = {
  markup: portRules.markup,
  attrs: portRules.attrs,
  position: portRules.position,
  label: portRules.label,
}
const portGroups = Object.fromEntries(
  Object.entries(portRules.groups).map(([group, ports]) => [
    group,
    Object.fromEntries(
      Object.entries(ports).map(([port, style]) => [
        port,
        Object.fromEntries(
          Object.entries(portStyles[style]).map(([part, value]) => {
            const presets = portParts[part]
            return [
              part,
              presets && typeof value === 'string'
                ? structuredClone(presets[value])
                : value,
            ]
          }),
        ),
      ]),
    ),
  ]),
)
const itemLists: Record<string, unknown> = portRules.itemLists
const rules = new Map(
  portRules.blocks.flatMap(({ types, groups, items }) =>
    types.map(
      (type) =>
        [type, { groups, items: structuredClone(itemLists[items]) }] as const,
    ),
  ),
)

export function createBlockTemplate(
  definition: BlockDefinition,
  template: BlockTemplate,
  libraryLabel?: string,
) {
  const { type, label, solver, parameters, metadata, view, image } = definition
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

  return {
    shape: view.shape,
    markup: template.markup,
    attrs,
    data: {
      ...metadata,
      ...solver,
      type,
      title: libraryLabel ?? label,
      paramValues,
      paramLables,
      paramOptions,
    },
  }
}

export function createBlockMetadata(
  definition: BlockDefinition,
  template: BlockTemplate,
  libraryLabel?: string,
) {
  const rule = rules.get(definition.type)
  if (!rule) throw new Error(`模块端口规则不存在：${definition.type}`)
  return blockSchema.parse({
    ...definition.view,
    ...createBlockTemplate(definition, template, libraryLabel),
    ports: { groups: portGroups[rule.groups], items: rule.items },
  })
}

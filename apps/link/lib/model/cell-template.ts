import { isEqual } from 'lodash-es'

export type CellFields = Record<string, unknown>

export interface TemplateCell {
  template?: string
  values: CellFields
  omit?: string[][]
}

export function isCellObject(value: unknown): value is CellFields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function changedFields(
  cell: CellFields,
  template: CellFields,
  path: string[],
  omit: string[][],
): CellFields {
  for (const key of Object.keys(template)) {
    if (!Object.hasOwn(cell, key) || cell[key] === undefined)
      omit.push([...path, key])
  }

  const entries: [string, unknown][] = []
  for (const [key, value] of Object.entries(cell)) {
    if (value === undefined) continue
    if (Object.hasOwn(template, key)) {
      const original = template[key]
      if (isEqual(value, original)) continue
      if (isCellObject(value) && isCellObject(original)) {
        const fields = changedFields(value, original, [...path, key], omit)
        if (Object.keys(fields).length) entries.push([key, fields])
        continue
      }
    }
    entries.push([key, value])
  }
  return Object.fromEntries(entries)
}

function overlayFields(template: CellFields, values: CellFields): CellFields {
  const overrides = Object.entries(values).map(([key, value]) => {
    const original = Object.hasOwn(template, key) ? template[key] : undefined
    return [
      key,
      isCellObject(original) && isCellObject(value)
        ? overlayFields(original, value)
        : value,
    ]
  })
  return { ...template, ...Object.fromEntries(overrides) }
}

export function compactCell(
  cell: CellFields,
  templateName: string | undefined,
  template: CellFields | undefined,
): TemplateCell {
  if (templateName === undefined) return { values: cell }
  if (!template) throw new Error(`找不到图元模板：${templateName}`)
  const omit: string[][] = []
  const values = changedFields(cell, template, [], omit)
  return omit.length
    ? { template: templateName, values, omit }
    : { template: templateName, values }
}

export function expandCell(
  encoded: TemplateCell,
  template: CellFields | undefined,
): CellFields {
  if (encoded.template === undefined) {
    if (encoded.omit?.length) throw new Error('缺少省略字段所引用的图元模板')
    return structuredClone(encoded.values)
  }
  if (!template) throw new Error(`找不到图元模板：${encoded.template}`)
  const cell = structuredClone(overlayFields(template, encoded.values))
  for (const path of encoded.omit ?? []) {
    if (!path.length) throw new Error('图元模板的省略路径无效')
    let parent = cell
    for (const [index, key] of path.entries()) {
      if (!Object.hasOwn(parent, key)) throw new Error('图元模板的省略路径无效')
      if (index === path.length - 1) {
        delete parent[key]
      } else {
        const next = parent[key]
        if (!isCellObject(next)) throw new Error('图元模板的省略路径无效')
        parent = next
      }
    }
  }
  return cell
}

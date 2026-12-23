import type { BlockData } from '@/lib/schemas/stencil'

type ParameterDefinition = Pick<
  BlockData,
  'blockType' | 'paramValues' | 'paramOptions'
>

const inputSymbols: Record<string, RegExp> = {
  Sum: /^[+-]+$/,
  Add: /^[+-]*$/,
  Product: /^[*/]*$/,
}

export function parameterRules(definition: ParameterDefinition, key: string) {
  const options = definition.paramOptions?.[key] ?? []
  const pattern =
    key === 'Inputs' ? inputSymbols[definition.blockType]?.source : undefined
  return { options, pattern }
}

export function enumParameterError(
  field: string,
  value: string,
  options: string[],
) {
  if (options.length && !options.includes(value))
    return `${field} 的值“${value}”无效，可选值：${options.join('、')}`
}

function parameterError(
  definition: ParameterDefinition,
  key: string,
  raw: string,
) {
  if (!Object.hasOwn(definition.paramValues, key))
    return `未知参数：${definition.blockType}.${key}`
  const { options, pattern } = parameterRules(definition, key)
  const value = options.length ? raw : raw.trim()
  const field = `${definition.blockType}.${key}`
  const invalidOption = enumParameterError(field, value, options)
  if (invalidOption) return invalidOption
  if (pattern && !new RegExp(pattern).test(value)) {
    const symbols = definition.blockType === 'Product' ? '* 或 /' : '+ 或 -'
    return `${field} 的值“${raw}”无效，只能填写 ${symbols}${definition.blockType === 'Sum' ? '，至少一个符号' : ''}`
  }
}

export function blockParameterErrors(
  definition: ParameterDefinition,
  values = definition.paramValues,
) {
  return Object.entries(values).flatMap(([key, raw]) => {
    const error = parameterError(definition, key, raw)
    return error ? [error] : []
  })
}

export function parseBlockParameter(
  definition: ParameterDefinition,
  key: string,
  raw: string,
) {
  const error = parameterError(definition, key, raw)
  if (error) throw new Error(error)
  return definition.paramOptions?.[key]?.length ? raw : raw.trim()
}

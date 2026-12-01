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

export function parseBlockParameter(
  definition: ParameterDefinition,
  key: string,
  raw: string,
) {
  if (!Object.hasOwn(definition.paramValues, key))
    throw new Error(`未知参数：${definition.blockType}.${key}`)
  const { options, pattern } = parameterRules(definition, key)
  const value = options.length ? raw : raw.trim()
  if (options.length && !options.includes(value)) {
    throw new Error(
      `${definition.blockType}.${key} 可选值：${options.join('、')}`,
    )
  }
  if (pattern && !new RegExp(pattern).test(value)) {
    const symbols = definition.blockType === 'Product' ? '* 或 /' : '+ 或 -'
    throw new Error(
      `${definition.blockType}.${key} 只能填写 ${symbols}${definition.blockType === 'Sum' ? '，至少一个符号' : ''}`,
    )
  }
  return value
}

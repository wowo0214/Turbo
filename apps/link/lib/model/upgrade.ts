import { enumParameterError } from '@/lib/graph/params/block-parameter-rules'
import type { EntryGraphModel } from '@/lib/schemas/graph-model'
import type { BlockCatalog } from '@/lib/schemas/stencil'

// @agent upgradeModelToV<N> 只能新增。已发布的迁移函数必须保留，禁止修改、重命名或删除。
// @agent 已发布的迁移如需修正，在下一版本新增补偿步骤，以便追溯历史行为。
// 数据库模型与按原目录展开的文件在这里都已是完整图。
export function upgradeModelToV2(
  source: EntryGraphModel,
  target: BlockCatalog,
) {
  if (source.catalogVersion !== 1 || target.version !== 2)
    throw new Error('仅支持从模块库 v1 升级到 v2')
  const graphModel = structuredClone(source)
  const definitions = new Map(target.blocks.map((block) => [block.type, block]))
  let changes = 0
  for (const layer of Object.values(graphModel.subGraphs)) {
    for (const cell of layer.graphJson.cells) {
      const data = cell.data
      if (!data?.type || cell.shape === 'edge') continue
      const definition = definitions.get(data.type)
      if (!definition) throw new Error(`模块库 v2 缺少模块：${data.type}`)
      const values = data.paramValues
      if (!values) continue
      for (const [key, parameter] of Object.entries(definition.parameters)) {
        const before = values[key]
        if (before === undefined) continue
        let after = before
        if (
          definition.type === 'GainBlock' &&
          key === 'Multiplication' &&
          before === 'Element-wise(K.*u)'
        )
          after = 'Element-wise(.*)'
        if (definition.type === 'SerialBidirectionalBlock') {
          if (key === 'Parity' && before === 'None') after = 'none'
          if (key === 'DataBits' && before === '1') after = '8'
        }
        const error = enumParameterError(
          `${definition.type}.${key}`,
          after,
          parameter.options ?? [],
        )
        if (error)
          throw new Error(
            `${layer.name} / ${typeof cell.attrs?.label?.text === 'string' ? cell.attrs.label.text : (cell.id ?? definition.type)}：${error}`,
          )
        if (before !== after) {
          values[key] = after
          changes++
        }
      }
    }
  }
  graphModel.catalogVersion = target.version
  return { graphModel, changes }
}

export function upgradeModelToV3(source: EntryGraphModel) {
  if (source.catalogVersion !== 2)
    throw new Error('仅支持从模块库 v2 升级到 v3')
  const graphModel = structuredClone(source)
  let changes = 0
  for (const layer of Object.values(graphModel.subGraphs)) {
    for (const cell of layer.graphJson.cells) {
      if (
        cell.shape === 'edge' ||
        !cell.data ||
        !Object.hasOwn(cell.data, 'level')
      )
        continue
      delete cell.data.level
      changes++
    }
  }
  graphModel.catalogVersion = 3
  return { graphModel, changes }
}

type LoadCatalog = (version: number) => Promise<BlockCatalog>
type UpgradeStep = (
  source: EntryGraphModel,
  loadCatalog: LoadCatalog,
) => { graphModel: EntryGraphModel } | Promise<{ graphModel: EntryGraphModel }>

// @agent 注册表只追加新版本。键 N 对应 v(N-1) → vN，禁止替换已有版本的映射。
const upgrades: ReadonlyMap<number, UpgradeStep> = new Map<number, UpgradeStep>(
  [
    [
      2,
      async (source, loadCatalog) =>
        upgradeModelToV2(source, await loadCatalog(2)),
    ],
    [3, upgradeModelToV3],
  ],
)

export async function upgradeModelCatalog(
  source: EntryGraphModel,
  targetVersion: number,
  loadCatalog: LoadCatalog,
) {
  const current = source.catalogVersion
  if (
    current === undefined ||
    !Number.isSafeInteger(current) ||
    current < 1 ||
    !Number.isSafeInteger(targetVersion) ||
    targetVersion < current
  )
    throw new Error('不支持此模块库升级路径')

  let model = source
  for (let next = current + 1; next <= targetVersion; next++) {
    const upgrade = upgrades.get(next)
    if (!upgrade) throw new Error(`缺少模块库 v${next - 1} → v${next} 的迁移`)
    model = (await upgrade(model, loadCatalog)).graphModel
    if (model.catalogVersion !== next)
      throw new Error(`迁移未返回模块库 v${next} 的模型`)
  }
  return model
}

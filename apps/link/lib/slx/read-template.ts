import { fetchBlockResources } from '@/lib/client/blocks'
import { packLinkModel } from '@/lib/client/link-file'
import { useConfigStore } from '@/store/configStore'
import { DEFAULT_INTERPRETER_CONFIG } from '@/store/interpreterStore'
import { buildSlxModel } from './build-model'
import { readSlxModel } from './read-model'

export async function readSlxTemplate(file: File) {
  const slx = await readSlxModel(file)
  const resources = await fetchBlockResources(new AbortController().signal)
  const { graphModel, skippedBlocks, skippedEdges } = await buildSlxModel(
    slx,
    resources,
    useConfigStore.getState().autoLayoutAlgorithm,
  )
  const names = skippedBlocks.slice(0, 5).join('、')
  if (
    !Object.values(graphModel.subGraphs).some((graph) =>
      graph.graphJson.cells.some((cell) => cell.shape !== 'edge'),
    )
  ) {
    throw new Error(
      names ? `SLX 文件没有可导入的模块：${names}` : 'SLX 文件没有可导入的模块',
    )
  }
  const model = await packLinkModel({
    graphModel: { ...graphModel, catalogVersion: resources.version },
    config: { ...DEFAULT_INTERPRETER_CONFIG, ...slx.solver },
  })
  const warning =
    skippedBlocks.length || skippedEdges
      ? `跳过 ${skippedBlocks.length} 个模块${names ? `（${names}）` : ''}、${skippedEdges} 条连线`
      : undefined
  return { model, warning }
}

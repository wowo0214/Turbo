// Run from the Link model directory with WebMCP enabled.
// Resume a pending build with {modelId, choices: [{refs, parameter, requested, applied, reason}]}.
export async function buildPid18(
  name = '经典 PID 闭环 · 18 模块验收',
  { modelId, choices = [], save = false } = {},
) {
  const context = document.modelContext
  if (!context?.getTools) throw new Error('WebMCP 未启用')
  const calls = []
  async function invoke(toolName, input = {}) {
    const deadline = performance.now() + 30000
    while (performance.now() < deadline) {
      const tool = (await context.getTools()).find(
        (entry) => entry.name === toolName,
      )
      if (tool) {
        calls.push(toolName)
        const raw = await context.executeTool(tool, input)
        const result = typeof raw === 'string' ? JSON.parse(raw) : raw
        if (!result) throw new Error(toolName + ' 未收到结果')
        if (
          result.error &&
          !(
            toolName === 'link_apply_edits' &&
            result.error === 'PARAMETER_CHOICE_REQUIRED'
          )
        )
          throw new Error(toolName + ': ' + JSON.stringify(result), {
            cause: result,
          })
        return result
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error('等待工具超时：' + toolName)
  }

  // Coordinates are centers in diagram space.
  const block = (ref, type, label, x, y, parameters = {}) => ({
    ref,
    type,
    label,
    x,
    y,
    parameters,
  })
  const nodes = [
    block('r', 'StepBlock', 'Reference', 100, 300, {
      Time: '1',
      Before: '0',
      After: '1',
    }),
    block('e', 'SumBlock', 'Error', 290, 300, { Inputs: '+-' }),
    block('p', 'GainBlock', 'Kp', 530, 110, { Gain: '2' }),
    block('ki', 'GainBlock', 'Ki', 530, 300, { Gain: '1' }),
    block('i', 'IntegratorBlock', 'Integral', 725, 300, {
      InitialCondition: '0',
    }),
    block('kd', 'GainBlock', 'Kd', 530, 490, { Gain: '0.2' }),
    block('d', 'TransferFcnBlock', 'Filtered D', 725, 490, {
      Numerator: '[1 0]',
      Denominator: '[0.05 1]',
    }),
    block('pid', 'AddBlock', 'PID sum', 920, 300, { Inputs: '+++' }),
    block('sat', 'SaturationBlock', 'Actuator limit', 1100, 300, {
      LowerLimit: '-3',
      UpperLimit: '3',
    }),
    block('load', 'StepBlock', 'Load step', 1110, 100, {
      Time: '6',
      Before: '0',
      After: '0.15',
    }),
    block('u', 'AddBlock', 'Plant input', 1300, 300, { Inputs: '++' }),
    block('plant', 'TransferFcnBlock', 'Plant', 1500, 300, {
      Numerator: '[1]',
      Denominator: '[1 2 1]',
    }),
    block('h', 'GainBlock', 'Sensor', 1430, 720, { Gain: '1' }),
    block('mux', 'MuxBlock', 'Reference and output', 1710, 120, {
      Inputs: '2',
    }),
    block('yScope', 'ScopeBlock', 'Tracking scope', 1900, 120),
    block('uScope', 'ScopeBlock', 'Control scope', 1270, 470),
    block('eScope', 'ScopeBlock', 'Error scope', 380, 650),
    block('dScope', 'ScopeBlock', 'Derivative scope', 925, 610),
  ]
  const wire = (source, target, input = 'i1') => ({
    from: { node: source, port: 'o1' },
    to: { node: target, port: input },
  })
  const connections = [
    wire('r', 'e'),
    wire('h', 'e', 'i2'),
    wire('e', 'p'),
    wire('e', 'ki'),
    wire('e', 'kd'),
    wire('e', 'eScope'),
    wire('ki', 'i'),
    wire('kd', 'd'),
    wire('p', 'pid'),
    wire('i', 'pid', 'i2'),
    wire('d', 'pid', 'i3'),
    wire('d', 'dScope'),
    wire('pid', 'sat'),
    wire('sat', 'u'),
    wire('sat', 'uScope'),
    wire('load', 'u', 'i2'),
    wire('u', 'plant'),
    wire('plant', 'h'),
    wire('r', 'mux'),
    wire('plant', 'mux', 'i2'),
    wire('mux', 'yScope'),
  ]
  const description =
    '并联 PID 闭环；Kp=2、Ki=1、Kd=0.2，微分滤波时间常数 0.05 s。二阶对象 1/(s+1)^2，单位负反馈，执行器限幅 ±3，6 s 时加入 0.15 的负载扰动。四个示波器观察跟踪、控制量、误差和微分项。'
  const created =
    modelId == null
      ? await invoke('link_create_model', { name, description })
      : { modelId }
  const empty = await invoke('link_get_model_state')
  if (
    empty.modelId !== created.modelId ||
    empty.nodes.length ||
    empty.edges.length
  )
    throw new Error('当前画布不是刚创建的空白模型')
  const catalog = await invoke('link_search_blocks', { query: '' })
  const types = new Set(catalog.map((b) => b.type))
  for (const n of nodes)
    if (!types.has(n.type)) throw new Error('目录缺少 ' + n.type)
  for (const { refs, parameter, requested, applied, reason } of choices) {
    for (const ref of refs) {
      const node = nodes.find((n) => n.ref === ref)
      if (!node) throw new Error('未知节点引用：' + ref)
      node.parameters[parameter] = { requested, applied, reason }
    }
  }
  const edit = {
    modelId: created.modelId,
    layerId: empty.layerId,
    requestId: crypto.randomUUID(),
    nodes,
    connections,
  }
  const receipt = await invoke('link_apply_edits', edit)

  if (receipt.error)
    return {
      ...receipt,
      modelId: created.modelId,
      name: empty.modelName,
      calls,
    }
  if (!receipt.arranged)
    await invoke('link_auto_arrange', {
      modelId: created.modelId,
      layerId: empty.layerId,
    })

  function verify(state) {
    if (
      state.modelId !== created.modelId ||
      state.layerId !== empty.layerId ||
      state.nodes.length !== nodes.length ||
      state.edges.length !== connections.length
    )
      throw new Error('模型、图层或图元数量不匹配')
    const byId = new Map(state.nodes.map((n) => [n.id, n]))
    for (const spec of nodes) {
      const actual = byId.get(receipt.nodes[spec.ref])
      if (
        actual?.type !== spec.type ||
        actual.label !== spec.label ||
        Object.entries(spec.parameters).some(
          ([k, v]) =>
            actual.parameters[k] !== (typeof v === 'string' ? v : v.applied),
        )
      )
        throw new Error('节点校验失败：' + spec.ref)
    }
    const edges = new Map(state.edges.map((e) => [e.id, e]))
    let branches = 0
    for (const [index, wire] of connections.entries()) {
      const edge = edges.get(receipt.edges[index])
      let src = edge?.source
      if (edges.has(src?.cell)) branches++
      const visited = new Set()
      while (src && edges.has(src.cell)) {
        if (visited.has(src.cell)) throw new Error('分支引用成环')
        visited.add(src.cell)
        src = edges.get(src.cell).source
      }
      if (
        src?.cell !== receipt.nodes[wire.from.node] ||
        src.port !== wire.from.port ||
        edge.target.cell !== receipt.nodes[wire.to.node] ||
        edge.target.port !== wire.to.port
      )
        throw new Error('端口连线校验失败：' + index)
    }
    return {
      nodes: nodes.length,
      edges: connections.length,
      branches,
      feedback: 'Sensor.o1 → Error.i2',
    }
  }
  const checked = verify(await invoke('link_get_model_state'))
  const result = {
    modelId: created.modelId,
    name: empty.modelName,
    ...checked,
    fallbacks: receipt.fallbacks,
    calls,
  }
  if (!save) return result
  const saved = await invoke('link_save_model', {
    modelId: created.modelId,
    returnToDirectory: true,
  })
  if (!saved.returnedToDirectory)
    throw new Error('保存后仍在编辑器', { cause: saved })
  await invoke('link_open_model', { modelId: created.modelId })
  verify(await invoke('link_get_model_state'))
  return { ...result, revision: saved.revision }
}

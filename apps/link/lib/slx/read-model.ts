import { Unzip, UnzipInflate } from 'fflate'
import type { InterpreterConfig } from '@/lib/schemas/graph-model'

const MAX_FILE_BYTES = 16 * 1024 * 1024
const MAX_XML_BYTES = 8 * 1024 * 1024
const MAX_TOTAL_XML_BYTES = 24 * 1024 * 1024
const MAX_ZIP_ENTRIES = 4096
const ZIP_CHUNK_BYTES = 16 * 1024
const MAX_SUBSYSTEM_DEPTH = 32
const DIAGRAM_PATH = 'simulink/blockdiagram.xml'
const DEFAULTS_PATH = 'simulink/bddefaults.xml'
const CONFIG_INFO_PATH = 'simulink/configSetInfo.xml'
const DEFAULT_CONFIG_PATH = 'simulink/configSet0.xml'
const FIXED_SOLVERS = new Set([
  'fixedstepauto',
  'fixedstepdiscrete',
  'ode1',
  'ode2',
  'ode3',
  'ode4',
  'ode5',
  'ode8',
  'ode14x',
])

type SlxPoint = { x: number; y: number }
type SlxParameters = Record<string, string>
type SlxDefaults = {
  block: SlxParameters
  parameters: Map<string, SlxParameters>
}

type SlxBlock = {
  sid: string
  type: string
  name: string
  sourceBlock?: string
  portNumber?: number
  position: (SlxPoint & { width?: number; height?: number }) | null
  parameters: SlxParameters
  rotation?: number
  flip?: boolean
  subsystem?: SlxModel
}

type SlxEndpoint = { sid: string; port: number }
type SlxEdge = { source: SlxEndpoint; target: SlxEndpoint; points?: SlxPoint[] }
type SlxModel = {
  blocks: SlxBlock[]
  edges: SlxEdge[]
  skippedEdges: number
  solver?: Partial<InterpreterConfig>
}

function readZipXml(bytes: Uint8Array): Map<string, string> {
  let entries = 0
  let totalSize = 0
  const files = new Map<string, string>()
  const unzip = new Unzip((entry) => {
    if (++entries > MAX_ZIP_ENTRIES) throw new Error('SLX 文件包含太多条目')
    const path = entry.name
    if (
      path !== DIAGRAM_PATH &&
      path !== DEFAULTS_PATH &&
      !/^simulink\/(?:systems\/[\w-]+|configSet(?:Info|\d+))\.xml$/.test(path)
    )
      return
    if (files.has(path)) throw new Error(`SLX 包含重复的 ${path}`)

    const checkSize = (size: number) => {
      if (size > MAX_XML_BYTES) throw new Error(`SLX 内的 ${path} 超过 8 MB`)
    }
    checkSize(entry.originalSize ?? 0)
    const decoder = new TextDecoder('utf-8', { fatal: true })
    const parts: string[] = []
    let size = 0
    entry.ondata = (error, chunk, final) => {
      if (error) throw error
      size += chunk.length
      checkSize(size)
      totalSize += chunk.length
      if (totalSize > MAX_TOTAL_XML_BYTES)
        throw new Error('SLX 内的模型 XML 总大小超过 24 MB')
      parts.push(decoder.decode(chunk, { stream: !final }))
      if (final) files.set(path, parts.join(''))
    }
    entry.start()
  })
  unzip.register(UnzipInflate)
  for (let offset = 0; offset < bytes.length; offset += ZIP_CHUNK_BYTES) {
    const end = offset + ZIP_CHUNK_BYTES
    unzip.push(bytes.subarray(offset, end), end >= bytes.length)
  }
  return files
}

function parseXml(xml: string): Element {
  if (/<!DOCTYPE\b/i.test(xml)) throw new Error('SLX XML 包含不支持的文档类型')
  const document = new DOMParser().parseFromString(xml, 'application/xml')
  if (document.getElementsByTagName('parsererror').length > 0) {
    throw new Error('SLX 内的 XML 格式无效')
  }
  return document.documentElement
}

function child(element: Element, tag: string): Element | undefined {
  return Array.from(element.children).find((item) => item.localName === tag)
}

function property(element: Element, name: string): string | undefined {
  return Array.from(element.children)
    .find(
      (item) => item.localName === 'P' && item.getAttribute('Name') === name,
    )
    ?.textContent?.trim()
}

function readProperties(element?: Element): SlxParameters {
  return Object.fromEntries(
    Array.from(element?.children ?? []).flatMap((item) => {
      const name = item.localName === 'P' && item.getAttribute('Name')
      return name ? [[name, item.textContent?.trim() ?? '']] : []
    }),
  )
}

function readDefaults(xml: string | undefined): SlxDefaults {
  const parameters = new Map<string, SlxParameters>()
  if (!xml) return { block: {}, parameters }

  const defaults = parseXml(xml)
  const blockParameters = child(defaults, 'BlockParameterDefaults')
  for (const item of blockParameters?.children ?? []) {
    const type = item.getAttribute('BlockType')
    if (item.localName === 'Block' && type)
      parameters.set(type, readProperties(item))
  }
  return { block: readProperties(child(defaults, 'BlockDefaults')), parameters }
}

function readSolver(
  files: Map<string, string>,
): Partial<InterpreterConfig> | undefined {
  const configInfoXml = files.get(CONFIG_INFO_PATH)
  const active =
    configInfoXml &&
    Array.from(parseXml(configInfoXml).children).find(
      (item) =>
        item.localName === 'ConfigSet' &&
        item.getAttribute('Active')?.toLowerCase() === 'true',
    )
  const activePath = active
    ? active.getAttribute('PartName')?.replace(/^\//, '')
    : undefined
  const configXml = files.get(activePath || DEFAULT_CONFIG_PATH)
  if (!configXml) return

  const config = parseXml(configXml)
  const solver = readProperties(
    config.querySelector('Object[ClassName="Simulink.SolverCC"]') ?? undefined,
  )
  const data = readProperties(
    config.querySelector('Object[ClassName="Simulink.DataIOCC"]') ?? undefined,
  )
  const name = solver.SolverName || solver.Solver
  const solverName = name?.toLowerCase()
  const solverType = solver.SolverType?.toLowerCase().replace(/[^a-z]/g, '')
  const result: Partial<InterpreterConfig> = {}
  if (solverType === 'fixedstep' || solverType === 'variablestep' || name) {
    const fixed =
      solverType === 'fixedstep' ||
      (solverType !== 'variablestep' && FIXED_SOLVERS.has(solverName ?? ''))
    result.Step = fixed ? 'FixedStep' : 'VariableStep'
  }
  if (name)
    result.SimSolver =
      solverName === 'fixedstepauto' || solverName === 'variablestepauto'
        ? 'auto'
        : name

  for (const [key, value] of [
    ['SimFixedStep', solver.FixedStep],
    ['StartTime', solver.StartTime],
    ['StopTime', solver.StopTime],
    ['MaxDataPoints', data.MaxDataPoints || solver.MaxDataPoints],
    ['SimMaxStep', solver.MaxStep],
    ['SimMinStep', solver.MinStep],
    ['SimInitialStep', solver.InitialStep],
    ['SimRelTol', solver.RelTol],
    ['SimAbsTol', solver.AbsTol],
  ] as const) {
    if (value) result[key] = value
  }
  return result
}

function resolveSystem(
  system: Element,
  files: Map<string, string>,
  usedRefs: Set<string>,
): Element {
  const ref = system.getAttribute('Ref')
  if (!ref) return system
  const xml = files.get(`simulink/systems/${ref}.xml`)
  if (xml === undefined || usedRefs.has(ref))
    throw new Error(`SLX 图层引用无效：${ref}`)
  usedRefs.add(ref)
  const externalSystem = parseXml(xml)
  if (externalSystem.localName !== 'System')
    throw new Error(`SLX 图层格式无效：${ref}`)
  return externalSystem
}

function readCoordinates(value: string, count: number) {
  const coordinates = value.trim().split(/\s*,\s*|\s+/)
  if (coordinates.length !== count) return
  const values = coordinates.map((coordinate) =>
    coordinate ? Number(coordinate) : NaN,
  )
  return values.every(Number.isFinite) ? values : undefined
}

function readPosition(value: string | undefined): SlxBlock['position'] {
  const rectangle = value?.match(/^\[\s*(.*?)\s*\]$/s)?.[1]
  if (!rectangle) return null
  const coordinates = readCoordinates(rectangle, 4)
  if (!coordinates) return null
  const [x, y, right, bottom] = coordinates
  const width = right - x
  const height = bottom - y
  return {
    x,
    y,
    ...(Number.isFinite(width) && width > 0 && { width }),
    ...(Number.isFinite(height) && height > 0 && { height }),
  }
}

function readPoints(
  value: string | undefined,
  inherited: SlxPoint[],
): SlxPoint[] {
  const matrix = value?.match(/^\[\s*(.*?)\s*\]$/s)?.[1]
  if (!matrix) return inherited
  const points = [...inherited]
  let { x, y } = inherited.at(-1) ?? { x: 0, y: 0 }
  for (const row of matrix.split(';')) {
    const offset = readCoordinates(row, 2)
    if (!offset) return inherited
    x += offset[0]
    y += offset[1]
    if (!Number.isFinite(x) || !Number.isFinite(y)) return inherited
    points.push({ x, y })
  }
  return points
}

function readEndpoint(
  value: string | undefined,
  direction: 'out' | 'in',
  blockIds: Set<string>,
): SlxEndpoint | undefined {
  const match = value?.match(/^([^#]+)#(in|out):(\d+)$/)
  if (!match) return
  const [, sid, portDirection, rawPort] = match
  const port = Number(rawPort)
  if (
    portDirection === direction &&
    blockIds.has(sid) &&
    Number.isSafeInteger(port) &&
    port > 0
  ) {
    return { sid, port }
  }
}

function readSystem(
  system: Element,
  files: Map<string, string>,
  defaults: SlxDefaults,
  usedRefs: Set<string>,
  depth: number,
): SlxModel {
  if (depth > MAX_SUBSYSTEM_DEPTH) throw new Error('SLX 子系统嵌套超过 32 层')
  const root = resolveSystem(system, files, usedRefs)
  const blocks: SlxBlock[] = []
  const blockIds = new Set<string>()
  const lines: Element[] = []
  for (const item of root.children) {
    if (item.localName === 'Line') lines.push(item)
    if (item.localName !== 'Block') continue
    const sid = item.getAttribute('SID')?.trim()
    const type = item.getAttribute('BlockType')?.trim()
    if (!sid || !type || blockIds.has(sid))
      throw new Error('SLX 模块 ID 或类型无效')
    blockIds.add(sid)
    const properties = readProperties(item)
    const parameters = {
      ...defaults.parameters.get(type),
      ...readProperties(child(item, 'InstanceData')),
      ...properties,
    }
    const sourceBlock = properties.SourceBlock || properties.ReferenceBlock
    const childSystem =
      type.toLowerCase() === 'subsystem' ? child(item, 'System') : undefined
    const hasPortNumber = type === 'Inport' || type === 'Outport'
    const portNumber = hasPortNumber ? Number(parameters.Port ?? 1) : undefined
    const rotation = Number(
      properties.BlockRotation ?? defaults.block.BlockRotation,
    )
    const mirror = properties.BlockMirror ?? defaults.block.BlockMirror
    blocks.push({
      sid,
      type,
      name: item.getAttribute('Name')?.trim() || type,
      ...(sourceBlock && { sourceBlock }),
      ...(portNumber !== undefined &&
        Number.isSafeInteger(portNumber) &&
        portNumber > 0 && { portNumber }),
      position: readPosition(properties.Position),
      parameters,
      ...(Number.isFinite(rotation) && { rotation }),
      ...((mirror === 'on' || mirror === 'off') && { flip: mirror === 'on' }),
      ...(childSystem && {
        subsystem: readSystem(
          childSystem,
          files,
          defaults,
          usedRefs,
          depth + 1,
        ),
      }),
    })
  }

  const edges: SlxEdge[] = []
  let skippedEdges = 0
  for (const line of lines) {
    const source = readEndpoint(property(line, 'Src'), 'out', blockIds)
    const pending = [{ segment: line, inherited: [] as SlxPoint[] }]
    while (pending.length) {
      const { segment, inherited } = pending.pop()!
      const points = readPoints(property(segment, 'Points'), inherited)
      const branches = Array.from(segment.children).filter(
        (item) => item.localName === 'Branch',
      )
      const dst = property(segment, 'Dst')
      if (dst !== undefined || branches.length === 0) {
        const target = readEndpoint(dst, 'in', blockIds)
        if (source && target)
          edges.push({ source, target, ...(points.length && { points }) })
        else skippedEdges += 1
      }
      for (const branch of branches.reverse()) {
        pending.push({ segment: branch, inherited: points })
      }
    }
  }
  return { blocks, edges, skippedEdges }
}

async function readSlxModel(file: File): Promise<SlxModel> {
  if (file.size > MAX_FILE_BYTES) throw new Error('SLX 文件不能超过 16 MB')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (
    bytes[0] !== 0x50 ||
    bytes[1] !== 0x4b ||
    bytes[2] !== 0x03 ||
    bytes[3] !== 0x04
  ) {
    throw new Error('请选择有效的 SLX 模型文件')
  }

  const files = readZipXml(bytes)
  const diagramXml = files.get(DIAGRAM_PATH)
  if (diagramXml === undefined)
    throw new Error(`无法读取 SLX 中的 ${DIAGRAM_PATH}`)
  const diagram = parseXml(diagramXml)
  const model =
    diagram.localName === 'Model' ? diagram : child(diagram, 'Model')
  const system = model && child(model, 'System')
  if (!system) throw new Error('SLX 文件缺少模型根图')
  const defaults = readDefaults(files.get(DEFAULTS_PATH))
  const solver = readSolver(files)
  return {
    ...readSystem(system, files, defaults, new Set(), 0),
    ...(solver && { solver }),
  }
}

export { readSlxModel }
export type { SlxBlock, SlxEdge, SlxModel }

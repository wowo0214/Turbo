import { useConfigStore } from '@/store/configStore'
import type { GraphModelDTO } from '@/lib/schemas/solver-model'

// 本地服务器版
const SIMULATION_WS_URL = 'wss://stencil.top/NCSLabLink/websocketsimulatert'
// 0902 bugfix版 似乎没什么区别
// const SIMULATION_WS_URL = 'wss://stencil.top/NCSLabLink0902/websocketsimulatert'
// 本地调试版
// const SIMULATION_WS_URL = 'ws://localhost:8071/NCSLabLink/websocketsimulatert'
interface ScopeResult {
  uuid?: string
  path?: string
  name?: string
  width?: number
  height?: number
  time: number[]
  data: number[] | number[][]
}

interface SimulationResults {
  scopes: ScopeResult[]
}

interface SimulationProgress {
  message: string
  percent: number
}

interface StartSimulationOptions {
  model: GraphModelDTO
  onProgress: (progress: SimulationProgress) => void
  onResults: (results: SimulationResults) => void
}

const progressByMessage: Record<string, number> = {
  start: 10,
  generating: 20,
  generated: 30,
  compiling: 40,
  compiled: 60,
  simulating: 70,
  simulated: 90,
  saving: 93,
  finished: 99,
}

function findScopeResult(scopes: readonly ScopeResult[], scopeId: string) {
  return (
    scopes.find((scope) => scope.uuid === scopeId) ??
    scopes.find((scope) => scope.path === scopeId) ??
    null
  )
}

function getSimulationWsUrl(): string {
  const { localSolverDebugEnabled, localSolverPort } = useConfigStore.getState()
  if (!localSolverDebugEnabled) return SIMULATION_WS_URL

  const port = localSolverPort.trim() || '8071'
  return `ws://localhost:${port}/NCSLabLink/websocketsimulatert`
}

function normalizeResults(value: unknown): SimulationResults | null {
  if (!value || typeof value !== 'object') return null
  const results = value as Partial<SimulationResults>
  return Array.isArray(results.scopes) ? { scopes: results.scopes } : null
}

function messageText(value: unknown, fallback: string): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : fallback
}

function readSimulationTime(value: unknown) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim()))
    return undefined
  const time = Number(value)
  return Number.isFinite(time) ? time : undefined
}

function startSimulation({
  model,
  onProgress,
  onResults,
}: StartSimulationOptions): Promise<SimulationResults> {
  return new Promise((resolve, reject) => {
    const simulationWsUrl = getSimulationWsUrl()
    const socket = new WebSocket(simulationWsUrl)
    let completed = false

    const finish = (results: SimulationResults) => {
      completed = true
      onResults(results)
      onProgress({ message: 'finished', percent: 100 })
      resolve(results)
      socket.close(1000)
    }

    socket.onopen = () => {
      socket.send(
        JSON.stringify({
          com: 'start',
          mdlData: {
            jsonData: JSON.stringify(model),
            plantInfo: { id: model.testRig },
          },
        }),
      )
    }

    socket.onmessage = ({ data }) => {
      if (completed) return
      try {
        const message = JSON.parse(String(data)) as Record<string, unknown>
        const type = messageText(
          message.msg ?? message.message_type ?? message.type,
          'unknown',
        )

        if (type === 'error') {
          const error = new Error(
            messageText(message.error ?? message.message, '仿真失败'),
          )
          completed = true
          reject(error)
          socket.close()
          return
        }

        if (type === 'scope_update') {
          const results = normalizeResults(message.scopeData)
          if (results) onResults(results)
        }

        if (type === 'final_results') {
          const results =
            normalizeResults(message.data) ??
            normalizeResults(message.results) ??
            normalizeResults(message)
          if (!results) {
            completed = true
            reject(new Error('仿真完成，但返回结果中没有 scopes 数据'))
            socket.close()
            return
          }
          finish(results)
          return
        }

        const basePercent = progressByMessage[type]
        if (basePercent !== undefined) {
          const time =
            type === 'simulating' ? readSimulationTime(message.time) : undefined
          const timeLength = readSimulationTime(message.timeLength)
          const percent =
            time !== undefined && timeLength !== undefined && timeLength > 0
              ? Math.min(
                  90,
                  basePercent +
                    Math.max(0, Math.round((time / timeLength) * 20)),
                )
              : basePercent
          onProgress({ message: type, percent })
        }
      } catch (error) {
        console.error('无法解析仿真 WebSocket 消息', error)
      }
    }

    socket.onerror = () => {
      if (!completed) reject(new Error(`无法连接仿真服务：${simulationWsUrl}`))
    }

    socket.onclose = () => {
      if (!completed) {
        reject(new Error('仿真连接在返回最终结果前关闭，请重试'))
      }
    }
  })
}

export {
  findScopeResult,
  getSimulationWsUrl,
  SIMULATION_WS_URL,
  startSimulation,
}
export type { ScopeResult, SimulationProgress, SimulationResults }

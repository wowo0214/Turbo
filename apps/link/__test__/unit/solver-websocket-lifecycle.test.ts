import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vite-plus/test'
import {
  checkToolbarToolTarget,
  runToolbarCompilation,
  runToolbarSimulation,
} from '../../app/exchange/_components/canvas/PaperToolbar'
import {
  startCompilation,
  type CompilationProgress,
} from '../../lib/client/compilation'
import {
  startSimulation,
  type LadderUpdate,
  type SimulationProgress,
  type SimulationResults,
} from '../../lib/client/simulation'
import { useGraphStore } from '../../store/graphStore'
import { useSimulationStore } from '../../store/simulationStore'
import type { GraphModelDTO } from '../../lib/schemas/solver-model'
import type { Graph } from '@antv/x6'

type AnyFn = (...args: never[]) => unknown
type StringFn = (content: string) => void
type SimProgressFn = (progress: SimulationProgress) => void
type SimResultsFn = (results: SimulationResults) => void
type SimLadderFn = (update: LadderUpdate) => void
type CompileProgressFn = (progress: CompilationProgress) => void
type CompileWarningFn = (warning: string, blocks?: string[]) => void

vi.mock('@/assets/constant', () => import('../../assets/constant'))
vi.mock(
  '@/lib/client/compilation',
  () => import('../../lib/client/compilation'),
)
vi.mock('@/lib/client/diagram-models', () => ({
  createDiagramModel: vi.fn<AnyFn>(),
  saveModel: vi.fn<AnyFn>(),
}))
vi.mock('@/lib/client/simulation', () => import('../../lib/client/simulation'))
vi.mock('@/lib/graph/edge/committed-graph', () => ({
  captureCommittedGraph: (graph: Graph) => graph.toJSON(),
}))
vi.mock('@/lib/mcp/register', () => ({
  pageTool: vi.fn<AnyFn>(),
  registerPageTools: vi.fn<AnyFn>(),
}))
vi.mock('@/lib/model/autosave', () => ({
  getActiveModelDraft: vi.fn<AnyFn>(),
}))
vi.mock('@/lib/model/file', () => ({
  downloadLinkModel: vi.fn<AnyFn>(),
  downloadLinkTheme: vi.fn<AnyFn>(),
}))
vi.mock('@/lib/services/commonService', () => ({
  createCommonService: () => ({
    getPrimaryModifierKey: () => 'ctrlKey',
    buildGraphModelDTO: vi.fn<() => { testRig: number }>(() => ({
      testRig: 105,
    })),
  }),
}))
vi.mock('@/lib/utils', () => ({
  getModelExportName: (name: string) => name,
}))
vi.mock('@/store/configStore', () => import('../../store/configStore'))
vi.mock('@/store/graphStore', () => import('../../store/graphStore'))
vi.mock('@/store/interpreterStore', () => ({
  useInterpreterStore: {
    getState: () => ({ config: {} }),
  },
}))
vi.mock('@/store/ncslabContextStore', () => ({
  useNcslabContextStore: Object.assign(() => null, {
    getState: () => ({ context: null }),
  }),
}))
vi.mock('@/store/simulationStore', () => import('../../store/simulationStore'))
vi.mock('@/store/subGraphStore', () => ({
  saveEntryGraphModel: vi.fn<AnyFn>(),
  useSubGraphStore: Object.assign(() => null, {
    getState: () => ({
      syncGraph: vi.fn<AnyFn>(),
    }),
  }),
}))

class MockWebSocket {
  static instances: MockWebSocket[] = []
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3

  readonly url: string
  readyState = MockWebSocket.OPEN
  sent: string[] = []
  closeCalls: (number | undefined)[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  onclose: ((event: { code: number; reason: string }) => void) | null = null

  constructor(url: string) {
    this.url = url
    MockWebSocket.instances.push(this)
  }

  send(data: string) {
    this.sent.push(data)
  }

  close(code?: number) {
    this.closeCalls.push(code)
    this.readyState = MockWebSocket.CLOSED
  }

  emitMessage(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) })
  }

  emitError() {
    this.onerror?.()
  }

  emitClose(code = 1006, reason = '') {
    this.readyState = MockWebSocket.CLOSED
    this.onclose?.({ code, reason })
  }
}

const dummyModel = { testRig: 105 } as unknown as GraphModelDTO

function createFakeGraph(overrides?: {
  disposed?: boolean
  hasActiveBatch?: boolean
  inert?: boolean
  stageReady?: boolean
}) {
  const disposed = overrides?.disposed ?? false
  const hasActiveBatch = overrides?.hasActiveBatch ?? false
  const inert = overrides?.inert ?? false
  const stageReady = overrides?.stageReady ?? true

  return {
    disposed,
    toJSON: () => ({ cells: [] }),
    getCellById: () => null,
    model: {
      hasActiveBatch: () => hasActiveBatch,
    },
    container: {
      closest: (selector: string) => {
        if (selector === '[inert]') return inert ? {} : null
        if (selector === '[data-workspace-stage="ready"]')
          return stageReady ? {} : null
        return null
      },
    },
  } as unknown as Graph
}

describe('solver WebSocket lifecycle and PaperToolbar guards', () => {
  beforeEach(() => {
    MockWebSocket.instances = []
    vi.stubGlobal('WebSocket', MockWebSocket)
    vi.stubGlobal('document', { querySelector: () => null })
    useSimulationStore.setState(useSimulationStore.getInitialState())
    useGraphStore.setState(useGraphStore.getInitialState())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  describe('startSimulation', () => {
    test('rejects immediately without opening a WebSocket when signal is already aborted', async () => {
      const controller = new AbortController()
      controller.abort()

      const onProgress = vi.fn<SimProgressFn>()
      const onResults = vi.fn<SimResultsFn>()

      await expect(
        startSimulation({
          model: dummyModel,
          signal: controller.signal,
          onProgress,
          onResults,
        }),
      ).rejects.toMatchObject({ name: 'AbortError' })

      expect(MockWebSocket.instances).toHaveLength(0)
      expect(onProgress).not.toHaveBeenCalled()
      expect(onResults).not.toHaveBeenCalled()
    })

    test('closes WebSocket with 1000 on abort and drops subsequent messages', async () => {
      const controller = new AbortController()
      const onProgress = vi.fn<SimProgressFn>()
      const onResults = vi.fn<SimResultsFn>()
      const onLadderUpdate = vi.fn<SimLadderFn>()

      const promise = startSimulation({
        model: dummyModel,
        signal: controller.signal,
        onProgress,
        onResults,
        onLadderUpdate,
      })

      expect(MockWebSocket.instances).toHaveLength(1)
      const socket = MockWebSocket.instances[0]

      socket.emitMessage({ msg: 'simulating', time: 1, timeLength: 10 })
      expect(onProgress).toHaveBeenCalledTimes(1)

      controller.abort()
      await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
      expect(socket.closeCalls).toEqual([1000])

      socket.emitMessage({
        msg: 'scope_update',
        scopeData: { scopes: [{ uuid: 's1', time: [0], data: [1] }] },
      })
      socket.emitMessage({
        msg: 'ladder_update',
        runId: 'run-1',
        time: 1,
        controllers: [],
      })
      socket.emitMessage({
        msg: 'final_results',
        data: { scopes: [{ uuid: 's1', time: [0], data: [1] }] },
      })
      socket.emitClose(1000, 'normal')

      expect(onProgress).toHaveBeenCalledTimes(1)
      expect(onResults).not.toHaveBeenCalled()
      expect(onLadderUpdate).not.toHaveBeenCalled()
    })

    test('removes abort listener once settled by final_results', async () => {
      const controller = new AbortController()
      const removeSpy = vi.spyOn(controller.signal, 'removeEventListener')
      const onProgress = vi.fn<SimProgressFn>()
      const onResults = vi.fn<SimResultsFn>()

      const promise = startSimulation({
        model: dummyModel,
        signal: controller.signal,
        onProgress,
        onResults,
      })

      const socket = MockWebSocket.instances[0]
      socket.emitMessage({
        msg: 'final_results',
        data: { scopes: [{ uuid: 's1', time: [0], data: [1] }] },
      })

      await expect(promise).resolves.toEqual({
        scopes: [{ uuid: 's1', time: [0], data: [1] }],
      })
      expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function))
      expect(socket.closeCalls).toEqual([1000])

      controller.abort()
      expect(socket.closeCalls).toEqual([1000])
    })

    test('removes abort listener on error and ignores post-abort socket error/close', async () => {
      const controller = new AbortController()
      const removeSpy = vi.spyOn(controller.signal, 'removeEventListener')
      const onProgress = vi.fn<SimProgressFn>()
      const onResults = vi.fn<SimResultsFn>()

      const promise = startSimulation({
        model: dummyModel,
        signal: controller.signal,
        onProgress,
        onResults,
      })

      const socket = MockWebSocket.instances[0]
      socket.emitMessage({ msg: 'error', error: 'sim failed' })
      await expect(promise).rejects.toThrow('sim failed')
      expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function))

      const controller2 = new AbortController()
      const promise2 = startSimulation({
        model: dummyModel,
        signal: controller2.signal,
        onProgress,
        onResults,
      })
      const socket2 = MockWebSocket.instances[1]
      controller2.abort()
      await expect(promise2).rejects.toMatchObject({ name: 'AbortError' })
      socket2.emitError()
      socket2.emitClose(1006, 'aborted')
      expect(socket2.closeCalls).toEqual([1000])
    })
  })

  describe('startCompilation', () => {
    test('rejects immediately without opening a WebSocket when signal is already aborted', async () => {
      const controller = new AbortController()
      controller.abort()

      const onProgress = vi.fn<CompileProgressFn>()
      const onWarning = vi.fn<CompileWarningFn>()

      await expect(
        startCompilation({
          model: dummyModel,
          signal: controller.signal,
          onProgress,
          onWarning,
        }),
      ).rejects.toMatchObject({ name: 'AbortError' })

      expect(MockWebSocket.instances).toHaveLength(0)
      expect(onProgress).not.toHaveBeenCalled()
      expect(onWarning).not.toHaveBeenCalled()
    })

    test('closes WebSocket with 1000 on abort and ignores subsequent frames', async () => {
      const controller = new AbortController()
      const onProgress = vi.fn<CompileProgressFn>()
      const onWarning = vi.fn<CompileWarningFn>()

      const promise = startCompilation({
        model: dummyModel,
        signal: controller.signal,
        onProgress,
        onWarning,
      })

      const socket = MockWebSocket.instances[0]
      socket.emitMessage({ msg: 'compiling' })
      expect(onProgress).toHaveBeenCalledTimes(1)

      controller.abort()
      await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
      expect(socket.closeCalls).toEqual([1000])

      socket.emitMessage({ msg: 'warning', message: 'late warning' })
      socket.emitMessage({ msg: 'finished' })
      socket.emitClose(1000, 'normal')

      expect(onProgress).toHaveBeenCalledTimes(1)
      expect(onWarning).not.toHaveBeenCalled()
    })

    test('ignores messages arriving after finished or error during close handshake', async () => {
      const onProgress = vi.fn<CompileProgressFn>()
      const onWarning = vi.fn<CompileWarningFn>()

      const promise = startCompilation({
        model: dummyModel,
        onProgress,
        onWarning,
      })

      const socket = MockWebSocket.instances[0]
      socket.emitMessage({ msg: 'finished' })
      await expect(promise).resolves.toBeUndefined()
      expect(socket.closeCalls).toEqual([1000])

      socket.emitMessage({ msg: 'compiling' })
      socket.emitMessage({ msg: 'warning', message: 'after finish' })
      socket.emitMessage({ msg: 'error', error: 'after finish' })

      expect(onProgress).toHaveBeenCalledTimes(1)
      expect(onProgress).toHaveBeenCalledWith({
        message: '编译完成',
        percent: 100,
      })
      expect(onWarning).not.toHaveBeenCalled()

      const onProgress2 = vi.fn<CompileProgressFn>()
      const onWarning2 = vi.fn<CompileWarningFn>()
      const promise2 = startCompilation({
        model: dummyModel,
        onProgress: onProgress2,
        onWarning: onWarning2,
      })

      const socket2 = MockWebSocket.instances[1]
      socket2.emitMessage({ msg: 'error', error: 'compile failed' })
      await expect(promise2).rejects.toThrow('compile failed')

      socket2.emitMessage({ msg: 'compiling' })
      socket2.emitMessage({ msg: 'warning', message: 'after error' })
      expect(onProgress2).not.toHaveBeenCalled()
      expect(onWarning2).not.toHaveBeenCalled()
    })
  })

  describe('PaperToolbar batch and abort guards', () => {
    test('checkToolbarToolTarget throws EDITOR_BUSY when graph.model.hasActiveBatch() is true', () => {
      const busyGraph = createFakeGraph({ hasActiveBatch: true })
      expect(() =>
        checkToolbarToolTarget({
          expected: 42,
          modelId: 42,
          graph: busyGraph,
          saveInFlight: false,
        }),
      ).toThrow('EDITOR_BUSY')

      const disposedGraph = createFakeGraph({
        disposed: true,
        hasActiveBatch: true,
      })
      expect(() =>
        checkToolbarToolTarget({
          expected: 42,
          modelId: 42,
          graph: disposedGraph,
          saveInFlight: false,
        }),
      ).toThrow('EDITOR_INACTIVE')

      const readyGraph = createFakeGraph()
      expect(() =>
        checkToolbarToolTarget({
          expected: 42,
          modelId: 42,
          graph: readyGraph,
          saveInFlight: true,
        }),
      ).toThrow('SAVE_BUSY')

      expect(() =>
        checkToolbarToolTarget({
          expected: 42,
          modelId: 42,
          graph: readyGraph,
          saveInFlight: false,
        }),
      ).not.toThrow()

      vi.stubGlobal('document', {
        querySelector: () => ({ checkVisibility: () => true }),
      })
      expect(() =>
        checkToolbarToolTarget({
          expected: 42,
          modelId: 42,
          graph: readyGraph,
          saveInFlight: false,
        }),
      ).toThrow('EDITOR_INACTIVE')
    })

    test('runToolbarSimulation does not clear isRunning if graph was replaced before settle', async () => {
      const oldGraph = createFakeGraph()
      const newGraph = createFakeGraph()
      useGraphStore.setState({ graph: oldGraph })
      useSimulationStore.setState({ solverStatus: 'connected' })

      const controller = new AbortController()
      const message = {
        success: vi.fn<StringFn>(),
        error: vi.fn<StringFn>(),
      }

      const runPromise = runToolbarSimulation({
        graph: oldGraph,
        userId: 1,
        signal: controller.signal,
        message,
      })

      useGraphStore.setState({ graph: newGraph })
      useSimulationStore.setState({ isRunning: true })
      controller.abort()
      await runPromise

      expect(useSimulationStore.getState().isRunning).toBe(true)
      expect(message.error).not.toHaveBeenCalled()
    })

    test('runToolbarSimulation suppresses error toast and setError when aborted', async () => {
      const graph = createFakeGraph()
      useGraphStore.setState({ graph })
      useSimulationStore.setState({ solverStatus: 'connected' })

      const controller = new AbortController()
      const message = {
        success: vi.fn<StringFn>(),
        error: vi.fn<StringFn>(),
      }

      const runPromise = runToolbarSimulation({
        graph,
        userId: 1,
        signal: controller.signal,
        message,
      })

      expect(MockWebSocket.instances).toHaveLength(1)
      controller.abort()
      await runPromise

      expect(message.error).not.toHaveBeenCalled()
      expect(message.success).not.toHaveBeenCalled()
      expect(useSimulationStore.getState().error).toBeNull()
      expect(useSimulationStore.getState().isRunning).toBe(false)
    })

    test('runToolbarSimulation records error when active and not aborted', async () => {
      const graph = createFakeGraph()
      useGraphStore.setState({ graph })
      useSimulationStore.setState({ solverStatus: 'connected' })

      const controller = new AbortController()
      const message = {
        success: vi.fn<StringFn>(),
        error: vi.fn<StringFn>(),
      }

      const runPromise = runToolbarSimulation({
        graph,
        userId: 1,
        signal: controller.signal,
        message,
      })

      MockWebSocket.instances[0].emitMessage({
        msg: 'error',
        error: 'solver exploded',
      })
      await runPromise

      expect(message.error).toHaveBeenCalledWith('solver exploded')
      expect(useSimulationStore.getState().error).toBe('solver exploded')
      expect(useSimulationStore.getState().isRunning).toBe(false)
    })

    test('runToolbarCompilation suppresses error toast and disconnect status when aborted', async () => {
      const graph = createFakeGraph()
      useGraphStore.setState({ graph })
      useSimulationStore.setState({ solverStatus: 'connected' })

      const controller = new AbortController()
      const message = {
        success: vi.fn<StringFn>(),
        warning: vi.fn<StringFn>(),
        error: vi.fn<StringFn>(),
      }
      const onPercent = vi.fn<(percent: number) => void>()

      const compilePromise = runToolbarCompilation({
        graph,
        userId: 1,
        modelId: 7,
        signal: controller.signal,
        message,
        onPercent,
      })

      expect(MockWebSocket.instances).toHaveLength(1)
      controller.abort()
      await compilePromise

      expect(message.error).not.toHaveBeenCalled()
      expect(message.success).not.toHaveBeenCalled()
      expect(useSimulationStore.getState().solverStatus).toBe('connected')
    })

    test('runToolbarCompilation marks disconnected and shows error when active and connection fails', async () => {
      const graph = createFakeGraph()
      useGraphStore.setState({ graph })
      useSimulationStore.setState({ solverStatus: 'connected' })

      const controller = new AbortController()
      const message = {
        success: vi.fn<StringFn>(),
        warning: vi.fn<StringFn>(),
        error: vi.fn<StringFn>(),
      }
      const onPercent = vi.fn<(percent: number) => void>()

      const compilePromise = runToolbarCompilation({
        graph,
        userId: 1,
        modelId: 7,
        signal: controller.signal,
        message,
        onPercent,
      })

      MockWebSocket.instances[0].emitError()
      await compilePromise

      expect(message.error).toHaveBeenCalledTimes(1)
      expect(useSimulationStore.getState().solverStatus).toBe('disconnected')
    })
  })
})

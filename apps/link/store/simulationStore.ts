import { create } from 'zustand'
import type {
  SimulationProgress,
  SimulationResults,
} from '@/lib/client/simulation'
import type { InterpreterConfig } from '@/lib/schemas/graph-model'

interface SimulationState {
  isRunning: boolean
  progress: SimulationProgress | null
  results: SimulationResults | null
  config: InterpreterConfig | null
  error: string | null
  openScopeIds: string[]
  setRunning: (isRunning: boolean) => void
  setProgress: (progress: SimulationProgress) => void
  setResults: (
    results: SimulationResults,
    config?: InterpreterConfig | null,
  ) => void
  setError: (error: string | null) => void
  openScope: (scopeId: string) => void
  closeScope: (scopeId: string) => void
}

const useSimulationStore = create<SimulationState>((set) => ({
  isRunning: false,
  progress: null,
  results: null,
  config: null,
  error: null,
  openScopeIds: [],
  setRunning: (isRunning) =>
    set(isRunning ? { isRunning, progress: null, error: null } : { isRunning }),
  setProgress: (progress) => set({ progress }),
  setResults: (results, config) =>
    set((state) => ({
      results,
      config: config === undefined ? state.config : config,
    })),
  setError: (error) => set({ error }),
  openScope: (scopeId) =>
    set((state) => ({
      openScopeIds: state.openScopeIds.includes(scopeId)
        ? state.openScopeIds
        : [...state.openScopeIds, scopeId],
    })),
  closeScope: (scopeId) =>
    set((state) => ({
      openScopeIds: state.openScopeIds.filter((id) => id !== scopeId),
    })),
}))

export { useSimulationStore }

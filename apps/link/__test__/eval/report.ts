export interface Trial {
  model: string
  task: string
  round: number
  passed: boolean
  errors: string[]
  durationMs: number
  tokens: number | null
  calls: string[]
}

export function summarize(
  model: string,
  trials: Trial[],
  tasks: string[],
  rounds: number,
) {
  const rows = trials.filter((row) => row.model === model)
  const total = tasks.length * rounds
  const passed = rows.filter((row) => row.passed).length
  const complete =
    total > 0 &&
    rows.length === total &&
    tasks.every((task) => {
      const seen = new Set(
        rows.filter((row) => row.task === task).map((row) => row.round),
      )
      for (let i = 1; i <= rounds; i++) if (!seen.has(i)) return false
      return true
    })
  const mean = (value: (r: Trial) => number) =>
    rows.length ? rows.reduce((s, r) => s + value(r), 0) / rows.length : null
  return {
    model,
    passed,
    total,
    complete,
    completed: rows.length,
    admitted: complete && passed === total,
    durationMs: mean((r) => r.durationMs),
    tokens: rows.some((r) => r.tokens === null)
      ? null
      : mean((r) => r.tokens ?? 0),
    tools: mean((r) => r.calls.length),
  }
}

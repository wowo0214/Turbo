import {
  Alert,
  Badge,
  Button,
  Card as AntCard,
  Collapse,
  ConfigProvider,
  Divider,
  Input,
  Select,
  theme,
  Tooltip,
} from 'antd'
import {
  CalculatorIcon,
  CheckCircleIcon,
  ChevronRightIcon,
  SettingsIcon,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { probeSolverConnection } from '@/lib/client/solver-websocket'
import { FIXED_SOLVERS, VARIABLE_SOLVERS } from '@/lib/graph/params/solvers'
import { cn } from '@/lib/utils'
import { useConfigStore } from '@/store/configStore'
import { useInterpreterStore } from '@/store/interpreterStore'
import { useSimulationStore } from '@/store/simulationStore'
import { FloatingWindow } from '../FloatingWindow'
import { SETTINGS_RADIUS, SETTINGS_THEME } from '../settings-theme'
import type { InterpreterConfig, StepType } from '@/store/interpreterStore'

type SettingsPage = 'simulation' | 'compile'

const SOLVER_LABELS = Object.fromEntries([
  ...VARIABLE_SOLVERS,
  ...FIXED_SOLVERS,
])

const SOLVER_DESCRIPTIONS: Record<string, string> = {
  auto: 'Automatically select appropriate solver based on model characteristics',
  ode45: 'Dormand-Prince explicit Runge-Kutta method for nonstiff systems',
  ode23:
    'Bogacki-Shampine method for systems with moderate accuracy requirements',
  ode113: 'Variable-order Adams method for smooth nonstiff systems',
  ode15s: 'Variable-order method for stiff differential equations',
  ode23s: 'Modified Rosenbrock formula for stiff systems',
  ode23t: 'Trapezoidal rule for moderately stiff systems',
  ode23tb: 'Implicit TR-BDF2 method for stiff systems',
  ode8: 'Fixed-step Dormand-Prince eighth-order method',
  ode5: 'Fixed-step Dormand-Prince fifth-order method',
  ode4: 'Fixed-step fourth-order Runge-Kutta method',
  ode3: 'Fixed-step Bogacki-Shampine third-order method',
  ode2: 'Fixed-step Heun second-order method',
  ode1: 'Fixed-step Euler method',
  ode14x: 'Fixed-step extrapolation method',
}

function SolverSelect({
  value,
  stepType,
  onChange,
}: {
  value: string
  stepType: StepType
  onChange: (value: string) => void
}) {
  const solvers = stepType === 'VariableStep' ? VARIABLE_SOLVERS : FIXED_SOLVERS
  return (
    <Select
      value={value}
      onChange={onChange}
      options={solvers.map(([solverValue, label]) => ({
        value: solverValue,
        label,
      }))}
      className="w-full"
      showSearch={{ optionFilterProp: 'label' }}
    />
  )
}

function SettingRow({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <label className="grid grid-cols-[112px_minmax(0,1fr)] items-center gap-3 text-sm">
      <span className="text-right text-foreground">{label}:</span>
      {children}
    </label>
  )
}

function SimulationSettings({
  config,
  onChange,
}: {
  config: InterpreterConfig
  onChange: (config: InterpreterConfig) => void
}) {
  function changeStepType(Step: StepType) {
    onChange({
      ...config,
      Step,
      SimFixedStep:
        Step === 'VariableStep'
          ? 'auto'
          : config.SimFixedStep === 'auto'
            ? '0.01'
            : config.SimFixedStep,
      SimSolver: 'auto',
    })
  }

  return (
    <div className="flex flex-col gap-4 px-5 py-2">
      <SettingRow label="步长类型">
        <Select
          value={config.Step}
          onChange={changeStepType}
          options={[
            { value: 'VariableStep', label: '可变步长' },
            { value: 'FixedStep', label: '固定步长' },
          ]}
          className="w-full"
        />
      </SettingRow>
      <SettingRow label="固定步长">
        <Input
          value={config.SimFixedStep}
          disabled={config.Step === 'VariableStep'}
          onChange={(event) =>
            onChange({ ...config, SimFixedStep: event.target.value })
          }
        />
      </SettingRow>
      <SettingRow label="求解器">
        <SolverSelect
          value={config.SimSolver}
          stepType={config.Step}
          onChange={(SimSolver) => onChange({ ...config, SimSolver })}
        />
      </SettingRow>

      <AntCard size="small" className="ml-[124px]">
        <div className="flex items-center gap-1.5 font-medium">
          {SOLVER_LABELS[config.SimSolver] ?? config.SimSolver}
          <CheckCircleIcon className="size-4 text-emerald-500" />
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {SOLVER_DESCRIPTIONS[config.SimSolver]}
        </p>
        <code className="mt-2 inline-block rounded border bg-muted px-1.5 py-0.5 text-xs">
          Type:{' '}
          {config.Step === 'VariableStep' ? 'Variable-step' : 'Fixed-step'} |
          Order: Adaptive
        </code>
      </AntCard>

      <SettingRow label="开始时间">
        <Input
          value={config.StartTime}
          onChange={(event) =>
            onChange({ ...config, StartTime: event.target.value })
          }
        />
      </SettingRow>
      <SettingRow label="停止时间">
        <Input
          value={config.StopTime}
          onChange={(event) =>
            onChange({ ...config, StopTime: event.target.value })
          }
        />
      </SettingRow>
      <SettingRow label="最大数据点">
        <Input
          value={config.MaxDataPoints}
          onChange={(event) =>
            onChange({ ...config, MaxDataPoints: event.target.value })
          }
        />
      </SettingRow>

      <Collapse
        size="small"
        items={[
          {
            key: 'advanced',
            label: '高级参数',
            children: (
              <div className="flex flex-col gap-3">
                <SettingRow label="最大步长">
                  <Input
                    value={config.SimMaxStep}
                    onChange={(event) =>
                      onChange({ ...config, SimMaxStep: event.target.value })
                    }
                  />
                </SettingRow>
                <SettingRow label="最小步长">
                  <Input
                    value={config.SimMinStep}
                    onChange={(event) =>
                      onChange({ ...config, SimMinStep: event.target.value })
                    }
                  />
                </SettingRow>
                <SettingRow label="初始步长">
                  <Input
                    value={config.SimInitialStep}
                    onChange={(event) =>
                      onChange({
                        ...config,
                        SimInitialStep: event.target.value,
                      })
                    }
                  />
                </SettingRow>
                <SettingRow label="相对容差">
                  <Input
                    value={config.SimRelTol}
                    onChange={(event) =>
                      onChange({ ...config, SimRelTol: event.target.value })
                    }
                  />
                </SettingRow>
                <SettingRow label="绝对容差">
                  <Input
                    value={config.SimAbsTol}
                    onChange={(event) =>
                      onChange({ ...config, SimAbsTol: event.target.value })
                    }
                  />
                </SettingRow>
              </div>
            ),
          },
        ]}
      />
    </div>
  )
}

function CompileSettings({
  config,
  onChange,
}: {
  config: InterpreterConfig
  onChange: (config: InterpreterConfig) => void
}) {
  return (
    <div className="flex flex-col gap-4 px-5 py-2">
      <Alert
        type="warning"
        showIcon
        title="NCSLab仅支持定步长算法在线编译，故只提供定步长编译选项"
      />
      <SettingRow label="系统目标文件">
        <Select
          value={config.SystemTargetFile}
          onChange={(SystemTargetFile) =>
            onChange({ ...config, SystemTargetFile })
          }
          options={[{ value: 'PowerSim', label: 'PowerSim' }]}
          className="w-full"
        />
      </SettingRow>
      <SettingRow label="求解器">
        <SolverSelect
          value={config.ComSolver}
          stepType="FixedStep"
          onChange={(ComSolver) => onChange({ ...config, ComSolver })}
        />
      </SettingRow>
      <SettingRow label="固定步长">
        <Input
          value={config.ComFixedStep}
          onChange={(event) =>
            onChange({ ...config, ComFixedStep: event.target.value })
          }
          className="w-full"
        />
      </SettingRow>
      <SettingRow label="数据包大小">
        <Input
          value={config.PacketSize}
          onChange={(event) =>
            onChange({ ...config, PacketSize: event.target.value })
          }
          className="w-full"
        />
      </SettingRow>
    </div>
  )
}

function SolverConfigWindow({
  appliedConfig,
  onApply,
  onClose,
}: {
  appliedConfig: InterpreterConfig
  onApply: (config: InterpreterConfig) => void
  onClose: () => void
}) {
  const [page, setPage] = useState<SettingsPage>('simulation')
  const [config, setConfig] = useState<InterpreterConfig>(appliedConfig)

  return (
    <ConfigProvider theme={SETTINGS_THEME}>
      <FloatingWindow
        title="设置参数"
        taskbarIcon={SettingsIcon}
        defaultWidth={720}
        defaultHeight={640}
        minWidth={620}
        minHeight={520}
        onClose={onClose}
        footer={
          <>
            <Button size="small" onClick={onClose}>
              取消
            </Button>
            <Button type="primary" size="small" onClick={() => onApply(config)}>
              确定
            </Button>
          </>
        }
      >
        <div className="flex min-h-[520px]">
          <nav className="flex w-28 shrink-0 flex-col gap-1 border-r pr-3">
            {(
              [
                ['simulation', '仿真参数'],
                ['compile', '编译参数'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                style={{ borderRadius: SETTINGS_RADIUS }}
                className={cn(
                  'flex h-10 items-center justify-between border-r-2 px-3 text-sm transition-colors',
                  page === value
                    ? 'border-primary bg-accent text-primary'
                    : 'border-transparent text-muted-foreground hover:bg-muted',
                )}
                onClick={() => setPage(value)}
              >
                {label}
                <ChevronRightIcon className="size-3.5" />
              </button>
            ))}
          </nav>
          <div className="min-w-0 flex-1">
            {page === 'simulation' ? (
              <SimulationSettings config={config} onChange={setConfig} />
            ) : (
              <CompileSettings config={config} onChange={setConfig} />
            )}
          </div>
        </div>
      </FloatingWindow>
    </ConfigProvider>
  )
}

const SIMULATION_STATUS_LABELS = {
  connected: '就绪',
  checking: '检测中',
  disconnected: '求解器断连',
  processing: '运行中',
  success: '已完成',
  error: '运行失败',
} as const

const SIMULATION_STAGE_LABELS: Record<string, string> = {
  start: '正在启动仿真',
  generating: '正在生成代码',
  generated: '代码生成完成',
  compiling: '正在编译',
  compiled: '编译完成',
  simulating: '正在求解',
  simulated: '求解完成',
  saving: '正在保存结果',
  finished: '正在接收结果',
}

function SimulationRunStatus() {
  const isRunning = useSimulationStore((state) => state.isRunning)
  const progress = useSimulationStore((state) => state.progress)
  const error = useSimulationStore((state) => state.error)
  const solverStatus = useSimulationStore((state) => state.solverStatus)
  const setSolverStatus = useSimulationStore((state) => state.setSolverStatus)
  const localSolverDebugEnabled = useConfigStore(
    (state) => state.localSolverDebugEnabled,
  )
  const localSolverPort = useConfigStore((state) => state.localSolverPort)
  const [probeAttempt, setProbeAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    setSolverStatus('checking')
    void probeSolverConnection(
      '/NCSLabLink/websocketcompile',
      process.env.NEXT_PUBLIC_COMPILATION_WS_URL,
    ).then((ok) => {
      if (!cancelled) setSolverStatus(ok ? 'connected' : 'disconnected')
    })
    return () => {
      cancelled = true
    }
  }, [localSolverDebugEnabled, localSolverPort, probeAttempt, setSolverStatus])

  const statusKey = error
    ? 'error'
    : isRunning
      ? 'processing'
      : progress?.percent === 100
        ? 'success'
        : solverStatus
  const badgeStatus =
    statusKey === 'connected'
      ? 'success'
      : statusKey === 'checking' || statusKey === 'disconnected'
        ? 'default'
        : statusKey
  const detail =
    error ??
    (isRunning
      ? (SIMULATION_STAGE_LABELS[progress?.message ?? ''] ?? '正在准备模型')
      : solverStatus === 'disconnected'
        ? '求解器未连接，点击重试'
        : undefined)
  const label = SIMULATION_STATUS_LABELS[statusKey]
  const canRetry = !error && !isRunning && solverStatus === 'disconnected'

  return (
    <Tooltip title={detail} placement="top" trigger={['hover', 'focus']}>
      {canRetry ? (
        <button
          type="button"
          role="status"
          onClick={() => setProbeAttempt((count) => count + 1)}
          className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-sm px-1.5 whitespace-nowrap hover:bg-black/5"
        >
          <Badge
            status="default"
            text={<span className="text-xs">{label}</span>}
          />
        </button>
      ) : (
        <span
          role="status"
          tabIndex={detail ? 0 : undefined}
          className="inline-flex shrink-0 items-center gap-2 px-1.5 whitespace-nowrap"
        >
          {statusKey === 'success' ? (
            <>
              <CheckCircleIcon
                className="size-3 shrink-0 text-emerald-500"
                aria-hidden
              />
              {label}
            </>
          ) : (
            <Badge
              status={badgeStatus}
              text={<span className="text-xs">{label}</span>}
            />
          )}
        </span>
      )}
    </Tooltip>
  )
}

function SolverStatusBar({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { token } = theme.useToken()
  const config = useInterpreterStore((state) => state.config)
  const setConfig = useInterpreterStore((state) => state.setConfig)

  return (
    <>
      <div
        className="flex h-full max-w-full shrink-0 items-center border-l px-2 text-xs"
        style={{
          borderColor: token.colorSplit,
          color: token.colorTextSecondary,
        }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <SimulationRunStatus />
        <Divider orientation="vertical" className="mx-1 h-4" />
        <div className="flex min-w-0 items-center gap-1.5 pl-1.5">
          <CalculatorIcon
            className="size-3.5 shrink-0"
            style={{ color: token.colorPrimary }}
          />
          <span className="shrink-0">求解器:</span>
          <Tooltip
            placement="top"
            trigger="hover"
            title={
              <div className="flex flex-col items-start gap-1">
                <p className="font-semibold">当前求解器配置</p>
                <p>
                  步长类型：
                  {config.Step === 'VariableStep' ? '可变步长' : '固定步长'}
                </p>
                <p>
                  求解器：
                  {SOLVER_LABELS[config.SimSolver] ?? config.SimSolver}
                </p>
                <p>固定步长：{config.SimFixedStep}</p>
              </div>
            }
          >
            <button
              type="button"
              aria-label="求解器配置"
              onClick={() => onOpenChange(true)}
              className="flex h-5 min-w-0 max-w-48 cursor-pointer items-center rounded-sm border px-2 font-mono text-[11px] transition-colors hover:border-(--solver-primary)! hover:bg-(--solver-primary-bg)! hover:text-(--solver-primary)!"
              style={
                {
                  '--solver-primary': token.colorPrimary,
                  '--solver-primary-bg': token.colorPrimaryBg,
                  backgroundColor: token.colorFillQuaternary,
                  borderColor: token.colorBorderSecondary,
                  color: token.colorText,
                } as React.CSSProperties
              }
            >
              <span className="truncate">
                {SOLVER_LABELS[config.SimSolver] ?? config.SimSolver}
              </span>
            </button>
          </Tooltip>
        </div>
      </div>
      {open && (
        <SolverConfigWindow
          appliedConfig={config}
          onClose={() => onOpenChange(false)}
          onApply={(nextConfig) => {
            setConfig(nextConfig)
            onOpenChange(false)
          }}
        />
      )}
    </>
  )
}

export { SolverStatusBar }

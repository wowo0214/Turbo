import type { TopologySpec } from './grader'

export type ReferenceEditNode = {
  ref: string
  type: string
  label: string
  parameters?: Record<string, string>
}

export type ReferenceEditConnection = {
  from: { node: string; port: string }
  to: { node: string; port: string }
}

export interface EvalTaskSpec {
  spec: TopologySpec
  referenceEdit: {
    nodes: ReferenceEditNode[]
    connections: ReferenceEditConnection[]
    flipRefs?: Array<{ ref: string; axis: 'horizontal' | 'vertical' }>
    solver?: {
      step: 'VariableStep' | 'FixedStep'
      solver: string
      fixedStep?: string
    }
  }
}

export const EVAL_TASKS: EvalTaskSpec[] = [
  {
    spec: {
      id: 'l1-open-loop',
      name: 'L1 开环增益链路',
      level: 'L1',
      prompt:
        '请搭建一个开环系统：ConstantBlock(Value="1") 输出连接到 GainBlock(Gain="2")，再连接到 ScopeBlock。完成后自动排列并检查连线。',
      nodes: [
        { ref: 'src', type: 'ConstantBlock', parameters: { Value: '1' } },
        { ref: 'gain', type: 'GainBlock', parameters: { Gain: '2' } },
        { ref: 'scope', type: 'ScopeBlock' },
      ],
      connections: [
        { from: { ref: 'src', port: 'o1' }, to: { ref: 'gain', port: 'i1' } },
        { from: { ref: 'gain', port: 'o1' }, to: { ref: 'scope', port: 'i1' } },
      ],
    },
    referenceEdit: {
      nodes: [
        {
          ref: 'src',
          type: 'ConstantBlock',
          label: 'Input',
          parameters: { Value: '1' },
        },
        {
          ref: 'gain',
          type: 'GainBlock',
          label: 'Gain',
          parameters: { Gain: '2' },
        },
        { ref: 'scope', type: 'ScopeBlock', label: 'Scope' },
      ],
      connections: [
        { from: { node: 'src', port: 'o1' }, to: { node: 'gain', port: 'i1' } },
        { from: { node: 'gain', port: 'o1' }, to: { node: 'scope', port: 'i1' } },
      ],
    },
  },
  {
    spec: {
      id: 'l2-negative-feedback',
      name: 'L2 负反馈闭环系统',
      level: 'L2',
      prompt:
        '请搭建一个单位负反馈系统：StepBlock 接入 SumBlock(Inputs="+-") 的正输入端 i1，SumBlock 输出接 GainBlock(Gain="5")，GainBlock 输出一方面接 ScopeBlock，另一方面经水平翻转 180 度的反馈 GainBlock(Gain="0.5") 接回 SumBlock 的负输入端 i2。完成后自动排列。',
      nodes: [
        { ref: 'step', type: 'StepBlock' },
        { ref: 'sum', type: 'SumBlock', parameters: { Inputs: '+-' } },
        { ref: 'plant', type: 'GainBlock', parameters: { Gain: '5' } },
        {
          ref: 'fb',
          type: 'GainBlock',
          parameters: { Gain: '0.5' },
          angle: 180,
        },
        { ref: 'scope', type: 'ScopeBlock' },
      ],
      connections: [
        { from: { ref: 'step', port: 'o1' }, to: { ref: 'sum', port: 'i1' } },
        { from: { ref: 'sum', port: 'o1' }, to: { ref: 'plant', port: 'i1' } },
        { from: { ref: 'plant', port: 'o1' }, to: { ref: 'scope', port: 'i1' } },
        { from: { ref: 'plant', port: 'o1' }, to: { ref: 'fb', port: 'i1' } },
        { from: { ref: 'fb', port: 'o1' }, to: { ref: 'sum', port: 'i2' } },
      ],
    },
    referenceEdit: {
      nodes: [
        { ref: 'step', type: 'StepBlock', label: 'Step' },
        {
          ref: 'sum',
          type: 'SumBlock',
          label: 'Error',
          parameters: { Inputs: '+-' },
        },
        {
          ref: 'plant',
          type: 'GainBlock',
          label: 'Plant',
          parameters: { Gain: '5' },
        },
        {
          ref: 'fb',
          type: 'GainBlock',
          label: 'Feedback',
          parameters: { Gain: '0.5' },
        },
        { ref: 'scope', type: 'ScopeBlock', label: 'Scope' },
      ],
      connections: [
        { from: { node: 'step', port: 'o1' }, to: { node: 'sum', port: 'i1' } },
        { from: { node: 'sum', port: 'o1' }, to: { node: 'plant', port: 'i1' } },
        { from: { node: 'plant', port: 'o1' }, to: { node: 'scope', port: 'i1' } },
        { from: { node: 'plant', port: 'o1' }, to: { node: 'fb', port: 'i1' } },
        { from: { node: 'fb', port: 'o1' }, to: { node: 'sum', port: 'i2' } },
      ],
      flipRefs: [{ ref: 'fb', axis: 'horizontal' }],
    },
  },
  {
    spec: {
      id: 'l3-pi-parallel',
      name: 'L3 并联 PI 闭环控制',
      level: 'L3',
      prompt:
        '请搭建并联 PI 控制回路：StepBlock 接误差 SumBlock(Inputs="+-") 的 i1；误差同时分发给比例支路 GainBlock(Gain="3") 和积分支路 IntegratorBlock(InitialCondition="0")；两支路汇总到求和 SumBlock(Inputs="++")，输出经被控对象 GainBlock(Gain="2") 后接 ScopeBlock，同时直接负反馈接回误差 SumBlock 的 i2。',
      nodes: [
        { ref: 'step', type: 'StepBlock' },
        { ref: 'err', type: 'SumBlock', parameters: { Inputs: '+-' } },
        { ref: 'kp', type: 'GainBlock', parameters: { Gain: '3' } },
        {
          ref: 'ki',
          type: 'IntegratorBlock',
          parameters: { InitialCondition: '0' },
        },
        { ref: 'join', type: 'SumBlock', parameters: { Inputs: '++' } },
        { ref: 'plant', type: 'GainBlock', parameters: { Gain: '2' } },
        { ref: 'scope', type: 'ScopeBlock' },
      ],
      connections: [
        { from: { ref: 'step', port: 'o1' }, to: { ref: 'err', port: 'i1' } },
        { from: { ref: 'err', port: 'o1' }, to: { ref: 'kp', port: 'i1' } },
        { from: { ref: 'err', port: 'o1' }, to: { ref: 'ki', port: 'i1' } },
        { from: { ref: 'kp', port: 'o1' }, to: { ref: 'join', port: 'i1' } },
        { from: { ref: 'ki', port: 'o1' }, to: { ref: 'join', port: 'i2' } },
        { from: { ref: 'join', port: 'o1' }, to: { ref: 'plant', port: 'i1' } },
        { from: { ref: 'plant', port: 'o1' }, to: { ref: 'scope', port: 'i1' } },
        { from: { ref: 'plant', port: 'o1' }, to: { ref: 'err', port: 'i2' } },
      ],
    },
    referenceEdit: {
      nodes: [
        { ref: 'step', type: 'StepBlock', label: 'Step' },
        {
          ref: 'err',
          type: 'SumBlock',
          label: 'Error',
          parameters: { Inputs: '+-' },
        },
        {
          ref: 'kp',
          type: 'GainBlock',
          label: 'Kp',
          parameters: { Gain: '3' },
        },
        {
          ref: 'ki',
          type: 'IntegratorBlock',
          label: 'Ki',
          parameters: { InitialCondition: '0' },
        },
        {
          ref: 'join',
          type: 'SumBlock',
          label: 'PI Sum',
          parameters: { Inputs: '++' },
        },
        {
          ref: 'plant',
          type: 'GainBlock',
          label: 'Plant',
          parameters: { Gain: '2' },
        },
        { ref: 'scope', type: 'ScopeBlock', label: 'Scope' },
      ],
      connections: [
        { from: { node: 'step', port: 'o1' }, to: { node: 'err', port: 'i1' } },
        { from: { node: 'err', port: 'o1' }, to: { node: 'kp', port: 'i1' } },
        { from: { node: 'err', port: 'o1' }, to: { node: 'ki', port: 'i1' } },
        { from: { node: 'kp', port: 'o1' }, to: { node: 'join', port: 'i1' } },
        { from: { node: 'ki', port: 'o1' }, to: { node: 'join', port: 'i2' } },
        { from: { node: 'join', port: 'o1' }, to: { node: 'plant', port: 'i1' } },
        { from: { node: 'plant', port: 'o1' }, to: { node: 'scope', port: 'i1' } },
        { from: { node: 'plant', port: 'o1' }, to: { node: 'err', port: 'i2' } },
      ],
    },
  },
  {
    spec: {
      id: 'l4-mux-branch',
      name: 'L4 多分支 Mux 对比信号',
      level: 'L4',
      prompt:
        '请搭建信号对比框图：StepBlock 一路经 GainBlock(Gain="4") 接入 MuxBlock(Inputs="2") 的通道 i1，另一路直接从 StepBlock 分支接入 MuxBlock 的通道 i2，MuxBlock 输出接入 ScopeBlock。',
      nodes: [
        { ref: 'step', type: 'StepBlock' },
        { ref: 'gain', type: 'GainBlock', parameters: { Gain: '4' } },
        { ref: 'mux', type: 'MuxBlock', parameters: { Inputs: '2' } },
        { ref: 'scope', type: 'ScopeBlock' },
      ],
      connections: [
        { from: { ref: 'step', port: 'o1' }, to: { ref: 'gain', port: 'i1' } },
        { from: { ref: 'gain', port: 'o1' }, to: { ref: 'mux', port: 'i1' } },
        { from: { ref: 'step', port: 'o1' }, to: { ref: 'mux', port: 'i2' } },
        { from: { ref: 'mux', port: 'o1' }, to: { ref: 'scope', port: 'i1' } },
      ],
    },
    referenceEdit: {
      nodes: [
        { ref: 'step', type: 'StepBlock', label: 'Step' },
        {
          ref: 'gain',
          type: 'GainBlock',
          label: 'Scale',
          parameters: { Gain: '4' },
        },
        {
          ref: 'mux',
          type: 'MuxBlock',
          label: 'Mux',
          parameters: { Inputs: '2' },
        },
        { ref: 'scope', type: 'ScopeBlock', label: 'Scope' },
      ],
      connections: [
        { from: { node: 'step', port: 'o1' }, to: { node: 'gain', port: 'i1' } },
        { from: { node: 'gain', port: 'o1' }, to: { node: 'mux', port: 'i1' } },
        { from: { node: 'step', port: 'o1' }, to: { node: 'mux', port: 'i2' } },
        { from: { node: 'mux', port: 'o1' }, to: { node: 'scope', port: 'i1' } },
      ],
    },
  },
  {
    spec: {
      id: 'l5-fixed-step-solver',
      name: 'L5 固定步长求解器配置',
      level: 'L5',
      prompt:
        '请搭建 StepBlock -> SumBlock(Inputs="+-") -> IntegratorBlock -> ScopeBlock 闭环（Integrator 输出反馈至 Sum i2），并将求解器设为 FixedStep、ode4、固定步长 0.01。',
      nodes: [
        { ref: 'step', type: 'StepBlock' },
        { ref: 'sum', type: 'SumBlock', parameters: { Inputs: '+-' } },
        { ref: 'intg', type: 'IntegratorBlock' },
        { ref: 'scope', type: 'ScopeBlock' },
      ],
      connections: [
        { from: { ref: 'step', port: 'o1' }, to: { ref: 'sum', port: 'i1' } },
        { from: { ref: 'sum', port: 'o1' }, to: { ref: 'intg', port: 'i1' } },
        { from: { ref: 'intg', port: 'o1' }, to: { ref: 'scope', port: 'i1' } },
        { from: { ref: 'intg', port: 'o1' }, to: { ref: 'sum', port: 'i2' } },
      ],
      solver: {
        Step: 'FixedStep',
        SimSolver: 'ode4',
        SimFixedStep: '0.01',
      },
    },
    referenceEdit: {
      nodes: [
        { ref: 'step', type: 'StepBlock', label: 'Step' },
        {
          ref: 'sum',
          type: 'SumBlock',
          label: 'Error',
          parameters: { Inputs: '+-' },
        },
        { ref: 'intg', type: 'IntegratorBlock', label: 'Plant' },
        { ref: 'scope', type: 'ScopeBlock', label: 'Scope' },
      ],
      connections: [
        { from: { node: 'step', port: 'o1' }, to: { node: 'sum', port: 'i1' } },
        { from: { node: 'sum', port: 'o1' }, to: { node: 'intg', port: 'i1' } },
        { from: { node: 'intg', port: 'o1' }, to: { node: 'scope', port: 'i1' } },
        { from: { node: 'intg', port: 'o1' }, to: { node: 'sum', port: 'i2' } },
      ],
      solver: {
        step: 'FixedStep',
        solver: 'ode4',
        fixedStep: '0.01',
      },
    },
  },
]

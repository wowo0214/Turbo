import type { TopologySpec } from './grader'

export const EVAL_TASKS: TopologySpec[] = [
  {
    id: 'open-loop',
    name: '开环增益链路',
    prompt:
      '请搭建一个开环系统：ConstantBlock(Value="1") 输出连接到 GainBlock(Gain="2")，再连接到 ScopeBlock。',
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
  {
    id: 'negative-feedback',
    name: '负反馈闭环系统',
    prompt:
      '请搭建一个负反馈系统：StepBlock 接入 SumBlock(Inputs="+-") 的正输入端 i1，SumBlock 输出接 GainBlock(Gain="5")，GainBlock 输出一方面接 ScopeBlock，另一方面经反馈 GainBlock(Gain="0.5") 接回 SumBlock 的负输入端 i2。',
    nodes: [
      { ref: 'step', type: 'StepBlock' },
      { ref: 'sum', type: 'SumBlock', parameters: { Inputs: '+-' } },
      { ref: 'plant', type: 'GainBlock', parameters: { Gain: '5' } },
      {
        ref: 'fb',
        type: 'GainBlock',
        parameters: { Gain: '0.5' },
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
  {
    id: 'pi-parallel',
    name: '并联 PI 闭环控制',
    prompt:
      '请搭建并联 PI 控制回路：StepBlock 接误差 SumBlock(Inputs="+-") 的 i1；误差同时分发给比例支路 GainBlock(Gain="3") 和积分支路 IntegratorBlock(InitialCondition="0")；比例支路接求和 SumBlock(Inputs="++") 的 i1，积分支路接同一求和模块的 i2，该求和模块输出接被控对象 GainBlock(Gain="2")，该 GainBlock 输出同时接 ScopeBlock 和误差 SumBlock 的 i2。',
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
  {
    id: 'mux-branch',
    name: '多分支 Mux 对比信号',
    prompt:
      '请搭建信号对比框图：同一个 StepBlock 一路经 GainBlock(Gain="4") 接入 MuxBlock(Inputs="2") 的通道 i1，另一路直接分支接入同一 MuxBlock 的通道 i2，MuxBlock 输出接入 ScopeBlock。',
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
  {
    id: 'integrator-feedback',
    name: '积分反馈闭环',
    prompt:
      '请搭建 StepBlock -> SumBlock(Inputs="+-") -> IntegratorBlock -> ScopeBlock 闭环，StepBlock 接 SumBlock 的 i1，IntegratorBlock 输出同时反馈至 SumBlock 的 i2。',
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
  },
]

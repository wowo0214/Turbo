import { describe, expect, test } from 'vite-plus/test'
import {
  gradeTopology,
  type LayerTopologySpec,
  type ModelStateSnapshot,
} from '../eval/grader'
import { summarize, type Trial } from '../eval/report'
import { EVAL_TASKS } from '../eval/tasks'

const feedback = EVAL_TASKS.find((t) => t.id === 'negative-feedback')!
function snapshot(): ModelStateSnapshot {
  const edge = (id: string, from: string, to: string, port = 'i1') => ({
    id,
    source: { cell: from, port: 'o1' },
    target: { cell: to, port },
  })
  return {
    nodes: [
      { id: 'a', type: 'GainBlock', parameters: { Gain: '0.5' } },
      { id: 'b', type: 'StepBlock', parameters: {} },
      { id: 'c', type: 'SumBlock', parameters: { Inputs: '+-' } },
      { id: 'd', type: 'GainBlock', parameters: { Gain: 5 } },
      { id: 'e', type: 'ScopeBlock', parameters: {} },
    ],
    edges: [
      edge('1', 'b', 'c'),
      edge('2', 'c', 'd'),
      edge('3', 'd', 'e'),
      edge('4', 'd', 'a'),
      edge('5', 'a', 'c', 'i2'),
    ],
  }
}
describe('gradeTopology', () => {
  test('matches repeated block types and feedback branches independently of IDs', () => {
    expect(gradeTopology(snapshot(), feedback).passed).toBe(true)
  })
  test('rejects incorrect parameters, ports, missing, extra and duplicate edges', () => {
    const cases: ((s: ModelStateSnapshot) => void)[] = [
      (s) => {
        s.nodes[0].parameters.Gain = '2'
      },
      (s) => {
        s.edges[4].target.port = 'i1'
      },
      (s) => {
        s.edges.pop()
      },
      (s) => {
        s.edges.push({ ...s.edges[0], id: '6' })
      },
      (s) => {
        s.edges[1] = { ...s.edges[0], id: '2' }
      },
      (s) => {
        s.edges[3].source = null
      },
      (s) => {
        s.nodes.push({ id: 'extra', type: 'StepBlock', parameters: {} })
      },
    ]
    for (const mutate of cases) {
      const s = snapshot()
      mutate(s)
      expect(gradeTopology(s, feedback).passed).toBe(false)
    }
  })

  test('matches nested subsystems and distinguishes sibling subsystems by inner topology and maskParam', () => {
    const hierarchicalSpec: LayerTopologySpec = {
      nodes: [
        { ref: 'src', type: 'StepBlock' },
        {
          ref: 'pSub',
          type: 'SubsystemBlock',
          maskParam: { Kp: '3' },
          subGraph: {
            nodes: [
              { ref: 'in1', type: 'InBlock' },
              { ref: 'gain', type: 'GainBlock', parameters: { Gain: 'Kp' } },
              { ref: 'out1', type: 'OutBlock' },
            ],
            connections: [
              {
                from: { ref: 'in1', port: 'o1' },
                to: { ref: 'gain', port: 'i1' },
              },
              {
                from: { ref: 'gain', port: 'o1' },
                to: { ref: 'out1', port: 'i1' },
              },
            ],
          },
        },
        {
          ref: 'iSub',
          type: 'SubsystemBlock',
          subGraph: {
            nodes: [
              { ref: 'in1', type: 'InBlock' },
              {
                ref: 'innerSub',
                type: 'SubsystemBlock',
                subGraph: {
                  nodes: [
                    { ref: 'in1', type: 'InBlock' },
                    { ref: 'intg', type: 'IntegratorBlock' },
                    { ref: 'out1', type: 'OutBlock' },
                  ],
                  connections: [
                    {
                      from: { ref: 'in1', port: 'o1' },
                      to: { ref: 'intg', port: 'i1' },
                    },
                    {
                      from: { ref: 'intg', port: 'o1' },
                      to: { ref: 'out1', port: 'i1' },
                    },
                  ],
                },
              },
              { ref: 'out1', type: 'OutBlock' },
            ],
            connections: [
              {
                from: { ref: 'in1', port: 'o1' },
                to: { ref: 'innerSub', port: 'i1' },
              },
              {
                from: { ref: 'innerSub', port: 'o1' },
                to: { ref: 'out1', port: 'i1' },
              },
            ],
          },
        },
        { ref: 'scope', type: 'ScopeBlock' },
      ],
      connections: [
        { from: { ref: 'src', port: 'o1' }, to: { ref: 'pSub', port: 'i1' } },
        { from: { ref: 'pSub', port: 'o1' }, to: { ref: 'iSub', port: 'i1' } },
        { from: { ref: 'iSub', port: 'o1' }, to: { ref: 'scope', port: 'i1' } },
      ],
    }

    const edge = (id: string, from: string, to: string, port = 'i1') => ({
      id,
      source: { cell: from, port: 'o1' },
      target: { cell: to, port },
    })

    const makeHierarchicalSnapshot = (): ModelStateSnapshot => ({
      nodes: [
        { id: 'n-step', type: 'StepBlock', parameters: {} },
        // Put iSub before pSub to verify order-independent isomorphic matching
        { id: 'n-sub-i', type: 'SubsystemBlock', parameters: {} },
        {
          id: 'n-sub-p',
          type: 'SubsystemBlock',
          parameters: {},
          maskParam: { Kp: 3 },
        },
        { id: 'n-scope', type: 'ScopeBlock', parameters: {} },
      ],
      edges: [
        edge('e1', 'n-step', 'n-sub-p'),
        edge('e2', 'n-sub-p', 'n-sub-i'),
        edge('e3', 'n-sub-i', 'n-scope'),
      ],
      subGraphs: {
        'n-sub-p': {
          nodes: [
            { id: 'p-in', type: 'InBlock', parameters: {} },
            { id: 'p-gain', type: 'GainBlock', parameters: { Gain: 'Kp' } },
            { id: 'p-out', type: 'OutBlock', parameters: {} },
          ],
          edges: [
            edge('pe1', 'p-in', 'p-gain'),
            edge('pe2', 'p-gain', 'p-out'),
          ],
        },
        'n-sub-i': {
          nodes: [
            { id: 'i-in', type: 'InBlock', parameters: {} },
            { id: 'i-nested', type: 'SubsystemBlock', parameters: {} },
            { id: 'i-out', type: 'OutBlock', parameters: {} },
          ],
          edges: [
            edge('ie1', 'i-in', 'i-nested'),
            edge('ie2', 'i-nested', 'i-out'),
          ],
        },
        'i-nested': {
          nodes: [
            { id: 'in-in', type: 'InBlock', parameters: {} },
            { id: 'in-intg', type: 'IntegratorBlock', parameters: {} },
            { id: 'in-out', type: 'OutBlock', parameters: {} },
          ],
          edges: [
            edge('ine1', 'in-in', 'in-intg'),
            edge('ine2', 'in-intg', 'in-out'),
          ],
        },
      },
    })

    expect(
      gradeTopology(makeHierarchicalSnapshot(), hierarchicalSpec).passed,
    ).toBe(true)

    const mutations: ((s: ModelStateSnapshot) => void)[] = [
      // Wrong maskParam value
      (s) => {
        s.nodes[2].maskParam = { Kp: 5 }
      },
      // Inner block hardcodes constant instead of Mask variable reference
      (s) => {
        s.subGraphs!['n-sub-p'].nodes[1].parameters.Gain = '3'
      },
      // Missing inner connection at depth 2
      (s) => {
        s.subGraphs!['i-nested'].edges.pop()
      },
      // Missing subGraph entry
      (s) => {
        delete s.subGraphs!['i-nested']
      },
      // Swapped outer wiring between sibling subsystems
      (s) => {
        s.edges[0].target.cell = 'n-sub-i'
        s.edges[1] = edge('e2', 'n-sub-i', 'n-sub-p')
        s.edges[2] = edge('e3', 'n-sub-p', 'n-scope')
      },
    ]

    for (const mutate of mutations) {
      const s = makeHierarchicalSnapshot()
      mutate(s)
      expect(gradeTopology(s, hierarchicalSpec).passed).toBe(false)
    }
  })
})
test('requires every task in every round for the same model', () => {
  const trial: Trial = {
    model: 'A',
    task: 'a',
    round: 1,
    passed: true,
    errors: [],
    calls: [],
    tokens: 8,
    durationMs: 10,
  }
  const rows = [trial, { ...trial, round: 2 }]
  const admitted = (results: Trial[]) =>
    summarize('A', results, ['a'], 2).admitted
  expect(admitted(rows)).toBe(true)
  expect(admitted([])).toBe(false)
  expect(admitted([trial, trial])).toBe(false)
  expect(admitted([trial, { ...trial, round: 2, model: 'B' }])).toBe(false)
  expect(admitted([trial, { ...trial, round: 2, passed: false }])).toBe(false)
})

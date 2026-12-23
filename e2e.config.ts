/// <reference types="node" />

import { existsSync } from 'node:fs'
import { github } from '@e2e-dev/github'
import { web } from '@e2e-dev/web'
import { gateway } from 'ai'
import type { E2EConfig } from 'e2e'

const envFile = new URL('./.env.local', import.meta.url)
if (existsSync(envFile)) process.loadEnvFile(envFile)

const chromeEndpoint = process.env.E2E_CHROME_CDP_URL
const nemotron = 'nvidia/nemotron-3.5-lightning-free'
const vercelModel = process.env.E2E_VERCEL_MODEL || nemotron
const linkAgentContext = [
  'The external NCSLab solver backend requires authentication and is intentionally unavailable in E2E and CI.',
  '"求解器断连" status, 404 on /NCSLabLink/websocketcompile, and disabled "编译"/"运行"/"下载到设备"/"验证模型" buttons are expected behavior, not defects.',
].join(' ')

export default {
  tests:
    process.env.LINK_E2E_REPRO === '1'
      ? ['apps/link/.e2e/explore/*/repro*.e2e.ts']
      : ['apps/*/__test__/e2e/**/*.e2e.ts'],
  targets: [
    {
      name: 'link',
      app: {
        url: process.env.LINK_E2E_URL || 'http://localhost:3005',
        ...(process.env.LINK_E2E_START_CI === '1' && {
          command: {
            executable: process.execPath,
            cwd: 'apps/link',
            args: ['node_modules/next/dist/bin/next', 'dev', '--port', '3005'],
            inheritEnv: ['LINK_CATALOG_DATABASE_URL'],
            startupTimeout: 120_000,
          },
          readyUrl: 'http://localhost:3005/exchange',
        }),
      },
      engine: web(
        chromeEndpoint
          ? { connect: { cdpEndpoint: () => chromeEndpoint } }
          : { webmcp: true },
      ),
    },
  ],
  agents: {
    default: { model: gateway(vercelModel), context: linkAgentContext },
    vercel: { model: gateway(vercelModel), context: linkAgentContext },
    nemotron: { model: gateway(nemotron), context: linkAgentContext },
    flint: {
      model: gateway('recursive/flint-v1.1'),
      context: linkAgentContext,
    },
    beam: {
      model: gateway('reflection/beam-contributor'),
      context: linkAgentContext,
    },
  },
  workers: 1,
  retries: 0,
  reporters:
    process.env.LINK_E2E_PR_REPORT === '1' ? ['list', github()] : ['list'],
  video: 'retain-on-failure',
  trace: 'retain-on-failure',
} satisfies E2EConfig

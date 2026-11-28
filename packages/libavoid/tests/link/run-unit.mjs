import { startVitest } from 'vite-plus/test/node'
import { integrationConfig } from './config.mjs'

const config = await integrationConfig('unit')
const ctx = await startVitest('test', [], { run: true, ...config.test }, config)
if (!ctx) process.exitCode = 1
else {
  if (ctx.state.getFiles().some(file => file.result?.state === 'fail') || ctx.state.getUnhandledErrors().length) process.exitCode = 1
  await ctx.close()
}

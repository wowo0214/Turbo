import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const desktopCli =
  process.platform === 'win32' && process.env.LOCALAPPDATA
    ? join(
        process.env.LOCALAPPDATA,
        'Programs',
        '@opencode-aidesktop',
        'resources',
        'opencode-cli.exe',
      )
    : undefined
const cli = desktopCli && existsSync(desktopCli) ? desktopCli : 'opencode'
const result = spawnSync(cli, process.argv.slice(2), { stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1

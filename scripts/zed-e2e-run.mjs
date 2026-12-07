import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { findPackageJSON } from 'node:module'
import { dirname, relative } from 'node:path'
import { pathToFileURL } from 'node:url'

const { ZED_FILE: file, ZED_ROW: row, ZED_SYMBOL: title } = process.env
if (!file || !title || !(Number(row) > 0)) {
  throw new Error('请点击 Zed 中测试名称左边的运行按钮。')
}

function run(command, args, cwd, capture = false) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8',
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
  return result.stdout
}

function pnpm(args, cwd, capture = false) {
  const cli = process.env.npm_execpath
  return cli && /\.[cm]?js$/i.test(cli)
    ? run(process.execPath, [cli, ...args], cwd, capture)
    : run(cli || 'pnpm', args, cwd, capture)
}

const root = process.cwd()
const path = relative(root, file).replaceAll('\\', '/')
if (path.startsWith('apps/link/__test__/e2e/') && path.endsWith('.e2e.ts')) {
  const pairs = JSON.parse(
    pnpm(
      ['exec', 'e2e', 'list', path, '--target', 'link', '--reporter', 'json'],
      root,
      true,
    ),
  ).pairs
  // Zed marks the title; TesterArmy selects the line where test( begins.
  const selected = pairs
    .filter((test) => test.kind === 'test' && test.source.line <= Number(row))
    .sort((left, right) => right.source.line - left.source.line)[0]
  if (!selected || selected.title !== title) {
    throw new Error(`在 ${path}:${row} 找不到测试「${title}」。`)
  }
  const model = selected.tags.includes('model')
  const output = model ? 'apps/link/.e2e/agents' : 'apps/link/.e2e'
  pnpm(
    [
      'exec',
      'e2e',
      'run',
      `${path}:${selected.source.line}`,
      '--target',
      'link',
      '--headed',
      '--output',
      output,
      ...(model ? ['--no-cache'] : []),
    ],
    root,
  )
} else {
  // Zed uses the same gutter tag for JavaScript test runners across the worktree.
  const cwd = dirname(
    findPackageJSON(pathToFileURL(file).href, import.meta.url),
  )
  const source = readFileSync(file, 'utf8')
  const pattern = RegExp.escape(title)
  if (/['"]node:test['"]/.test(source)) {
    run(process.execPath, ['--test', '--test-name-pattern', pattern, file], cwd)
  } else if (
    /['"]@jest\/globals['"]/.test(source) ||
    process.env.ZED_CUSTOM_TYPESCRIPT_JEST_PACKAGE_PATH
  ) {
    pnpm(
      [
        'exec',
        'jest',
        '--runInBand',
        '--runTestsByPath',
        file,
        '--testNamePattern',
        pattern,
      ],
      cwd,
    )
  } else {
    pnpm(
      [
        'exec',
        'vp',
        'test',
        'run',
        '--root',
        '.',
        file,
        '--testNamePattern',
        pattern,
      ],
      cwd,
    )
  }
}

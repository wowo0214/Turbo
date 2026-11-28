import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'

const root = fileURLToPath(new URL('../../', import.meta.url))
export const linkRoot = resolve(process.env.LINK_PROJECT_ROOT || resolve(root, '../antvX6'))

// Integration tests consume Link's actual source and installed app dependencies.
// No fixture, test runner, or test dependency is installed into Link.
export async function integrationConfig(mode) {
  const requireLink = createRequire(resolve(linkRoot, 'package.json'))
  const app = JSON.parse(readFileSync(resolve(linkRoot, 'package.json'), 'utf8'))
  const load = async (name) => (await import(pathToFileURL(requireLink.resolve(name)).href)).default
  const autoImport = await load('unplugin-auto-import/vite')
  const plugins = [autoImport({
    imports: ['react', 'react-router', { 'react-intl-universal': [['default', 'intl']] }],
    dts: false,
  })]
  if (mode === 'browser') {
    const react = await load('@vitejs/plugin-react')
    const svgr = await load('vite-plugin-svgr')
    plugins.push(react(), svgr())
  }
  return {
    configFile: false,
    root,
    cacheDir: resolve(root, 'node_modules/.vite-link-' + mode),
    plugins,
    resolve: { alias: [
      { find: '@', replacement: resolve(linkRoot, 'src').replaceAll('\\', '/') },
      ...Object.entries({ '@hooks': 'src/utils/hooks', '@hof': 'src/utils/hof', '@styles': 'src/components/styles', '~': '.' }).map(([find, path]) => ({ find, replacement: resolve(linkRoot, path).replaceAll('\\', '/') })),
      ...Object.keys(app.dependencies).map(name => ({ find: name, replacement: resolve(linkRoot, 'node_modules', name).replaceAll('\\', '/') })),
    ] },
    optimizeDeps: { entries: ['tests/link/browser/routing.html'] },
    server: { host: '127.0.0.1', port: 0, open: false, fs: { allow: [root, linkRoot] } },
    test: { globals: true, environment: 'node', include: ['tests/link/utils/*.spec.ts'] },
  }
}

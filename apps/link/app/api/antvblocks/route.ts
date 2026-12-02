import { readLocalBlockCatalog } from '@/lib/block-catalog/server'
import { R } from '@repo/contract-http'

export async function GET(request: Request) {
  const value = new URL(request.url).searchParams.get('version')
  const version = value === null ? undefined : Number(value)
  if (
    version !== undefined &&
    (!Number.isInteger(version) || version < 1 || version > 2147483647)
  )
    return R.error('无效的模块库版本', 400)
  try {
    const catalog = await readLocalBlockCatalog(version)
    return catalog ? R.ok(catalog) : R.error('找不到指定版本的模块库', 404)
  } catch (error) {
    console.error('读取本地模块目录失败', error)
    return R.error('读取本地模块目录失败', 503)
  }
}

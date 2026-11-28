import { readLocalBlockCatalog } from '@/lib/block-catalog/server'
import { R } from '@repo/contract-http'

export async function GET() {
  try {
    return R.ok(await readLocalBlockCatalog())
  } catch (error) {
    console.error('读取本地模块目录失败', error)
    return R.error('读取本地模块目录失败', 503)
  }
}

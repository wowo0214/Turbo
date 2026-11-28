import { readLocalBlockLibraries } from '@/lib/block-catalog/server'
import { R } from '@repo/contract-http'

export async function GET() {
  try {
    return R.ok(await readLocalBlockLibraries())
  } catch (error) {
    console.error('读取本地模块库失败', error)
    return R.error('读取本地模块库失败', 503)
  }
}

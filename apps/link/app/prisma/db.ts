import postgres from '@prisma/orm-postgres/runtime'
import contractJson from './contract.json' with { type: 'json' }
import type { Contract } from './contract.d'

export function createCatalogDb(url: string) {
  return postgres<Contract>({ contractJson, url })
}

const globalForDb = globalThis as typeof globalThis & {
  __linkCatalogDb?: ReturnType<typeof createCatalogDb>
  __linkCatalogContract?: string
}

const devContract =
  process.env.NODE_ENV === 'production'
    ? undefined
    : JSON.stringify(contractJson)
let db: ReturnType<typeof createCatalogDb> | undefined

export function getCatalogDb() {
  const url = process.env['LINK_CATALOG_DATABASE_URL']
  if (!url) throw new Error('缺少 LINK_CATALOG_DATABASE_URL')
  if (process.env.NODE_ENV !== 'production') {
    if (globalForDb.__linkCatalogContract !== devContract) {
      void globalForDb.__linkCatalogDb
        ?.close()
        .catch((error: unknown) => console.error('关闭旧模块库连接失败', error))
      globalForDb.__linkCatalogDb = undefined
      globalForDb.__linkCatalogContract = devContract
    }
    return (globalForDb.__linkCatalogDb ??= createCatalogDb(url))
  }
  return (db ??= createCatalogDb(url))
}

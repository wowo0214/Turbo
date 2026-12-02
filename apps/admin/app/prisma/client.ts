import postgres from '@prisma/orm-postgres/runtime'
import contractJson from './contract.json' with { type: 'json' }
import type { Contract } from './contract.d'

export function createDatabase(url: string) {
  return postgres<Contract>({ contractJson, url })
}

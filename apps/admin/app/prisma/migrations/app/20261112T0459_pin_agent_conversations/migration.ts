#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  lit,
} from '@prisma/orm-postgres/migration'
import endContract from '../../snapshots/527a51e6966dac871b18251f9f0c6987213cffc5937dcdef365dea8487f42984/contract.json' with { type: 'json' }
import startContract from '../../snapshots/686db7a4e52af70e165ff887080b1d0764bbfeaac2b7fa534c5e7c8140c39d07/contract.json' with { type: 'json' }
import type { Contract as End } from '../../snapshots/527a51e6966dac871b18251f9f0c6987213cffc5937dcdef365dea8487f42984/contract'
import type { Contract as Start } from '../../snapshots/686db7a4e52af70e165ff887080b1d0764bbfeaac2b7fa534c5e7c8140c39d07/contract'

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'agent_conversation',
        column: col('pinned', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)

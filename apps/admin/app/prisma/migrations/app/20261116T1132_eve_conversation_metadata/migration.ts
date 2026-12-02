#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  lit,
} from '@prisma/orm-postgres/migration'
import startContract from '../../snapshots/527a51e6966dac871b18251f9f0c6987213cffc5937dcdef365dea8487f42984/contract.json' with { type: 'json' }
import endContract from '../../snapshots/5689af9956ff7aea33ff58835db196bbdeaba4a5c3cf1842f1657640b38e8a66/contract.json' with { type: 'json' }
import type { Contract as Start } from '../../snapshots/527a51e6966dac871b18251f9f0c6987213cffc5937dcdef365dea8487f42984/contract'
import type { Contract as End } from '../../snapshots/5689af9956ff7aea33ff58835db196bbdeaba4a5c3cf1842f1657640b38e8a66/contract'

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'agent_conversation',
        column: col('backend', 'text', {
          notNull: true,
          default: lit('sdk'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'agent_conversation',
        column: col('deleted', 'bool', {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: 'pg/bool@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'agent_conversation',
        column: col('effort', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'agent_conversation',
        column: col('model_id', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)

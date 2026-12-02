#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration'
import endContract from '../../snapshots/9e4084339f7f34f650f83702f4b590c17f4f99c65e588ed00251dfd67350b538/contract.json' with { type: 'json' }
import startContract from '../../snapshots/5689af9956ff7aea33ff58835db196bbdeaba4a5c3cf1842f1657640b38e8a66/contract.json' with { type: 'json' }
import type { Contract as End } from '../../snapshots/9e4084339f7f34f650f83702f4b590c17f4f99c65e588ed00251dfd67350b538/contract'
import type { Contract as Start } from '../../snapshots/5689af9956ff7aea33ff58835db196bbdeaba4a5c3cf1842f1657640b38e8a66/contract'

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.dropColumn({
        schema: 'public',
        table: 'agent_conversation',
        column: 'backend',
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)

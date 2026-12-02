#!/usr/bin/env -S node
import {
  col,
  lit,
  Migration,
  MigrationCLI,
} from '@prisma/orm-postgres/migration'
import endContract from '../../snapshots/0bb0b8e50828b17dd07c7094f30c5003fd98c35dd6184e957b0cdd1ceb2c4813/contract.json' with { type: 'json' }
import startContract from '../../snapshots/593a3e73ad631112fc2f3fc4ba6a8fa8ddd4a1e292c864fcb586150cbd6a4c97/contract.json' with { type: 'json' }
import type { Contract as End } from '../../snapshots/0bb0b8e50828b17dd07c7094f30c5003fd98c35dd6184e957b0cdd1ceb2c4813/contract'
import type { Contract as Start } from '../../snapshots/593a3e73ad631112fc2f3fc4ba6a8fa8ddd4a1e292c864fcb586150cbd6a4c97/contract'

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    const version = col('version', 'int4', {
      notNull: true,
      default: lit(1),
      codecRef: { codecId: 'pg/int4@1' },
    })
    const templates = { schema: 'public', table: 'block_template' }
    const blocks = { schema: 'public', table: 'catalog_block' }
    return [
      this.addColumn({ ...templates, column: version }),
      this.addColumn({ ...blocks, column: version }),
      this.dropConstraint({
        ...blocks,
        constraint: 'catalog_block_template_name_fkey',
        kind: 'foreignKey',
      }),
      this.dropConstraint({
        ...blocks,
        constraint: 'catalog_block_type_key',
        kind: 'unique',
      }),
      this.dropIndex({
        ...blocks,
        index: 'catalog_block_template_name_idx_7eef8b61',
      }),
      this.dropConstraint({
        ...templates,
        constraint: 'block_template_pkey',
        kind: 'primaryKey',
      }),
      this.addPrimaryKey({
        ...templates,
        constraint: 'block_template_pkey',
        columns: ['version', 'name'],
      }),
      this.addUnique({
        ...blocks,
        constraint: 'catalog_block_version_type_key',
        columns: ['version', 'type'],
      }),
      this.createIndex({
        ...blocks,
        index: 'catalog_block_version_template_name_idx_8a58b873',
        columns: ['version', 'template_name'],
      }),
      this.addForeignKey({
        ...blocks,
        foreignKey: {
          name: 'catalog_block_version_template_name_fkey',
          columns: ['version', 'template_name'],
          references: { ...templates, columns: ['version', 'name'] },
          onDelete: 'restrict',
          onUpdate: 'cascade',
        },
      }),
    ]
  }
}

void MigrationCLI.run(import.meta.url, M)

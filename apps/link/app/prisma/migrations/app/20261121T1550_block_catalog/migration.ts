#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  primaryKey,
} from '@prisma/orm-postgres/migration'
import endContract from '../../snapshots/d22eaa9a17b5d56da490a5574b3bfb1ca9990252ea87569a0effc7924dfa601c/contract.json' with { type: 'json' }
import type { Contract as End } from '../../snapshots/d22eaa9a17b5d56da490a5574b3bfb1ca9990252ea87569a0effc7924dfa601c/contract'

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.createSchema({ schema: 'public' }),
      this.createTable({
        schema: 'public',
        table: 'block_template',
        columns: [
          col('definition', 'json', {
            notNull: true,
            codecRef: { codecId: 'pg/json@1' },
          }),
          col('name', 'text', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1' },
          }),
        ],
        constraints: [primaryKey(['name'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'catalog_block',
        columns: [
          col('definition', 'json', {
            notNull: true,
            codecRef: { codecId: 'pg/json@1' },
          }),
          col('id', 'uuid', {
            notNull: true,
            default: fn('gen_random_uuid()'),
            codecRef: { codecId: 'pg/uuid@1' },
          }),
          col('template_name', 'text', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('type', 'text', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1' },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addUnique({
        schema: 'public',
        table: 'catalog_block',
        constraint: 'catalog_block_type_key',
        columns: ['type'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'catalog_block',
        index: 'catalog_block_template_name_idx_7eef8b61',
        columns: ['template_name'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'catalog_block',
        foreignKey: {
          name: 'catalog_block_template_name_fkey',
          columns: ['template_name'],
          references: {
            schema: 'public',
            table: 'block_template',
            columns: ['name'],
          },
          onDelete: 'restrict',
          onUpdate: 'cascade',
        },
      }),
    ]
  }
}

void MigrationCLI.run(import.meta.url, M)

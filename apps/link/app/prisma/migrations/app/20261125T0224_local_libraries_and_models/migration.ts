#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  lit,
  primaryKey,
} from '@prisma/orm-postgres/migration'
import endContract from '../../snapshots/593a3e73ad631112fc2f3fc4ba6a8fa8ddd4a1e292c864fcb586150cbd6a4c97/contract.json' with { type: 'json' }
import startContract from '../../snapshots/d22eaa9a17b5d56da490a5574b3bfb1ca9990252ea87569a0effc7924dfa601c/contract.json' with { type: 'json' }
import type { Contract as End } from '../../snapshots/593a3e73ad631112fc2f3fc4ba6a8fa8ddd4a1e292c864fcb586150cbd6a4c97/contract'
import type { Contract as Start } from '../../snapshots/d22eaa9a17b5d56da490a5574b3bfb1ca9990252ea87569a0effc7924dfa601c/contract'

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'catalog_library',
        columns: [
          col('display_order', 'int4', {
            notNull: true,
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('id', 'int4', {
            notNull: true,
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('is_public', 'bool', {
            notNull: true,
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('kind', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
          col('name', 'text', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('owner_id', 'text', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1' },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'diagram_model',
        columns: [
          col('config', 'json', {
            notNull: true,
            codecRef: { codecId: 'pg/json@1' },
          }),
          col('creator_id', 'text', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('description', 'text', {
            notNull: true,
            default: lit(''),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('graph_model', 'json', {
            notNull: true,
            codecRef: { codecId: 'pg/json@1' },
          }),
          col('id', 'SERIAL', {
            notNull: true,
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('is_public', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('last_update', 'timestamptz(3)', {
            notNull: true,
            default: fn('now()'),
            codecRef: {
              codecId: 'pg/timestamptz-string@1',
              typeParams: { precision: 3 },
            },
          }),
          col('model_name', 'text', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('plant_id', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addUnique({
        schema: 'public',
        table: 'diagram_model',
        constraint: 'diagram_model_creator_id_model_name_key',
        columns: ['creator_id', 'model_name'],
      }),
    ]
  }
}

void MigrationCLI.run(import.meta.url, M)

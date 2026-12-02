#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  primaryKey,
} from '@prisma/orm-postgres/migration'
import endContract from '../../snapshots/686db7a4e52af70e165ff887080b1d0764bbfeaac2b7fa534c5e7c8140c39d07/contract.json' with { type: 'json' }
import startContract from '../../snapshots/8448c46f7837cc158790645be0e1d06217f69fcbd2bd9e262e3acbe06b1a6fa0/contract.json' with { type: 'json' }
import type { Contract as End } from '../../snapshots/686db7a4e52af70e165ff887080b1d0764bbfeaac2b7fa534c5e7c8140c39d07/contract'
import type { Contract as Start } from '../../snapshots/8448c46f7837cc158790645be0e1d06217f69fcbd2bd9e262e3acbe06b1a6fa0/contract'

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract
  override readonly endContractJson = endContract

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'agent_conversation',
        columns: [
          col('created_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('id', 'text', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('title', 'text', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('updated_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('user_id', 'text', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1' },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'agent_message',
        columns: [
          col('conversation_id', 'text', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('created_at', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('id', 'text', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('metadata', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
          col('parts', 'jsonb', {
            notNull: true,
            codecRef: { codecId: 'pg/jsonb@1' },
          }),
          col('role', 'text', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('sequence', 'int4', {
            notNull: true,
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('status', 'text', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'agent_message_role_8950e2f9',
            "role IN ('user', 'assistant')",
          ),
          checkExpression(
            'agent_message_status_df836d13',
            "status IN ('generating', 'completed', 'stopped', 'failed')",
          ),
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'agent_message',
        constraint: 'agent_message_conversation_id_sequence_key',
        columns: ['conversation_id', 'sequence'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'agent_conversation',
        index: 'agent_conversation_user_id_idx_6c952402',
        columns: ['user_id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'agent_conversation',
        index: 'agent_conversation_user_id_updated_at_idx_f41263b4',
        columns: ['user_id', 'updated_at'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'agent_message',
        index: 'agent_message_conversation_id_idx_0c3639df',
        columns: ['conversation_id'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'agent_conversation',
        foreignKey: {
          name: 'agent_conversation_user_id_fkey',
          columns: ['user_id'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'agent_message',
        foreignKey: {
          name: 'agent_message_conversation_id_fkey',
          columns: ['conversation_id'],
          references: {
            schema: 'public',
            table: 'agent_conversation',
            columns: ['id'],
          },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
    ]
  }
}

MigrationCLI.run(import.meta.url, M)

// tables-tool.ts — tool / tool_call

import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { createdAtColumn, updatedAtColumn } from './schema-helpers';

export const tool = sqliteTable(
  'tool',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    inputSchema: text('input_schema').notNull().default('{}'),
    category: text('category').notNull().default('general'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    isBuiltin: integer('is_builtin', { mode: 'boolean' }).notNull().default(false),
    pluginId: text('plugin_id'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    nameIdx: index('idx_tool_name').on(t.name),
    categoryIdx: index('idx_tool_category').on(t.category),
  }),
);

export const toolCall = sqliteTable(
  'tool_call',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id').notNull(),
    toolName: text('tool_name').notNull(),
    arguments: text('arguments').notNull().default('{}'),
    result: text('result'),
    isError: integer('is_error', { mode: 'boolean' }).notNull().default(false),
    durationMs: integer('duration_ms'),
    iteration: integer('iteration').notNull().default(0),
    seq: integer('seq').notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => ({
    sessionIdx: index('idx_tool_call_session').on(t.sessionId),
    toolIdx: index('idx_tool_call_tool').on(t.toolName),
    sessionSeqIdx: index('idx_tool_call_session_seq').on(t.sessionId, t.seq),
  }),
);

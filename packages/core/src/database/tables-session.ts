// tables-session.ts — session / session_message / session_file / session_permission / session_input

import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { workspace } from './tables-misc';
import { createdAtColumn, updatedAtColumn } from './schema-helpers';

export const session = sqliteTable(
  'session',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull().default(''),
    workspaceId: text('workspace_id').references(() => workspace.id, { onDelete: 'set null' }),
    provider: text('provider').notNull().default(''),
    model: text('model').notNull().default(''),
    tokensInput: integer('tokens_input').notNull().default(0),
    tokensOutput: integer('tokens_output').notNull().default(0),
    tokensReasoning: integer('tokens_reasoning').notNull().default(0),
    tokensCacheRead: integer('tokens_cache_read').notNull().default(0),
    tokensCacheWrite: integer('tokens_cache_write').notNull().default(0),
    archivedAt: integer('archived_at'),
    // P1-A-2: per-session trace_id (crypto.randomUUID()) for observability correlation
    traceId: text('trace_id'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    workspaceIdx: index('idx_session_workspace').on(t.workspaceId),
    archivedIdx: index('idx_session_archived').on(t.archivedAt),
    updatedAtIdx: index('idx_session_updated').on(t.updatedAt),
  }),
);

export const sessionMessage = sqliteTable(
  'session_message',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => session.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['user', 'assistant', 'system', 'tool'] }).notNull(),
    content: text('content').notNull().default(''),
    thinking: text('thinking'),
    partsJson: text('parts_json').notNull().default('[]'),
    toolCallsJson: text('tool_calls_json').notNull().default('[]'),
    toolResultsJson: text('tool_results_json').notNull().default('[]'),
    seq: integer('seq').notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => ({
    sessionSeqIdx: index('idx_session_message_session_seq').on(t.sessionId, t.seq),
    sessionCreatedIdx: index('idx_session_message_created').on(t.sessionId, t.createdAt),
  }),
);

export const sessionFile = sqliteTable(
  'session_file',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => session.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    content: text('content'),
    mimeType: text('mime_type').notNull().default('text/plain'),
    sizeBytes: integer('size_bytes').notNull().default(0),
    lineStart: integer('line_start'),
    lineEnd: integer('line_end'),
    createdAt: createdAtColumn(),
  },
  (t) => ({
    sessionIdx: index('idx_session_file_session').on(t.sessionId),
    pathIdx: index('idx_session_file_path').on(t.path),
  }),
);

export const sessionPermission = sqliteTable(
  'session_permission',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => session.id, { onDelete: 'cascade' }),
    toolName: text('tool_name').notNull(),
    operation: text('operation').notNull(),
    status: text('status', { enum: ['pending', 'approved', 'rejected', 'blocked'] }).notNull(),
    reason: text('reason'),
    decidedBy: text('decided_by'),
    decidedAt: integer('decided_at'),
    createdAt: createdAtColumn(),
  },
  (t) => ({
    sessionIdx: index('idx_session_permission_session').on(t.sessionId),
    statusIdx: index('idx_session_permission_status').on(t.status),
  }),
);

// session_input — durable prompt admission inbox
// 用户/steer/queue 输入持久化, pending → promoted/dropped 状态机
// 对应 spec: bridge-benchmark-gaps-v1 Task 1
export const sessionInput = sqliteTable(
  'session_input',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => session.id, { onDelete: 'cascade' }),
    inputType: text('input_type', { enum: ['user', 'steer', 'queue'] }).notNull(),
    content: text('content').notNull(),
    status: text('status', { enum: ['pending', 'promoted', 'dropped'] })
      .notNull()
      .default('pending'),
    createdAt: createdAtColumn(),
    promotedAt: integer('promoted_at'),
  },
  (t) => ({
    sessionIdIdx: index('idx_session_input_session_id').on(t.sessionId),
    statusCreatedIdx: index('idx_session_input_status').on(t.status, t.createdAt),
  }),
);

// ─── P1-15: Event-Sourced Session Input ───────────────────────────
//
// 与 session_input 的关系：
// - session_input: durable prompt admission inbox（pending → promoted/dropped 状态机）
// - session_input_event: 真正的 event-sourced 事件日志（user_input/tool_result/assistant_response/system）
//   用于 replay 重建 session 上下文；sequence 单调递增。
//
// 不修改现有 session 表 schema，仅新增表（AGENTS.md 约束）。
// 与 OpenCode session_input 表的差异：OpenCode 用 admitted_seq/promoted_seq 双 seq 状态机；
// CodePilot 化简为单 sequence + eventType，配合 ContextEpochAgent 生成 snapshot。

export const sessionInputEvent = sqliteTable(
  'session_input_event',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sessionId: text('session_id')
      .notNull()
      .references(() => session.id, { onDelete: 'cascade' }),
    sequence: integer('sequence').notNull(),
    eventType: text('event_type', {
      enum: ['user_input', 'tool_result', 'assistant_response', 'system'],
    }).notNull(),
    payload: text('payload').notNull().default('{}'),
    createdAt: createdAtColumn(),
  },
  (t) => ({
    sessionSeqIdx: index('idx_session_input_event_session_seq').on(t.sessionId, t.sequence),
    sessionCreatedIdx: index('idx_session_input_event_session_created').on(
      t.sessionId,
      t.createdAt,
    ),
  }),
);

// session_context_snapshot — P1-15: 基于 epoch 的上下文快照（与现有 context_snapshot 表区分）
//
// 与现有 context_snapshot 表的关系：
// - context_snapshot: 通用 context 管理快照（strategy 字段，text id，无 epoch）
// - session_context_snapshot: P1-15 引入的 epoch-based 上下文快照（integer id + epoch 字段）
//   用于 EventStore replay 后的 baseline，避免每次重放全部事件。
//
// 命名加 `session_` 前缀避免与现有 context_snapshot 表冲突。

export const sessionContextSnapshot = sqliteTable(
  'session_context_snapshot',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sessionId: text('session_id')
      .notNull()
      .references(() => session.id, { onDelete: 'cascade' }),
    epoch: integer('epoch').notNull(),
    messages: text('messages').notNull().default('[]'),
    tokenCount: integer('token_count').notNull().default(0),
    createdAt: createdAtColumn(),
  },
  (t) => ({
    sessionEpochIdx: index('idx_session_context_snapshot_session_epoch').on(t.sessionId, t.epoch),
    sessionCreatedIdx: index('idx_session_context_snapshot_session_created').on(
      t.sessionId,
      t.createdAt,
    ),
  }),
);

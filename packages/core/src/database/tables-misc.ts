// tables-misc.ts — workspace / auth / config / memory / knowledge / audit / telemetry / scheduler / repomap / context
//
// 依赖 schema-helpers.ts (createdAtColumn / updatedAtColumn)
// 被 schema.ts 和 tables-session.ts 导入 (workspace 外键)

import { sql } from 'drizzle-orm';
import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { createdAtColumn, updatedAtColumn } from './schema-helpers';

// ─── workspace ──────────────────────────────────────────────────

export const workspace = sqliteTable(
  'workspace',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull().default(''),
    rootPath: text('root_path').notNull(),
    gitBranch: text('git_branch'),
    gitRemote: text('git_remote'),
    iconUrl: text('icon_url'),
    settingsJson: text('settings_json').notNull().default('{}'),
    syncOwner: text('sync_owner'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    rootPathIdx: index('idx_workspace_root_path').on(t.rootPath),
  }),
);

// ─── auth ───────────────────────────────────────────────────────

export const authToken = sqliteTable(
  'auth_token',
  {
    id: text('id').primaryKey(),
    provider: text('provider').notNull(),
    tokenType: text('token_type').notNull(),
    accessToken: text('access_token').notNull(),
    refreshToken: text('refresh_token'),
    expiresAt: integer('expires_at'),
    scope: text('scope'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    providerIdx: index('idx_auth_token_provider').on(t.provider),
  }),
);

export const authPermission = sqliteTable(
  'auth_permission',
  {
    id: text('id').primaryKey(),
    provider: text('provider').notNull(),
    scope: text('scope').notNull(),
    granted: integer('granted', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAtColumn(),
  },
  (t) => ({
    providerScopeIdx: index('idx_auth_permission_provider_scope').on(t.provider, t.scope),
  }),
);

// ─── config ─────────────────────────────────────────────────────

export const config = sqliteTable('config', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  category: text('category').notNull().default('general'),
  createdAt: createdAtColumn(),
  updatedAt: updatedAtColumn(),
});

export const configOverride = sqliteTable(
  'config_override',
  {
    id: text('id').primaryKey(),
    key: text('key').notNull(),
    value: text('value').notNull(),
    scope: text('scope', { enum: ['project', 'user', 'workspace'] })
      .notNull()
      .default('user'),
    workspaceId: text('workspace_id').references(() => workspace.id, { onDelete: 'cascade' }),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    keyScopeIdx: index('idx_config_override_key_scope').on(t.key, t.scope),
  }),
);

// ─── memory ─────────────────────────────────────────────────────

export const memory = sqliteTable(
  'memory',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    key: text('key').notNull().unique(),
    content: text('content').notNull(),
    scope: text('scope', { enum: ['project', 'general'] })
      .notNull()
      .default('general'),
    workspaceRoot: text('workspace_root'),
    schemaVersion: integer('schema_version').notNull().default(1),
    tags: text('tags').notNull().default('[]'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    scopeIdx: index('idx_memory_scope').on(t.scope),
    workspaceIdx: index('idx_memory_workspace').on(t.workspaceRoot),
  }),
);

export const memoryChunk = sqliteTable(
  'memory_chunk',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    memoryId: integer('memory_id')
      .notNull()
      .references(() => memory.id, { onDelete: 'cascade' }),
    content: text('content').notNull(),
    embedding: text('embedding'),
    seq: integer('seq').notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => ({
    memoryIdx: index('idx_memory_chunk_memory').on(t.memoryId),
  }),
);

// ─── knowledge ──────────────────────────────────────────────────

export const knowledgeBase = sqliteTable('knowledge_base', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description'),
  workspaceRoot: text('workspace_root'),
  createdAt: createdAtColumn(),
  updatedAt: updatedAtColumn(),
});

export const knowledgeDoc = sqliteTable(
  'knowledge_doc',
  {
    id: text('id').primaryKey(),
    baseId: text('base_id')
      .notNull()
      .references(() => knowledgeBase.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    content: text('content').notNull(),
    embedding: text('embedding'),
    metadata: text('metadata').notNull().default('{}'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    baseIdx: index('idx_knowledge_doc_base').on(t.baseId),
  }),
);

// ─── audit ──────────────────────────────────────────────────────

export const auditLog = sqliteTable(
  'audit_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    type: text('type').notNull(),
    level: text('level', { enum: ['debug', 'info', 'warn', 'error'] })
      .notNull()
      .default('info'),
    details: text('details').notNull().default('{}'),
    result: text('result'),
    error: text('error'),
    // P1-A-1: observability columns - session/trace correlation + high-res timestamp
    sessionId: text('session_id'),
    traceId: text('trace_id'),
    eventTag: text('event_tag'),
    tsMs: integer('ts_ms'),
    createdAt: createdAtColumn(),
  },
  (t) => ({
    typeIdx: index('idx_audit_log_type').on(t.type),
    levelIdx: index('idx_audit_log_level').on(t.level),
    createdIdx: index('idx_audit_log_created').on(t.createdAt),
    sessionIdx: index('idx_audit_log_session').on(t.sessionId),
    traceIdx: index('idx_audit_log_trace').on(t.traceId),
  }),
);

// ─── telemetry ──────────────────────────────────────────────────

export const telemetry = sqliteTable(
  'telemetry',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    metricName: text('metric_name').notNull(),
    metricValue: real('metric_value').notNull(),
    attributes: text('attributes').notNull().default('{}'),
    createdAt: createdAtColumn(),
  },
  (t) => ({
    nameIdx: index('idx_telemetry_name').on(t.metricName),
    createdIdx: index('idx_telemetry_created').on(t.createdAt),
  }),
);

// ─── scheduler ──────────────────────────────────────────────────

export const scheduledTasks = sqliteTable(
  'scheduled_tasks',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    triggerType: text('trigger_type').notNull(),
    triggerConfig: text('trigger_config').notNull().default('{}'),
    actionType: text('action_type').notNull(),
    actionConfig: text('action_config').notNull().default('{}'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    lastRunAt: integer('last_run_at'),
    nextRunAt: integer('next_run_at'),
    runCount: integer('run_count').notNull().default(0),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    enabledIdx: index('idx_scheduled_tasks_enabled').on(t.enabled),
    nextRunIdx: index('idx_scheduled_tasks_next_run').on(t.nextRunAt),
  }),
);

// ─── repomap ────────────────────────────────────────────────────

export const repomapCache = sqliteTable(
  'repomap_cache',
  {
    id: text('id').primaryKey(),
    workspaceRoot: text('workspace_root').notNull(),
    filePath: text('file_path').notNull(),
    symbols: text('symbols').notNull().default('[]'),
    hash: text('hash').notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    workspaceIdx: index('idx_repomap_cache_workspace').on(t.workspaceRoot),
    fileIdx: index('idx_repomap_cache_file').on(t.filePath),
  }),
);

// ─── event (Event Sourcing) ─────────────────────────────────────

export const event = sqliteTable(
  'event',
  {
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    sessionId: text('session_id'),
    type: text('type').notNull(),
    data: text('data').notNull().default('{}'),
    createdAt: createdAtColumn(),
  },
  (t) => ({
    sessionIdx: index('idx_event_session').on(t.sessionId),
    typeIdx: index('idx_event_type').on(t.type),
    createdIdx: index('idx_event_created').on(t.createdAt),
  }),
);

// ─── saved permission (持久化权限) ──────────────────────────────

export const savedPermission = sqliteTable(
  'saved_permission',
  {
    id: text('id').primaryKey(),
    action: text('action').notNull(),
    resource: text('resource').notNull(),
    effect: text('effect', { enum: ['allow', 'deny', 'correct'] }).notNull(),
    source: text('source', { enum: ['config', 'saved', 'prompt', 'api'] })
      .notNull()
      .default('prompt'),
    workspaceId: text('workspace_id'),
    agentId: text('agent_id'),
    metadata: text('metadata').notNull().default('{}'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    actionIdx: index('idx_saved_permission_action').on(t.action),
    resourceIdx: index('idx_saved_permission_resource').on(t.resource),
    workspaceIdx: index('idx_saved_permission_workspace').on(t.workspaceId),
  }),
);

// ─── context ────────────────────────────────────────────────────

export const contextHistory = sqliteTable(
  'context_history',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id').notNull(),
    action: text('action').notNull(),
    tokenCount: integer('token_count').notNull().default(0),
    details: text('details').notNull().default('{}'),
    createdAt: createdAtColumn(),
  },
  (t) => ({
    sessionIdx: index('idx_context_history_session').on(t.sessionId),
    createdIdx: index('idx_context_history_created').on(t.createdAt),
  }),
);

export const contextSnapshot = sqliteTable(
  'context_snapshot',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id').notNull(),
    messages: text('messages').notNull().default('[]'),
    tokenCount: integer('token_count').notNull().default(0),
    strategy: text('strategy').notNull().default('none'),
    createdAt: createdAtColumn(),
  },
  (t) => ({
    sessionIdx: index('idx_context_snapshot_session').on(t.sessionId),
    createdIdx: index('idx_context_snapshot_created').on(t.createdAt),
  }),
);

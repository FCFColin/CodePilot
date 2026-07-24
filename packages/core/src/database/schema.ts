// Drizzle SQLite Schema — 28 表定义
//
// 按业务域拆分为 4 个子模块:
//   tables-session.ts  — session / session_message / session_file / session_permission / session_input
//                         session_input_event / session_context_snapshot (P1-15)
//   tables-provider.ts — provider / provider_model
//   tables-tool.ts     — tool / tool_call
//   tables-misc.ts     — auth / config / memory / knowledge / audit / telemetry / workspace / scheduler / repomap / context / event / saved_permission

import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { workspace } from './tables-misc';

// ─── 时间戳列 (从 schema-helpers 导入, 避免循环依赖) ─────────────

export { createdAtColumn, updatedAtColumn } from './schema-helpers';

// ─── Re-export 所有表 ───────────────────────────────────────────

export { workspace } from './tables-misc';
export {
  session,
  sessionMessage,
  sessionFile,
  sessionPermission,
  sessionInput,
  sessionInputEvent,
  sessionContextSnapshot,
} from './tables-session';
export { provider, providerModel } from './tables-provider';
export { tool, toolCall } from './tables-tool';
export {
  authToken,
  authPermission,
  config,
  configOverride,
  memory,
  memoryChunk,
  knowledgeBase,
  knowledgeDoc,
  auditLog,
  telemetry,
  scheduledTasks,
  repomapCache,
  contextHistory,
  contextSnapshot,
  event,
  savedPermission,
} from './tables-misc';

// ─── Schema 汇总 ────────────────────────────────────────────────

import {
  session,
  sessionMessage,
  sessionFile,
  sessionPermission,
  sessionInput,
  sessionInputEvent,
  sessionContextSnapshot,
} from './tables-session';
import { provider, providerModel } from './tables-provider';
import { tool, toolCall } from './tables-tool';
import {
  authToken,
  authPermission,
  config,
  configOverride,
  memory,
  memoryChunk,
  knowledgeBase,
  knowledgeDoc,
  auditLog,
  telemetry,
  scheduledTasks,
  repomapCache,
  contextHistory,
  contextSnapshot,
  event,
  savedPermission,
} from './tables-misc';

export const schema = {
  session,
  sessionMessage,
  sessionFile,
  sessionPermission,
  sessionInput,
  sessionInputEvent,
  sessionContextSnapshot,
  provider,
  providerModel,
  tool,
  toolCall,
  authToken,
  authPermission,
  config,
  configOverride,
  memory,
  memoryChunk,
  knowledgeBase,
  knowledgeDoc,
  auditLog,
  telemetry,
  workspace,
  scheduledTasks,
  repomapCache,
  contextHistory,
  contextSnapshot,
  event,
  savedPermission,
};

export type Schema = typeof schema;

import { drizzle } from 'drizzle-orm/libsql';
export type Database = ReturnType<typeof drizzle<typeof schema>>;

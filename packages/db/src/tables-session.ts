// tables-session.ts — session / session_message / session_file / session_permission / session_input

import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { workspace } from "./tables-misc"
import { createdAtColumn, updatedAtColumn } from "./schema-helpers"

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull().default(""),
    workspaceId: text("workspace_id").references(() => workspace.id, { onDelete: "set null" }),
    provider: text("provider").notNull().default(""),
    model: text("model").notNull().default(""),
    tokensInput: integer("tokens_input").notNull().default(0),
    tokensOutput: integer("tokens_output").notNull().default(0),
    tokensReasoning: integer("tokens_reasoning").notNull().default(0),
    tokensCacheRead: integer("tokens_cache_read").notNull().default(0),
    tokensCacheWrite: integer("tokens_cache_write").notNull().default(0),
    archivedAt: integer("archived_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    workspaceIdx: index("idx_session_workspace").on(t.workspaceId),
    archivedIdx: index("idx_session_archived").on(t.archivedAt),
    updatedAtIdx: index("idx_session_updated").on(t.updatedAt),
  }),
)

export const sessionMessage = sqliteTable(
  "session_message",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id").notNull().references(() => session.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["user", "assistant", "system", "tool"] }).notNull(),
    content: text("content").notNull().default(""),
    thinking: text("thinking"),
    partsJson: text("parts_json").notNull().default("[]"),
    toolCallsJson: text("tool_calls_json").notNull().default("[]"),
    toolResultsJson: text("tool_results_json").notNull().default("[]"),
    seq: integer("seq").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => ({
    sessionSeqIdx: index("idx_session_message_session_seq").on(t.sessionId, t.seq),
    sessionCreatedIdx: index("idx_session_message_created").on(t.sessionId, t.createdAt),
  }),
)

export const sessionFile = sqliteTable(
  "session_file",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id").notNull().references(() => session.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    content: text("content"),
    mimeType: text("mime_type").notNull().default("text/plain"),
    sizeBytes: integer("size_bytes").notNull().default(0),
    lineStart: integer("line_start"),
    lineEnd: integer("line_end"),
    createdAt: createdAtColumn(),
  },
  (t) => ({
    sessionIdx: index("idx_session_file_session").on(t.sessionId),
    pathIdx: index("idx_session_file_path").on(t.path),
  }),
)

export const sessionPermission = sqliteTable(
  "session_permission",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id").notNull().references(() => session.id, { onDelete: "cascade" }),
    toolName: text("tool_name").notNull(),
    operation: text("operation").notNull(),
    status: text("status", { enum: ["pending", "approved", "rejected", "blocked"] }).notNull(),
    reason: text("reason"),
    decidedBy: text("decided_by"),
    decidedAt: integer("decided_at"),
    createdAt: createdAtColumn(),
  },
  (t) => ({
    sessionIdx: index("idx_session_permission_session").on(t.sessionId),
    statusIdx: index("idx_session_permission_status").on(t.status),
  }),
)

// session_input — durable prompt admission inbox
// 用户/steer/queue 输入持久化, pending → promoted/dropped 状态机
// 对应 spec: bridge-benchmark-gaps-v1 Task 1
export const sessionInput = sqliteTable(
  "session_input",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id").notNull().references(() => session.id, { onDelete: "cascade" }),
    inputType: text("input_type", { enum: ["user", "steer", "queue"] }).notNull(),
    content: text("content").notNull(),
    status: text("status", { enum: ["pending", "promoted", "dropped"] }).notNull().default("pending"),
    createdAt: createdAtColumn(),
    promotedAt: integer("promoted_at"),
  },
  (t) => ({
    sessionIdIdx: index("idx_session_input_session_id").on(t.sessionId),
    statusCreatedIdx: index("idx_session_input_status").on(t.status, t.createdAt),
  }),
)

// Drizzle SQLite Schema — CodePilot 19 表完整定义
// 参考 OpenCode 19 表设计，按 CodePilot 业务需求调整字段（不强求 100% 对齐）
// 对应 ADR-027: 全盘 Drizzle (CodePilot 19 表 + 事件溯源)
//
// 19 表清单（与实际 sqliteTable 定义一一对应）：
//  1.  session            — 会话元信息
//  2.  session_message    — 会话消息（user/assistant/system/tool）
//  3.  session_file       — 会话文件附件
//  4.  session_permission — 会话权限（三层安全审批）
//  5.  provider           — LLM Provider 配置（Anthropic/OpenAI/Google 等 12 家）
//  6.  provider_model     — Provider 模型配置（含 token 上限/价格等）
//  7.  tool               — 工具注册表（builtin + MCP + plugin）
//  8.  tool_call          — 工具调用记录（含输入/输出/状态）
//  9.  auth_token         — 认证令牌（API key / OAuth token）
// 10.  auth_permission    — 认证权限（令牌 → 工具/资源授权）
// 11.  config             — 配置项（key-value，全局默认）
// 12.  config_override    — 配置覆盖（workspace/project 级别覆盖）
// 13.  memory             — 记忆元信息（scope=project/general，对应 Python MemoryEntry）
// 14.  memory_chunk       — 记忆分块（向量检索用，存 embedding）
// 15.  knowledge_base     — 知识库（文档集合）
// 16.  knowledge_doc      — 知识文档（属于某个知识库）
// 17.  audit_log          — 审计日志（三层安全事件 / 工具执行 / LLM 调用）
// 18.  telemetry          — 遥测数据（性能指标 / 使用统计）
// 19.  workspace          — 工作区（项目根目录 / 名称 / 元数据）

import { sql } from "drizzle-orm"
import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core"

// ---------------------------------------------------------------------------
// 时间戳约定（与 OpenCode Timestamps 一致，毫秒整数）
// ---------------------------------------------------------------------------

const createdAtColumn = () =>
  integer("created_at")
    .notNull()
    .default(sql`(unixepoch() * 1000)`)

const updatedAtColumn = () =>
  integer("updated_at")
    .notNull()
    .default(sql`(unixepoch() * 1000)`)

// ---------------------------------------------------------------------------
// 1. session — 会话元信息
// ---------------------------------------------------------------------------

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull().default(""),
    workspaceId: text("workspace_id").references(() => workspace.id, {
      onDelete: "set null",
    }),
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

// ---------------------------------------------------------------------------
// 2. session_message — 会话消息
// ---------------------------------------------------------------------------

export const sessionMessage = sqliteTable(
  "session_message",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => session.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["user", "assistant", "system", "tool"] }).notNull(),
    content: text("content").notNull().default(""),
    thinking: text("thinking"),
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

// ---------------------------------------------------------------------------
// 3. session_file — 会话文件附件
// ---------------------------------------------------------------------------

export const sessionFile = sqliteTable(
  "session_file",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => session.id, { onDelete: "cascade" }),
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

// ---------------------------------------------------------------------------
// 4. session_permission — 会话权限（三层安全审批）
// ---------------------------------------------------------------------------

export const sessionPermission = sqliteTable(
  "session_permission",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => session.id, { onDelete: "cascade" }),
    toolName: text("tool_name").notNull(),
    operation: text("operation").notNull(),
    status: text("status", {
      enum: ["pending", "approved", "rejected", "blocked"],
    }).notNull(),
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

// ---------------------------------------------------------------------------
// 5. provider — LLM Provider 配置
// ---------------------------------------------------------------------------

export const provider = sqliteTable(
  "provider",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull().unique(),
    type: text("type", {
      enum: ["openai", "anthropic", "google", "ollama", "lmstudio", "custom"],
    }).notNull(),
    baseUrl: text("base_url").notNull().default(""),
    apiKeyRef: text("api_key_ref"),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    priority: integer("priority").notNull().default(0),
    configJson: text("config_json").notNull().default("{}"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    enabledIdx: index("idx_provider_enabled").on(t.enabled),
    priorityIdx: index("idx_provider_priority").on(t.priority),
  }),
)

// ---------------------------------------------------------------------------
// 6. provider_model — Provider 模型配置
// ---------------------------------------------------------------------------

export const providerModel = sqliteTable(
  "provider_model",
  {
    id: text("id").primaryKey(),
    providerId: text("provider_id")
      .notNull()
      .references(() => provider.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    displayName: text("display_name").notNull().default(""),
    contextWindow: integer("context_window").notNull().default(0),
    maxOutput: integer("max_output").notNull().default(0),
    inputPricePer1k: real("input_price_per_1k").notNull().default(0),
    outputPricePer1k: real("output_price_per_1k").notNull().default(0),
    supportsStream: integer("supports_stream", { mode: "boolean" }).notNull().default(true),
    supportsVision: integer("supports_vision", { mode: "boolean" }).notNull().default(false),
    supportsThinking: integer("supports_thinking", { mode: "boolean" }).notNull().default(false),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    metadataJson: text("metadata_json").notNull().default("{}"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    providerIdx: index("idx_provider_model_provider").on(t.providerId),
    nameIdx: index("idx_provider_model_name").on(t.name),
  }),
)

// ---------------------------------------------------------------------------
// 7. tool — 工具注册表
// ---------------------------------------------------------------------------

export const tool = sqliteTable(
  "tool",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull().unique(),
    displayName: text("display_name").notNull().default(""),
    description: text("description").notNull().default(""),
    category: text("category").notNull().default("builtin"),
    source: text("source", {
      enum: ["builtin", "mcp", "plugin"],
    }).notNull(),
    schemaJson: text("schema_json").notNull().default("{}"),
    requiresApproval: integer("requires_approval", { mode: "boolean" }).notNull().default(false),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    version: text("version").notNull().default("1.0.0"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    sourceIdx: index("idx_tool_source").on(t.source),
    enabledIdx: index("idx_tool_enabled").on(t.enabled),
    categoryIdx: index("idx_tool_category").on(t.category),
  }),
)

// ---------------------------------------------------------------------------
// 8. tool_call — 工具调用记录
// ---------------------------------------------------------------------------

export const toolCall = sqliteTable(
  "tool_call",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id").references(() => session.id, {
      onDelete: "cascade",
    }),
    messageId: text("message_id").references(() => sessionMessage.id, {
      onDelete: "cascade",
    }),
    toolName: text("tool_name").notNull(),
    inputJson: text("input_json").notNull().default("{}"),
    outputJson: text("output_json").notNull().default("{}"),
    status: text("status", {
      enum: ["pending", "running", "success", "error", "cancelled"],
    }).notNull(),
    errorMessage: text("error_message"),
    durationMs: integer("duration_ms").notNull().default(0),
    tokensUsed: integer("tokens_used").notNull().default(0),
    startedAt: integer("started_at"),
    finishedAt: integer("finished_at"),
    createdAt: createdAtColumn(),
  },
  (t) => ({
    sessionIdx: index("idx_tool_call_session").on(t.sessionId),
    messageIdx: index("idx_tool_call_message").on(t.messageId),
    toolNameIdx: index("idx_tool_call_tool_name").on(t.toolName),
    statusIdx: index("idx_tool_call_status").on(t.status),
    createdIdx: index("idx_tool_call_created").on(t.createdAt),
  }),
)

// ---------------------------------------------------------------------------
// 9. auth_token — 认证令牌
// ---------------------------------------------------------------------------

export const authToken = sqliteTable(
  "auth_token",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    provider: text("provider").notNull().default(""),
    tokenType: text("token_type", {
      enum: ["api_key", "oauth", "bearer", "basic"],
    }).notNull(),
    tokenHash: text("token_hash").notNull(),
    tokenEncrypted: text("token_encrypted").notNull(),
    expiresAt: integer("expires_at"),
    lastUsedAt: integer("last_used_at"),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    metadataJson: text("metadata_json").notNull().default("{}"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    providerIdx: index("idx_auth_token_provider").on(t.provider),
    enabledIdx: index("idx_auth_token_enabled").on(t.enabled),
    expiresIdx: index("idx_auth_token_expires").on(t.expiresAt),
  }),
)

// ---------------------------------------------------------------------------
// 10. auth_permission — 认证权限
// ---------------------------------------------------------------------------

export const authPermission = sqliteTable(
  "auth_permission",
  {
    id: text("id").primaryKey(),
    tokenId: text("token_id")
      .notNull()
      .references(() => authToken.id, { onDelete: "cascade" }),
    resource: text("resource").notNull(),
    action: text("action").notNull(),
    allowed: integer("allowed", { mode: "boolean" }).notNull().default(false),
    constraintsJson: text("constraints_json").notNull().default("{}"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    tokenIdx: index("idx_auth_permission_token").on(t.tokenId),
    resourceIdx: index("idx_auth_permission_resource").on(t.resource),
  }),
)

// ---------------------------------------------------------------------------
// 11. config — 配置项（key-value，全局默认）
// ---------------------------------------------------------------------------

export const config = sqliteTable(
  "config",
  {
    key: text("key").primaryKey(),
    value: text("value").notNull(),
    valueType: text("value_type", {
      enum: ["string", "number", "boolean", "object", "array"],
    }).notNull(),
    description: text("description").notNull().default(""),
    category: text("category").notNull().default("general"),
    isSecret: integer("is_secret", { mode: "boolean" }).notNull().default(false),
    isReadonly: integer("is_readonly", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    categoryIdx: index("idx_config_category").on(t.category),
    secretIdx: index("idx_config_secret").on(t.isSecret),
  }),
)

// ---------------------------------------------------------------------------
// 12. config_override — 配置覆盖（workspace/project 级别覆盖）
// ---------------------------------------------------------------------------

export const configOverride = sqliteTable(
  "config_override",
  {
    id: text("id").primaryKey(),
    configKey: text("config_key")
      .notNull()
      .references(() => config.key, { onDelete: "cascade" }),
    workspaceId: text("workspace_id").references(() => workspace.id, {
      onDelete: "cascade",
    }),
    value: text("value").notNull(),
    valueType: text("value_type", {
      enum: ["string", "number", "boolean", "object", "array"],
    }).notNull(),
    scope: text("scope", {
      enum: ["workspace", "project", "session"],
    }).notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    configKeyIdx: index("idx_config_override_key").on(t.configKey),
    workspaceIdx: index("idx_config_override_workspace").on(t.workspaceId),
    scopeIdx: index("idx_config_override_scope").on(t.scope),
  }),
)

// ---------------------------------------------------------------------------
// 13. memory — 记忆元信息
// ---------------------------------------------------------------------------

export const memory = sqliteTable(
  "memory",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    key: text("key").notNull(),
    content: text("content").notNull(),
    scope: text("scope", { enum: ["project", "general"] }).notNull().default("project"),
    workspaceRoot: text("workspace_root"),
    tagsJson: text("tags_json").notNull().default("[]"),
    schemaVersion: integer("schema_version").notNull().default(1),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    scopeIdx: index("idx_memory_scope").on(t.scope),
    workspaceIdx: index("idx_memory_workspace").on(t.workspaceRoot),
    keyIdx: index("idx_memory_key").on(t.key),
  }),
)

// ---------------------------------------------------------------------------
// 14. memory_chunk — 记忆分块（向量检索用）
// ---------------------------------------------------------------------------

export const memoryChunk = sqliteTable(
  "memory_chunk",
  {
    id: text("id").primaryKey(),
    memoryId: integer("memory_id")
      .notNull()
      .references(() => memory.id, { onDelete: "cascade" }),
    chunkIndex: integer("chunk_index").notNull(),
    content: text("content").notNull(),
    embedding: text("embedding"),
    embeddingModel: text("embedding_model"),
    embeddingDimensions: integer("embedding_dimensions").notNull().default(0),
    tokenCount: integer("token_count").notNull().default(0),
    metadataJson: text("metadata_json").notNull().default("{}"),
    createdAt: createdAtColumn(),
  },
  (t) => ({
    memoryIdx: index("idx_memory_chunk_memory").on(t.memoryId),
    memoryChunkIdx: index("idx_memory_chunk_index").on(t.memoryId, t.chunkIndex),
  }),
)

// ---------------------------------------------------------------------------
// 15. knowledge_base — 知识库
// ---------------------------------------------------------------------------

export const knowledgeBase = sqliteTable(
  "knowledge_base",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull().unique(),
    description: text("description").notNull().default(""),
    workspaceId: text("workspace_id").references(() => workspace.id, {
      onDelete: "set null",
    }),
    embeddingModel: text("embedding_model").notNull().default(""),
    embeddingDimensions: integer("embedding_dimensions").notNull().default(0),
    chunkSize: integer("chunk_size").notNull().default(512),
    chunkOverlap: integer("chunk_overlap").notNull().default(64),
    docCount: integer("doc_count").notNull().default(0),
    metadataJson: text("metadata_json").notNull().default("{}"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    workspaceIdx: index("idx_knowledge_base_workspace").on(t.workspaceId),
  }),
)

// ---------------------------------------------------------------------------
// 16. knowledge_doc — 知识文档
// ---------------------------------------------------------------------------

export const knowledgeDoc = sqliteTable(
  "knowledge_doc",
  {
    id: text("id").primaryKey(),
    kbId: text("kb_id")
      .notNull()
      .references(() => knowledgeBase.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    title: text("title").notNull().default(""),
    content: text("content").notNull(),
    contentHash: text("content_hash").notNull().default(""),
    mimeType: text("mime_type").notNull().default("text/plain"),
    sizeBytes: integer("size_bytes").notNull().default(0),
    chunkCount: integer("chunk_count").notNull().default(0),
    status: text("status", {
      enum: ["pending", "indexing", "ready", "error"],
    }).notNull(),
    errorMessage: text("error_message"),
    indexedAt: integer("indexed_at"),
    metadataJson: text("metadata_json").notNull().default("{}"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    kbIdx: index("idx_knowledge_doc_kb").on(t.kbId),
    pathIdx: index("idx_knowledge_doc_path").on(t.path),
    statusIdx: index("idx_knowledge_doc_status").on(t.status),
  }),
)

// ---------------------------------------------------------------------------
// 17. audit_log — 审计日志
// ---------------------------------------------------------------------------

export const auditLog = sqliteTable(
  "audit_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    timestamp: integer("timestamp").notNull(),
    eventType: text("event_type").notNull(),
    level: text("level", {
      enum: ["debug", "info", "warn", "error"],
    }).notNull(),
    detailsJson: text("details_json").notNull().default("{}"),
    user: text("user"),
    result: text("result"),
    error: text("error"),
    requestId: text("request_id"),
    sessionId: text("session_id"),
    traceId: text("trace_id"),
    workspaceRoot: text("workspace_root"),
  },
  (t) => ({
    timestampIdx: index("idx_audit_log_timestamp").on(t.timestamp),
    eventTypeIdx: index("idx_audit_log_event_type").on(t.eventType),
    sessionIdx: index("idx_audit_log_session").on(t.sessionId),
    levelIdx: index("idx_audit_log_level").on(t.level),
  }),
)

// ---------------------------------------------------------------------------
// 18. telemetry — 遥测数据
// ---------------------------------------------------------------------------

export const telemetry = sqliteTable(
  "telemetry",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    timestamp: integer("timestamp").notNull(),
    metric: text("metric").notNull(),
    value: real("value").notNull(),
    unit: text("unit").notNull().default(""),
    category: text("category").notNull().default("general"),
    sessionId: text("session_id"),
    workspaceId: text("workspace_id"),
    tagsJson: text("tags_json").notNull().default("{}"),
    metadataJson: text("metadata_json").notNull().default("{}"),
  },
  (t) => ({
    timestampIdx: index("idx_telemetry_timestamp").on(t.timestamp),
    metricIdx: index("idx_telemetry_metric").on(t.metric),
    categoryIdx: index("idx_telemetry_category").on(t.category),
    sessionIdx: index("idx_telemetry_session").on(t.sessionId),
  }),
)

// ---------------------------------------------------------------------------
// 19. workspace — 工作区
// ---------------------------------------------------------------------------

export const workspace = sqliteTable(
  "workspace",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    rootPath: text("root_path").notNull(),
    gitRemote: text("git_remote"),
    gitBranch: text("git_branch"),
    settingsJson: text("settings_json").notNull().default("{}"),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(false),
    lastOpenedAt: integer("last_opened_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => ({
    rootPathIdx: index("idx_workspace_root_path").on(t.rootPath),
    activeIdx: index("idx_workspace_active").on(t.isActive),
  }),
)

// ---------------------------------------------------------------------------
// Schema 导出（供 Drizzle 实例化时引用）
// ---------------------------------------------------------------------------

export const schema = {
  session,
  sessionMessage,
  sessionFile,
  sessionPermission,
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
}

export type Schema = typeof schema

import { drizzle } from "drizzle-orm/libsql"
export type Database = ReturnType<typeof drizzle<typeof schema>>

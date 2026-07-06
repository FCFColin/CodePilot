// Drizzle Schema 骨架
// 参考 OpenCode 19 表结构,阶段 5 完善实现
import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core"

// 占位:阶段 5 完善实际表结构
export const placeholder = sqliteTable("placeholder", {
  id: integer("id").primaryKey(),
  name: text("name").notNull(),
})

// 预期 19 表(阶段 5 实现):
// - session, session_message, session_file, session_permission
// - provider, provider_model
// - tool, tool_call
// - auth_token, auth_permission
// - config, config_override
// - memory, memory_chunk
// - knowledge_base, knowledge_doc
// - audit_log, telemetry
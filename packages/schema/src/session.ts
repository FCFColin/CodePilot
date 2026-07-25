// session 模块 Schema (P1-10)
// 定义会话标识 / 消息 / 配置 / 状态的运行时可解码 Schema
// 供 IPC 传输 / 持久化 / 跨进程边界校验使用
import { Schema } from "effect"

// ============================================================================
// Session 标识与状态
// ============================================================================

/** SessionId branded string（与 V2 SessionStore 互补，供边界校验使用）。 */
export const SessionId = Schema.String.pipe(Schema.brand("SessionId"))
export type SessionId = Schema.Schema.Type<typeof SessionId>

/** 会话状态（生命周期）。 */
export const SessionStatus = Schema.Literal(
  "active",
  "idle",
  "completed",
  "archived",
  "error",
)
export type SessionStatus = Schema.Schema.Type<typeof SessionStatus>

// ============================================================================
// Session 消息
// ============================================================================

/** 消息角色（与 llm.Role 对齐，但独立维护避免跨包循环依赖）。 */
export const SessionMessageRole = Schema.Literal("system", "user", "assistant", "tool")
export type SessionMessageRole = Schema.Schema.Type<typeof SessionMessageRole>

/** 单条会话消息（V2 兼容结构）。 */
export const SessionMessage = Schema.Struct({
  id: Schema.String,
  role: SessionMessageRole,
  content: Schema.Union(Schema.String, Schema.Unknown),
  thinking: Schema.optional(Schema.String),
  seq: Schema.optional(Schema.Int),
  timestamp: Schema.optional(Schema.Number),
})
export type SessionMessage = typeof SessionMessage.Type

// ============================================================================
// Session 配置
// ============================================================================

/** 会话运行时配置（持久化于 V2 SessionStore）。 */
export const SessionConfig = Schema.Struct({
  session_id: Schema.String,
  workspace_root: Schema.String,
  provider: Schema.String,
  model: Schema.String,
  mode: Schema.optional(Schema.String),
  max_turns: Schema.optional(Schema.Int.pipe(Schema.positive())),
  created_at: Schema.Number,
  updated_at: Schema.Number,
})
export type SessionConfig = typeof SessionConfig.Type

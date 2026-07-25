/**
 * API Groups — Protocol API 分层（对标 opencode protocol/groups/）。
 *
 * 将现有 ACP 的扁平请求-响应模型扩展为分组 API：
 *
 * 1. SessionGroup — 会话管理（create/get/list/delete/append/context/stats）
 * 2. MessageGroup — 消息操作（append/get/list/revert）
 * 3. AgentGroup — Agent 管理（list/get/select）
 * 4. ProviderGroup — Provider 管理（list/models/test）
 * 5. PermissionGroup — 权限管理（assert/reply/list saved rules）
 * 6. EventGroup — 事件流（subscribe/replay/query）
 * 7. FileSystemGroup — 文件操作（read/write/edit/glob/grep）
 * 8. CommandGroup — 命令管理（list/dispatch/register/unregister）
 * 9. SkillGroup — 技能管理（list/load/execute）
 * 10. PtyGroup — PTY 管理（create/write/resize/kill/list）
 * 11. QuestionGroup — 问用户（ask/reply）
 * 12. HealthGroup — 健康检查（ping/version/status）
 *
 * 每个 Group 定义自己的请求/响应 Schema 和 handler。
 * Server 层将 Group 组合为完整 API。
 *
 * 全盘 Effect-TS：Schema + Context.Tag 模式。
 */
import { Schema, Effect, Context } from "effect"

// ============================================================================
// 通用请求/响应包装
// ============================================================================

/** API 请求包装。 */
export const ApiRequest = Schema.Struct({
  id: Schema.String,
  group: Schema.String,
  method: Schema.String,
  params: Schema.optional(Schema.Unknown),
  sessionId: Schema.optional(Schema.String),
})

export type ApiRequest = typeof ApiRequest.Type

/** API 响应包装。 */
export const ApiResponse = Schema.Union(
  Schema.Struct({
    type: Schema.Literal("success"),
    id: Schema.String,
    data: Schema.Unknown,
  }),
  Schema.Struct({
    type: Schema.Literal("error"),
    id: Schema.String,
    error: Schema.Struct({
      message: Schema.String,
      code: Schema.optional(Schema.String),
    }),
  }),
)

export type ApiResponse = typeof ApiResponse.Type

// ============================================================================
// API Group 接口定义
// ============================================================================

/**
 * API Group 接口：定义了一组相关 API 方法。
 *
 * 每个 Group 实现 dispatch 方法，根据 method 名称路由到具体 handler。
 */
export interface ApiGroupInterface {
  /** Group 名称（如 "session", "message"）。 */
  readonly name: string

  /** 分发请求到具体方法。 */
  readonly dispatch: (
    method: string,
    params: unknown,
    sessionId?: string,
  ) => Effect.Effect<unknown, ApiGroupError>
}

export class ApiGroupError extends Schema.TaggedError<ApiGroupError>()("ApiGroupError", {
  message: Schema.String,
  group: Schema.optional(Schema.String),
  method: Schema.optional(Schema.String),
  code: Schema.optional(Schema.String),
}) {}

// ============================================================================
// Session API Group
// ============================================================================

export const SessionApiGroup = {
  name: "session" as const,
  methods: {
    create: "create",
    get: "get",
    list: "list",
    delete: "delete",
    append: "append",
    context: "context",
    stats: "stats",
    archive: "archive",
  } as const,
}

// ============================================================================
// Message API Group
// ============================================================================

export const MessageApiGroup = {
  name: "message" as const,
  methods: {
    append: "append",
    get: "get",
    list: "list",
    revert: "revert",
  } as const,
}

// ============================================================================
// Agent API Group
// ============================================================================

export const AgentApiGroup = {
  name: "agent" as const,
  methods: {
    list: "list",
    get: "get",
    select: "select",
  } as const,
}

// ============================================================================
// Provider API Group
// ============================================================================

export const ProviderApiGroup = {
  name: "provider" as const,
  methods: {
    list: "list",
    models: "models",
    test: "test",
  } as const,
}

// ============================================================================
// Permission API Group
// ============================================================================

export const PermissionApiGroup = {
  name: "permission" as const,
  methods: {
    assert: "assert",
    reply: "reply",
    listSaved: "listSaved",
    remove: "remove",
  } as const,
}

// ============================================================================
// Event API Group
// ============================================================================

export const EventApiGroup = {
  name: "event" as const,
  methods: {
    subscribe: "subscribe",
    replay: "replay",
    query: "query",
    latest: "latest",
  } as const,
}

// ============================================================================
// FileSystem API Group
// ============================================================================

export const FileSystemApiGroup = {
  name: "fs" as const,
  methods: {
    read: "read",
    write: "write",
    edit: "edit",
    glob: "glob",
    grep: "grep",
  } as const,
}

// ============================================================================
// Command API Group
// ============================================================================

export const CommandApiGroup = {
  name: "command" as const,
  methods: {
    list: "list",
    dispatch: "dispatch",
    register: "register",
    unregister: "unregister",
  } as const,
}

// ============================================================================
// Skill API Group
// ============================================================================

export const SkillApiGroup = {
  name: "skill" as const,
  methods: {
    list: "list",
    load: "load",
    execute: "execute",
  } as const,
}

// ============================================================================
// Pty API Group
// ============================================================================

export const PtyApiGroup = {
  name: "pty" as const,
  methods: {
    create: "create",
    write: "write",
    resize: "resize",
    kill: "kill",
    list: "list",
  } as const,
}

// ============================================================================
// Question API Group
// ============================================================================

export const QuestionApiGroup = {
  name: "question" as const,
  methods: {
    ask: "ask",
    reply: "reply",
  } as const,
}

// ============================================================================
// Health API Group
// ============================================================================

export const HealthApiGroup = {
  name: "health" as const,
  methods: {
    ping: "ping",
    version: "version",
    status: "status",
  } as const,
}

// ============================================================================
// 所有 API Group 注册
// ============================================================================

export const ALL_API_GROUPS = [
  SessionApiGroup,
  MessageApiGroup,
  AgentApiGroup,
  ProviderApiGroup,
  PermissionApiGroup,
  EventApiGroup,
  FileSystemApiGroup,
  CommandApiGroup,
  SkillApiGroup,
  PtyApiGroup,
  QuestionApiGroup,
  HealthApiGroup,
] as const

export type ApiGroupName = (typeof ALL_API_GROUPS)[number]["name"]

// Session 子模块类型定义
// 对应 Python: codepilot/session/_record.py + checkpoint.py 数据类 + export.py 类型
// 全盘 Effect-TS (ADR-024): Schema.TaggedErrorClass + readonly interface
//
// 设计说明:
// - agent/session.ts 已实现 Session V2 (SessionStore, SessionId, SessionMessage 等)
// - 本模块补充: Checkpoint 系统 + V1 SessionRecord 兼容格式 (用于 Markdown/JSON 导出)
// - 不重复 agent/session.ts 的 V2 类型 (SessionId / SessionMessage / SessionInfo 等)
import { Schema } from "effect"

// ============================================================================
// 错误类型 (对应 Python codepilot.session._record.SessionError)
// ============================================================================

/** Session 相关错误 (覆盖 checkpoint / export / 加载失败等场景)。 */
export class SessionError extends Schema.TaggedError<SessionError>()("SessionError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

// ============================================================================
// Checkpoint 类型 (对应 Python codepilot.session.checkpoint.CheckpointKind + CheckpointEntry)
// ============================================================================

/**
 * 检查点类型 (对应 Python CheckpointKind 枚举):
 * - STASH: Git stash 检查点 (工作区有变更, 通过 `git stash create` 创建)
 * - COMMIT: Git commit 检查点 (stash 失败时的 fallback, 使用 HEAD commit hash)
 * - INITIAL: 初始状态 (工作区无变更, ref="HEAD")
 */
export type CheckpointKind = "STASH" | "COMMIT" | "INITIAL"

/**
 * 检查点条目 (对应 Python CheckpointEntry dataclass)。
 *
 * 与 Python 字段命名一致 (snake_case → camelCase):
 * - ref → ref (Git 引用: stash hash / commit hash / "HEAD")
 * - created_at → createdAt (创建时间, Unix 毫秒)
 * - run_count → runCount (创建时的 Agent 运行轮次)
 * - kind → kind (CheckpointKind)
 * - message → message (描述信息)
 */
export interface CheckpointEntry {
  /** Git 引用 (stash hash / commit hash / "HEAD")。 */
  readonly ref: string
  /** 创建时间 (Unix 毫秒, 对应 Python time.monotonic() 的语义)。 */
  readonly createdAt: number
  /** 创建时的 Agent 运行轮次 (单调递增)。 */
  readonly runCount: number
  /** 检查点类型。 */
  readonly kind: CheckpointKind
  /** 描述信息。 */
  readonly message: string
}

/**
 * 检查点 (扩展 CheckpointEntry, 新增唯一 id 字段, 用于 restore 索引)。
 *
 * id 格式: `cp-{n}-{timestamp}`, 例如 `cp-1-1783341431000`。
 */
export interface Checkpoint extends CheckpointEntry {
  /** 检查点唯一标识。 */
  readonly id: string
}

// ============================================================================
// V1 SessionRecord 兼容类型 (对应 Python _record.SessionRecord TypedDict)
// ============================================================================

/**
 * V1 消息记录 (用于 Markdown / JSON 导出兼容)。
 * 对应 Python: `messages: list[dict[str, Any]]` 的元素结构。
 */
export interface MessageRecord {
  readonly role: string
  readonly content: unknown
  readonly thinking?: string
  readonly toolCalls?: ReadonlyArray<unknown>
  readonly toolResults?: ReadonlyArray<unknown>
  /** 单调递增的序列号 (V2 兼容字段)。 */
  readonly seq?: number
}

/** V1 工具调用记录 (对应 Python record_tool_call 写入的字典)。 */
export interface ToolCallRecord {
  readonly toolName: string
  readonly arguments: Record<string, unknown>
  readonly result: string
  readonly durationMs: number
  readonly timestamp: string
}

/** V1 token 用量统计。 */
export interface TokenUsage {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly total: number
}

/**
 * V1 会话记录 (对应 Python _record.SessionRecord TypedDict)。
 *
 * 用于 Markdown / JSON 导出与历史兼容; 不与 V2 SessionStore 的 SessionInfo 混用。
 * V2 → V1 转换由 manager.ts 的 `v2ToV1Record` 辅助函数完成。
 */
export interface SessionRecord {
  readonly sessionId: string
  readonly startTime: string
  readonly endTime: string | null
  readonly workspaceRoot: string
  readonly messages: ReadonlyArray<MessageRecord>
  readonly toolCalls: ReadonlyArray<ToolCallRecord>
  readonly tokenUsage: TokenUsage
  readonly provider: string
  readonly model: string
  readonly schemaVersion: number
}

// ============================================================================
// 导出格式与配置常量
// ============================================================================

/** 导出格式 (对应 Python SessionExporter 的两种格式)。 */
export type ExportFormat = "markdown" | "json"

/** V1 SessionRecord 的 schema 版本 (对应 Python schema_version=1)。 */
export const SESSION_SCHEMA_VERSION = 1

/** 单个会话文件大小告警阈值 (字节, 对应 Python storage.py 的 50MB 检查)。 */
export const MAX_SESSION_SIZE_BYTES = 50 * 1024 * 1024

/** session_id 合法字符正则 (对应 Python _SESSION_ID_PATTERN): 仅字母、数字、连字符、下划线。 */
export const SESSION_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9\-_]*$/

/**
 * 校验 session_id 是否合法 (对应 Python _validate_session_id)。
 *
 * 用于防止路径遍历攻击: 拒绝含路径分隔符或非法字符的 session_id。
 *
 * @param sessionId 待校验的 session_id
 * @throws {SessionError} session_id 为空或含非法字符时抛出
 */
export function validateSessionId(sessionId: string): void {
  if (!sessionId || !SESSION_ID_PATTERN.test(sessionId)) {
    throw new SessionError({
      message: `invalid session_id: ${JSON.stringify(sessionId)} (only alphanumeric characters and hyphens are allowed)`,
    })
  }
}

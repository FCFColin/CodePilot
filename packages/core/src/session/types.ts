// Session 子模块类型定义
// : Schema.TaggedErrorClass + readonly interface
//
// 设计说明:
// - agent/session.ts 已实现 Session V2 (SessionStore, SessionId, SessionMessage 等)
// - 本模块补充: Checkpoint 系统 + V1 SessionRecord 兼容格式 (用于 Markdown/JSON 导出)
// - 不重复 agent/session.ts 的 V2 类型 (SessionId / SessionMessage / SessionInfo 等)
import { Schema } from 'effect';

// ============================================================================
// 错误类型
// ============================================================================

/** Session 相关错误 (覆盖 checkpoint / export / 加载失败等场景)。 */
export class SessionError extends Schema.TaggedError<SessionError>()('SessionError', {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

// ============================================================================
// Checkpoint 类型
// ============================================================================

/**
 * 检查点类型:
 * - STASH: Git stash 检查点 (工作区有变更, 通过 `git stash create` 创建)
 * - COMMIT: Git commit 检查点 (stash 失败时的 fallback, 使用 HEAD commit hash)
 * - INITIAL: 初始状态 (工作区无变更, ref="HEAD")
 */
export type CheckpointKind = 'STASH' | 'COMMIT' | 'INITIAL';

/**
 * 检查点条目。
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
  readonly ref: string;
  /** 创建时间 (Unix 毫秒, 对应 Python time.monotonic() 的语义)。 */
  readonly createdAt: number;
  /** 创建时的 Agent 运行轮次 (单调递增)。 */
  readonly runCount: number;
  /** 检查点类型。 */
  readonly kind: CheckpointKind;
  /** 描述信息。 */
  readonly message: string;
}

/**
 * 检查点 (扩展 CheckpointEntry, 新增唯一 id 字段, 用于 restore 索引)。
 *
 * id 格式: `cp-{n}-{timestamp}`, 例如 `cp-1-1783341431000`。
 */
export interface Checkpoint extends CheckpointEntry {
  /** 检查点唯一标识。 */
  readonly id: string;
}

// ============================================================================
// V1 SessionRecord 兼容类型
// ============================================================================

/**
 * V1 消息记录 (用于 Markdown / JSON 导出兼容)。
 * 对应 Python: `messages: list[dict[str, Any]]` 的元素结构。
 */
export interface MessageRecord {
  readonly role: string;
  readonly content: unknown;
  readonly thinking?: string;
  readonly toolCalls?: ReadonlyArray<unknown>;
  readonly toolResults?: ReadonlyArray<unknown>;
  /** 单调递增的序列号 (V2 兼容字段)。 */
  readonly seq?: number;
}

/** V1 工具调用记录。 */
export interface ToolCallRecord {
  readonly toolName: string;
  readonly arguments: Record<string, unknown>;
  readonly result: string;
  readonly durationMs: number;
  readonly timestamp: string;
}

/** V1 token 用量统计 (重命名避免与 telemetry.TokenUsage 冲突)。 */
export interface SessionTokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly total: number;
}

/**
 * V1 会话记录。
 *
 * 用于 Markdown / JSON 导出与历史兼容; 不与 V2 SessionStore 的 SessionInfo 混用。
 * V2 → V1 转换由 manager.ts 的 `v2ToV1Record` 辅助函数完成。
 */
export interface SessionRecord {
  readonly sessionId: string;
  readonly startTime: string;
  readonly endTime: string | null;
  readonly workspaceRoot: string;
  readonly messages: ReadonlyArray<MessageRecord>;
  readonly toolCalls: ReadonlyArray<ToolCallRecord>;
  readonly tokenUsage: SessionTokenUsage;
  readonly provider: string;
  readonly model: string;
  readonly schemaVersion: number;
}

// ============================================================================
// Message-Part 模型 (P1-1: 结构化消息内容)
// ============================================================================

/**
 * 消息内容块类型判别器。
 * 对齐 Anthropic/OpenAI 的 content block 概念，将 flat content 拆分为结构化 parts。
 */
export type MessagePartType = 'text' | 'thinking' | 'tool_use' | 'tool_result' | 'image' | 'usage';

/**
 * 文本内容块。
 */
export interface TextPart {
  readonly type: 'text';
  readonly text: string;
}

/**
 * 思考过程内容块（DeepSeek/Anthropic reasoning）。
 */
export interface ThinkingPart {
  readonly type: 'thinking';
  readonly text: string;
}

/**
 * 工具调用内容块。
 */
export interface ToolUsePart {
  readonly type: 'tool_use';
  readonly id: string;
  readonly name: string;
  readonly arguments: Record<string, unknown>;
}

/**
 * 工具结果内容块。
 */
export interface ToolResultPart {
  readonly type: 'tool_result';
  readonly toolUseId: string;
  readonly content: string;
  readonly isError?: boolean;
}

/**
 * 图片内容块（未来扩展，多模态支持）。
 */
export interface ImagePart {
  readonly type: 'image';
  readonly data: string;
  readonly mimeType: string;
}

/**
 * Token 用量内容块。
 */
export interface UsagePart {
  readonly type: 'usage';
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/**
 * 消息内容块联合类型。
 * 一条消息由零到多个 Part 组成，替代旧的 flat `content: string`。
 */
export type MessagePart =
  TextPart | ThinkingPart | ToolUsePart | ToolResultPart | ImagePart | UsagePart;

/**
 * 从 MessagePart 数组提取纯文本（向后兼容 flat content 的场景）。
 */
export function partsToText(parts: ReadonlyArray<MessagePart>): string {
  return parts
    .filter((p): p is TextPart => p.type === 'text')
    .map((p) => p.text)
    .join('');
}

/**
 * 从纯文本构造 TextPart 数组（向后兼容工具函数）。
 */
export function textToParts(text: string): ReadonlyArray<MessagePart> {
  return [{ type: 'text', text }];
}

// ============================================================================
// 导出格式与配置常量
// ============================================================================

/** 导出格式。 */
export type ExportFormat = 'markdown' | 'json';

/** V1 SessionRecord 的 schema 版本。 */
export const SESSION_SCHEMA_VERSION = 1;

/** 单个会话文件大小告警阈值 (字节, 对应 Python storage.py 的 50MB 检查)。 */
export const MAX_SESSION_SIZE_BYTES = 50 * 1024 * 1024;

/** session_id 合法字符正则: 仅字母、数字、连字符、下划线。 */
export const SESSION_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9\-_]*$/;

/**
 * 校验 session_id 是否合法。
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
    });
  }
}

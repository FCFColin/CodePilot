// Session Store 类型定义 + 转换辅助函数。
//
// 从 store.ts 拆分（codebase-slim-v3 Phase 6 Task 6.1）。
// 被 store-live.ts / store-test-live.ts 共用，由 store.ts re-export 保持向后兼容。
//
// 职责：
// - SessionId branded 类型 + makeSessionId 构造器
// - SessionMessage / SessionInfo / SessionMessageRole 类型契约
// - SessionStoreInterface + SessionStore Context.Tag
// - 纯函数辅助：calculateStats / rowToMessage / rowToInfo
import { Context, Effect } from 'effect';
import { DrizzleDbError } from '../database';
import { session as sessionTable, sessionMessage as sessionMessageTable } from '../database';
import type { ToolCall, ToolResult } from '../agent/types';
import type { MessagePart } from './types';

// ============================================================================
// Session ID（branded string）
// ============================================================================

declare const __SessionIdBrand: unique symbol;
/** 会话标识符（branded string）。 */
export type SessionId = string & { readonly [__SessionIdBrand]: true };

/** 构造 SessionId（无运行时开销）。 */
export function makeSessionId(s: string): SessionId {
  return s as SessionId;
}

// ============================================================================
// Session Message
// ============================================================================

/** 消息角色。 */
export type SessionMessageRole = 'user' | 'assistant' | 'system' | 'tool';

/** Session 中存储的消息（结构化）。 */
export interface SessionMessage {
  readonly id: string;
  readonly sessionId: SessionId;
  readonly role: SessionMessageRole;
  /** Flat text content（向后兼容；新代码应优先使用 parts）。 */
  readonly content: string;
  /** 结构化内容块（Message-Part 模型，P1-1）。 */
  readonly parts?: ReadonlyArray<MessagePart>;
  readonly thinking?: string;
  readonly toolCalls?: ReadonlyArray<ToolCall>;
  readonly toolResults?: ReadonlyArray<ToolResult>;
  /** 单调递增的序列号（用于 history 加载与 revert）。 */
  readonly seq: number;
  readonly createdAt: number;
}

/** Session 元信息。 */
export interface SessionInfo {
  readonly id: SessionId;
  readonly title: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly archivedAt?: number;
  /** P1-A-2: per-session trace_id (crypto.randomUUID()), 贯穿全部 audit_log。 */
  readonly traceId?: string;
  /** 累积 token 使用。 */
  readonly tokens: {
    readonly input: number;
    readonly output: number;
    readonly reasoning: number;
    readonly cacheRead: number;
    readonly cacheWrite: number;
  };
}

// ============================================================================
// SessionStore Service（CodePilot V2 Context.Tag 模式）
// ============================================================================

/** SessionStore 服务接口。 */
export interface SessionStoreInterface {
  /** 创建新 session，返回其 id。 */
  readonly create: () => Effect.Effect<SessionId, DrizzleDbError>;
  /** 获取 session 元信息。 */
  readonly get: (sessionId: SessionId) => Effect.Effect<SessionInfo | undefined, DrizzleDbError>;
  /** 追加一条消息。 */
  readonly append: (
    msg: Omit<SessionMessage, 'id' | 'seq' | 'createdAt'>,
  ) => Effect.Effect<SessionMessage, DrizzleDbError>;
  /** 获取 session 的全部消息（按 seq 升序，用于构建 LLM 上下文）。 */
  readonly context: (
    sessionId: SessionId,
  ) => Effect.Effect<ReadonlyArray<SessionMessage>, DrizzleDbError>;
  /** 获取 session 累积 token 统计。 */
  readonly stats: (
    sessionId: SessionId,
  ) => Effect.Effect<
    { readonly totalTokens: number; readonly messageCount: number },
    DrizzleDbError
  >;
  /** 持久化（Drizzle 版本 UPSERT session 表;in-memory 版本为 no-op）。 */
  readonly save: (sessionId: SessionId) => Effect.Effect<void, DrizzleDbError>;
  /** 归档 session。 */
  readonly archive: (sessionId: SessionId) => Effect.Effect<void, DrizzleDbError>;
  /** 列出所有未归档的 session（按 updatedAt 降序）。 */
  readonly listSessions: () => Effect.Effect<ReadonlyArray<SessionInfo>, DrizzleDbError>;
  /** 更新 session 标题。 */
  readonly updateTitle: (
    sessionId: SessionId,
    title: string,
  ) => Effect.Effect<void, DrizzleDbError>;
  /** 删除 session 中 seq 大于指定值的所有消息（用于 rewind）。 */
  readonly deleteMessagesAfter: (
    sessionId: SessionId,
    seq: number,
  ) => Effect.Effect<number, DrizzleDbError>;
  /**
   * 删除 session 中 seq 小于指定值的所有消息（用于 snip compaction 释放早期消息）。
   * Task P1-16 SubTask 16.3: mutableMessages.splice(0, boundaryIdx) 的物理释放对应物。
   * 返回删除的行数。
   */
  readonly deleteMessagesBefore: (
    sessionId: SessionId,
    seq: number,
  ) => Effect.Effect<number, DrizzleDbError>;
}

/** SessionStore Service（CodePilot V2 Context.Tag 模式，全盘 Effect-TS）。 */
export class SessionStore extends Context.Tag('SessionStore')<
  SessionStore,
  SessionStoreInterface
>() {}

// ============================================================================
// 工具函数:SessionMessage ↔ DB row 转换
// ============================================================================

export function calculateStats(messages: ReadonlyArray<{ role: string; content: string }>) {
  const tokens = messages.reduce(
    (acc, m) => {
      const t = Math.ceil(m.content.length / 4);
      return m.role === 'assistant'
        ? { ...acc, output: acc.output + t }
        : { ...acc, input: acc.input + t };
    },
    { input: 0, output: 0 },
  );
  return { totalTokens: tokens.input + tokens.output, messageCount: messages.length } as const;
}

export function rowToMessage(row: typeof sessionMessageTable.$inferSelect): SessionMessage {
  const parts: MessagePart[] | undefined =
    row.partsJson && row.partsJson !== '[]'
      ? (JSON.parse(row.partsJson) as MessagePart[])
      : undefined;
  return {
    id: row.id,
    sessionId: makeSessionId(row.sessionId),
    role: row.role as SessionMessageRole,
    content: row.content,
    parts: parts && parts.length > 0 ? parts : undefined,
    thinking: row.thinking ?? undefined,
    toolCalls:
      row.toolCallsJson && row.toolCallsJson !== '[]'
        ? (JSON.parse(row.toolCallsJson) as ReadonlyArray<ToolCall>)
        : undefined,
    toolResults:
      row.toolResultsJson && row.toolResultsJson !== '[]'
        ? (JSON.parse(row.toolResultsJson) as ReadonlyArray<ToolResult>)
        : undefined,
    seq: row.seq,
    createdAt: row.createdAt,
  };
}

export function rowToInfo(row: typeof sessionTable.$inferSelect): SessionInfo {
  return {
    id: makeSessionId(row.id),
    title: row.title,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    archivedAt: row.archivedAt ?? undefined,
    traceId: row.traceId ?? undefined,
    tokens: {
      input: row.tokensInput,
      output: row.tokensOutput,
      reasoning: row.tokensReasoning,
      cacheRead: row.tokensCacheRead,
      cacheWrite: row.tokensCacheWrite,
    },
  };
}

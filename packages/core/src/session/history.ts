/**
 * SessionHistory — Session 历史读取与构建模块（P0-4 SubTask 4.3）。
 *
 * 职责：
 * - `entriesForRunner`: 从 SessionStore 读取 history 并投影为 Runner 可消费的消息序列。
 * - `tokenEstimate`: 粗略估算 history 的 token 总量（供 compactIfNeeded 阈值判断）。
 * - `partitionForCompaction`: 将 history 切分为 [待压缩区, 保留区]（供压缩策略使用）。
 *
 * 设计参考：opencode/packages/core/src/session/history.ts
 * CodePilot 化简：
 * - 不引入独立持久化（复用 SessionStore.context()，seq 单调递增已由 store 保证）。
 * - 不引入 Generation/Epoch 耦合（Epoch 由 SessionContextEpoch 独立维护）。
 * - 纯函数 + Effect 包装，无独立 Service（避免过度抽象）。
 *
 * 与原 llm.ts 内联逻辑的区别：
 * - llm.ts 原 `store.context()` + `toLLMMessages()` 内联在 runTurnAttempt 中；
 *   本模块将其抽离为可单测的纯函数，便于后续替换为更复杂的 history 策略
 *   （如分页加载、压缩标记跳过、Generation 一致性校验）。
 *
 * Tool Use 消息格式（OpenAI 兼容）：
 * - assistant 消息：{ role: "assistant", content: string, toolCalls?: [...] }
 * - tool 消息：{ role: "tool", content: string, toolCallId: string }
 *
 * - 所有 IO 返回 Effect，错误用 SessionStore 的 DrizzleDbError（不引入新错误类型）
 */
import { Effect } from 'effect';
import { makeSessionId, SessionStore, type SessionId, type SessionMessage } from './store';
import type { SessionRunnerLLMMessage } from './runner/llm/types';

// ============================================================================
// 类型定义
// ============================================================================

/** LLM 可消费的消息格式（完整支持 tool use 协议）。 */
export type HistoryEntry = SessionRunnerLLMMessage & {
  /** 原始 seq（用于压缩时定位分界点， Runner 消费时可选）。 */
  readonly seq: number;
};

/** 压缩分区结果。 */
export interface CompactionPartition {
  /** 待压缩区（旧消息，将被摘要替代）。 */
  readonly toCompress: ReadonlyArray<SessionMessage>;
  /** 保留区（最近 N 轮原文，不压缩）。 */
  readonly toKeep: ReadonlyArray<SessionMessage>;
}

// ============================================================================
// 纯函数：SessionMessage → HistoryEntry 投影
// ============================================================================

/**
 * 将 SessionMessage 序列投影为 LLM 可消费的 HistoryEntry 序列。
 *
 * 正确支持 OpenAI tool use 协议：
 * - user/system → 直接映射，content 为空则跳过
 * - assistant：映射 role + content；若有 toolCalls 则携带（保留 id/name/arguments）
 * - tool：映射 role: 'tool'，content 为工具输出；从 toolResults[0].toolCallId 取关联 ID
 *
 * 参考 opencode/to-llm-message.ts 的正确格式：
 * - assistant 消息携带 tool_calls 数组
 * - tool 消息独立发送，携带 tool_call_id 关联
 */
export function toHistoryEntries(
  messages: ReadonlyArray<SessionMessage>,
): ReadonlyArray<HistoryEntry> {
  const entries: HistoryEntry[] = [];
  for (const m of messages) {
    if (m.role === 'user' || m.role === 'system') {
      if (!m.content || m.content.length === 0) continue;
      entries.push({ role: m.role, content: m.content, seq: m.seq });
    } else if (m.role === 'assistant') {
      const base: HistoryEntry = {
        role: 'assistant',
        content: m.content || '',
        seq: m.seq,
      };
      if (m.toolCalls && m.toolCalls.length > 0) {
        entries.push({
          ...base,
          toolCalls: m.toolCalls.map((tc) => ({
            id: tc.id,
            name: tc.name,
            arguments: tc.arguments,
          })),
        });
      } else {
        entries.push(base);
      }
    } else if (m.role === 'tool') {
      const toolCallId = m.toolResults?.[0]?.toolCallId;
      entries.push({
        role: 'tool',
        content: m.content || '',
        toolCallId,
        seq: m.seq,
      });
    }
  }
  return entries;
}

/**
 * 粗略估算消息序列的 token 总量（每 4 字符 ~1 token）。
 *
 * 与 SessionStore.stats 的估算保持一致（content.length / 4）。
 */
export function tokenEstimate(messages: ReadonlyArray<SessionMessage>): number {
  return messages.reduce((sum, m) => sum + Math.ceil(m.content.length / 4), 0);
}

/**
 * 将 history 切分为 [待压缩区, 保留区]。
 *
 * 保留区 = 最后 preserveRecentTurns * 2 条消息（user+assistant 为一轮）。
 * 若 history 总数 ≤ preserveCount，则待压缩区为空。
 */
export function partitionForCompaction(
  messages: ReadonlyArray<SessionMessage>,
  preserveRecentTurns: number,
): CompactionPartition {
  const preserveCount = preserveRecentTurns * 2;
  if (messages.length <= preserveCount) {
    return { toCompress: [], toKeep: [...messages] };
  }
  const splitIdx = messages.length - preserveCount;
  return {
    toCompress: messages.slice(0, splitIdx),
    toKeep: messages.slice(splitIdx),
  };
}

// ============================================================================
// SessionHistory Service — Runner 消费的 history 读取入口
// ============================================================================

/**
 * SessionHistory — Session 历史读取与投影服务。
 *
 * `entriesForRunner(sessionId)`:
 * - 从 SessionStore.context() 读取全部消息（按 seq 升序）。
 * - 投影为 HistoryEntry[]（role + content + seq）。
 * - 失败时返回空数组（不阻断主循环，与原 llm.ts 内联逻辑一致）。
 *
 * 与直接调用 store.context() 的区别：
 * - 集中化 history 读取入口，便于后续注入缓存、分页、压缩标记过滤。
 * - 返回 HistoryEntry（Runner 友好）而非 SessionMessage（含 toolCalls/toolResults 等冗余字段）。
 *
 * 用 Context.Tag 模式（AGENTS.md）；Live 用 Layer.effect 解析 SessionStore。
 */
import { Context, Layer } from 'effect';

export class SessionHistory extends Context.Tag('SessionHistory')<
  SessionHistory,
  {
    /** 读取 session 的全部 history（按 seq 升序），投影为 Runner 可消费的 entries。 */
    readonly entriesForRunner: (
      sessionId: string,
    ) => Effect.Effect<ReadonlyArray<HistoryEntry>, never, SessionStore>;
    /** 读取 session 的全部原始消息（按 seq 升序）。 */
    readonly rawMessages: (
      sessionId: string,
    ) => Effect.Effect<ReadonlyArray<SessionMessage>, never, SessionStore>;
  }
>() {}

// ============================================================================
// SessionHistoryLive — 默认 Layer（依赖 SessionStore）
// ============================================================================

/**
 * SessionHistoryLive — 默认实现，委托 SessionStore.context()。
 *
 * Layer R 通道: SessionStore（由调用方提供）。
 *
 * 用法：
 * ```ts
 * const runnerLayer = Layer.provide(
 *   makeSessionRunnerLive(config),
 *   Layer.mergeAll(SessionHistoryLive, SessionRunnerModelLive, ...),
 * )
 * ```
 */
export const SessionHistoryLive: Layer.Layer<SessionHistory, never, SessionStore> = Layer.effect(
  SessionHistory,
  Effect.gen(function* () {
    const entriesForRunner = (
      sessionId: string,
    ): Effect.Effect<ReadonlyArray<HistoryEntry>, never, SessionStore> =>
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const messages = yield* store
          .context(makeSessionId(sessionId))
          .pipe(Effect.catchAllCause(() => Effect.succeed([] as ReadonlyArray<SessionMessage>)));
        return toHistoryEntries(messages);
      });

    const rawMessages = (
      sessionId: string,
    ): Effect.Effect<ReadonlyArray<SessionMessage>, never, SessionStore> =>
      Effect.gen(function* () {
        const store = yield* SessionStore;
        return yield* store
          .context(makeSessionId(sessionId))
          .pipe(Effect.catchAllCause(() => Effect.succeed([] as ReadonlyArray<SessionMessage>)));
      });

    return SessionHistory.of({ entriesForRunner, rawMessages });
  }),
);

// ============================================================================
// 便捷函数：无需 Layer 即可读取 history（供测试 / 一次性消费）
// ============================================================================

/**
 * 便捷函数：从 SessionStore 读取 history 并投影为 HistoryEntry[]。
 *
 * 与 SessionHistoryLive.entriesForRunner 等价，但无需装配 Service。
 * 适用于测试或一次性消费场景。
 */
export const readHistoryEntries = (
  sessionId: SessionId,
): Effect.Effect<ReadonlyArray<HistoryEntry>, never, SessionStore> =>
  Effect.gen(function* () {
    const store = yield* SessionStore;
    const messages = yield* store
      .context(sessionId)
      .pipe(Effect.catchAllCause(() => Effect.succeed([] as ReadonlyArray<SessionMessage>)));
    return toHistoryEntries(messages);
  });

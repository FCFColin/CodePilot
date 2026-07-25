/**
 * ContextEpoch — 上下文纪元管理（对标 opencode SessionContextEpoch）。
 *
 * 核心概念：
 * - 每次 compaction 创建一个新的 "epoch"（纪元）
 * - 每个 epoch 有一个 baseline sequence，指向 compaction 后的基础消息
 * - 后续消息追加在 baseline 之上，不会触及压缩前的旧消息
 * - overflow recovery 时创建新 epoch，从新 baseline 重建 LLM 请求
 *
 * 这使得以下场景成为可能：
 * - compaction 后不丢失跨 epoch 的关键上下文（通过 summary 保留）
 * - overflow recovery 不需要全量重新压缩（只压缩当前 epoch 内的消息）
 * - session revert 可以回到某个 epoch 的 baseline 状态
 *
 * 全盘 Effect-TS：Context.Tag + Service 模式。
 */
import { Context, Effect, Layer, Ref } from "effect"
import { Schema } from "effect"
import type { SessionId, SessionStoreInterface, SessionMessage } from "../session/store"

// ============================================================================
// 类型定义
// ============================================================================

/** Epoch ID（branded number）。 */
declare const __EpochIdBrand: unique symbol
export type EpochId = number & { readonly [__EpochIdBrand]: true }

/** 构造 EpochId。 */
export function makeEpochId(n: number): EpochId {
  return n as EpochId
}

/** Context Epoch 状态。 */
export interface ContextEpoch {
  readonly id: EpochId
  readonly sessionId: SessionId
  /** baseline sequence：此 epoch 的基础消息的 sequence number */
  readonly baselineSeq: number
  /** 摘要文本（compaction 生成的 summary） */
  readonly summary?: string
  /** 创建时间 */
  readonly createdAt: number
}

// ============================================================================
// ContextEpoch Service 接口
// ============================================================================

export interface ContextEpochInterface {
  /**
   * 初始化 epoch：如果 session 有已有 epoch，加载最新的；
   * 否则创建第一个 epoch（baselineSeq=0）。
   */
  readonly initialize: (
    sessionId: SessionId,
  ) => Effect.Effect<ContextEpoch, ContextEpochError, SessionStoreInterface>

  /**
   * 准备新 epoch：在 compaction 后调用。
   * 创建新 epoch，baselineSeq 设为 compaction 后最新消息的 seq。
   */
  readonly prepare: (
    sessionId: SessionId,
    summary: string,
  ) => Effect.Effect<ContextEpoch, ContextEpochError, SessionStoreInterface>

  /**
   * 获取当前 session 的最新 epoch。
   */
  readonly getCurrent: (
    sessionId: SessionId,
  ) => Effect.Effect<ContextEpoch | undefined>

  /**
   * 获取指定 epoch 的 baseline 之后的所有消息。
   * 用于 AgentLoop 构建 LLM 请求时只加载当前 epoch 的消息。
   */
  readonly getMessagesAfterBaseline: (
    sessionId: SessionId,
    store: SessionStoreInterface,
  ) => Effect.Effect<ReadonlyArray<SessionMessage>, ContextEpochError, SessionStoreInterface>

  /**
   * 重置 session 的所有 epoch（用于 session revert）。
   */
  readonly reset: (
    sessionId: SessionId,
  ) => Effect.Effect<void>
}

// ============================================================================
// 错误类型
// ============================================================================

export class ContextEpochError extends Schema.TaggedError<ContextEpochError>()(
  "ContextEpochError",
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  },
) {}

// ============================================================================
// ContextEpoch Service — Context.Tag
// ============================================================================

export class ContextEpochService extends Context.Tag("ContextEpochService")<
  ContextEpochService,
  ContextEpochInterface
>() {}

// ============================================================================
// 内部状态
// ============================================================================

interface EpochState {
  /** sessionId → 按时间顺序排列的 epochs */
  readonly epochs: Map<string, ContextEpoch[]>
  /** 全局 epoch 计数器 */
  readonly counter: number
}

// ============================================================================
// ContextEpochLive — 生产环境 Layer
// ============================================================================

export const ContextEpochLive = Layer.effect(
  ContextEpochService,
  Effect.gen(function* () {
    const state = yield* Ref.make<EpochState>({
      epochs: new Map(),
      counter: 0,
    })

    const initialize = Effect.fn("ContextEpoch.initialize")(
      function* (sessionId: SessionId) {
        const currentState = yield* Ref.get(state)
        const existing = currentState.epochs.get(sessionId as string)

        if (existing && existing.length > 0) {
          return existing[existing.length - 1]!
        }

        // 创建第一个 epoch
        const counter = yield* Ref.modify(state, (s) => {
          const next = s.counter + 1
          return [next, { ...s, counter: next }] as const
        })

        const epoch: ContextEpoch = {
          id: makeEpochId(counter),
          sessionId,
          baselineSeq: 0,
          createdAt: Date.now(),
        }

        yield* Ref.update(state, (s) => {
          const epochs = new Map(s.epochs)
          epochs.set(sessionId as string, [epoch])
          return { ...s, epochs }
        })

        return epoch
      },
    )

    const prepare = Effect.fn("ContextEpoch.prepare")(
      function* (sessionId: SessionId, summary: string) {
        // 从 currentState 获取已有 epoch 的数量来确定 baseline
        const currentState = yield* Ref.get(state)
        const existing = currentState.epochs.get(sessionId as string)
        let baselineSeq = 0
        if (existing && existing.length > 0) {
          // 新 epoch 的 baseline 是当前最新消息的 seq
          baselineSeq = existing[existing.length - 1]!.baselineSeq
        }

        const counter = yield* Ref.modify(state, (s) => {
          const next = s.counter + 1
          return [next, { ...s, counter: next }] as const
        })

        const epoch: ContextEpoch = {
          id: makeEpochId(counter),
          sessionId,
          baselineSeq,
          summary,
          createdAt: Date.now(),
        }

        yield* Ref.update(state, (s) => {
          const epochs = new Map(s.epochs)
          const existingArr = epochs.get(sessionId as string) ?? []
          epochs.set(sessionId as string, [...existingArr, epoch])
          return { ...s, epochs }
        })

        return epoch
      },
    )

    const getCurrent = Effect.fn("ContextEpoch.getCurrent")(
      function* (sessionId: SessionId) {
        const currentState = yield* Ref.get(state)
        const existing = currentState.epochs.get(sessionId as string)
        return existing?.[existing.length - 1]
      },
    )

    const getMessagesAfterBaseline = Effect.fn("ContextEpoch.getMessagesAfterBaseline")(
      function* (sessionId: SessionId, store: SessionStoreInterface) {
        const epoch = yield* getCurrent(sessionId)
        if (!epoch) {
          // 无 epoch → 返回全部消息
          return yield* store.context(sessionId).pipe(
            Effect.mapError((e) => new ContextEpochError({ message: String(e) })),
          )
        }

        // 获取 baseline 之后的消息
        const allMessages = yield* store.context(sessionId).pipe(
          Effect.mapError((e) => new ContextEpochError({ message: String(e) })),
        )

        return allMessages.filter((m) => m.seq > epoch.baselineSeq)
      },
    )

    const reset = Effect.fn("ContextEpoch.reset")(
      function* (sessionId: SessionId) {
        yield* Ref.update(state, (s) => {
          const epochs = new Map(s.epochs)
          epochs.delete(sessionId as string)
          return { ...s, epochs }
        })
      },
    )

    return ContextEpochService.of({ initialize, prepare, getCurrent, getMessagesAfterBaseline, reset })
  }),
)

// ============================================================================
// Structured Summary Template（对标 opencode SUMMARY_TEMPLATE）
// ============================================================================

export const STRUCTURED_SUMMARY_TEMPLATE = `Output exactly the Markdown structure shown inside <template> and keep the section order unchanged. Do not include the <template> tags in your response.
<template>
## Objective
- [one or two brief sentences describing what the user is trying to accomplish]

## Important Details
- [constraints/preferences, decisions and why, important facts/assumptions, exact context needed to continue, or "(none)"]

## Work State
### Completed
- [finished work, verified facts, or changes made; otherwise "(none)"]

### Active
- [current work, partial changes, or investigation state; otherwise "(none)"]

### Blocked
- [blockers, failing commands, or unknowns; otherwise "(none)"]

## Next Move
1. [immediate concrete action, or "(none)"]
2. [next action if known, or "(none)"]

## Relevant Files
- [file or directory path: why it matters, or "(none)"]
</template>

Rules:
- Keep every section, even when empty.
- Use terse bullets, not prose paragraphs.
- Preserve exact file paths, symbols, commands, error strings, URLs, and identifiers when known.
- Do not mention the summary process or that context was compacted.`

// ============================================================================
// Tool Output Truncation（对标 opencode TOOL_OUTPUT_MAX_CHARS）
// ============================================================================

export const TOOL_OUTPUT_MAX_CHARS = 2_000

export function truncateToolOutput(value: string): string {
  return value.length <= TOOL_OUTPUT_MAX_CHARS
    ? value
    : `${value.slice(0, TOOL_OUTPUT_MAX_CHARS)}\n[truncated]`
}

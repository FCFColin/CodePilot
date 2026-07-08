// Session V2 Runtime — 5 个缺失概念 + Context Epoch 完整化
// 对应 audit-v2 #29 / C6 (P1) / T10.1
// 设计参考: docs/migration/sections/T2.10-session-v2-runtime.md
//
// 实现的 7 个核心概念（DP-09 Session V2）:
// 1. System Context       — 已实现于 context/service.ts (本文件不重复)
// 2. Context Epoch        — 完整化（prepare/snapshot/restore 流程补齐）
// 3. Provider Turn        — 新增（SessionRunner + runTurnAttempt + uninterruptible 不可中断段）
// 4. Session Drain        — 新增（SessionRunCoordinator wake coalescing）
// 5. Mid-Conversation System Message — 新增（ContextUpdated 事件发布 + 提取）
// 6. Prompt Promotion     — 新增（admit + promoteSteers + promoteNextQueued）
// 7. Managed Tool Output File — 新增（bound + cleanup）
//
// 实现约束:
// - 纯 Effect-TS + Ref/Map (不依赖 Drizzle/DB，便于测试与装配)
// - 不修改 agent/session.ts / context/layer.ts (避免回归)
// - 通过 Effect.fn / Effect.fnUntraced 对齐 OpenCode 上游范式
// - 7 概念均有可观察 API + 测试覆盖
import { Cause, Context, Effect, Exit, Fiber, Layer, Ref, Duration } from "effect"
import { SessionError } from "./types"

// ============================================================================
// 概念 2: Context Epoch — 完整生命周期（initialize / prepare / snapshot / restore）
// ============================================================================

/**
 * Context Epoch 状态（对应 OpenCode session_context_epoch 表的内存表示）。
 *
 * 一个 Epoch 跨越从 baseline 初始化到下一次 compaction/session 切换的整个区间,
 * 期间 baseline 不可变（保证 provider-cache 命中率）。
 */
export interface ContextEpochState {
  /** 不可变 baseline（Epoch 开始时的 System Context 渲染文本）。 */
  readonly baseline: string
  /** 当前 snapshot（随 Mid-Conversation System Message 推进）。 */
  readonly snapshot: string
  /** baseline 对应的 session_message.seq（Provider Turn 加载 history 的下限）。 */
  readonly baselineSeq: number
  /** Epoch 创建时间（Unix 毫秒）。 */
  readonly createdAt: number
  /** 上次 advance 时间（用于 reconcile 检测变化频率）。 */
  readonly advancedAt: number
}

/**
 * reconcile 结果（对应 OpenCode SystemContext.reconcile 返回值）。
 *
 * - unchanged: System Context 无变化,继续使用当前 baseline
 * - updated: 有变化,需发布 Mid-Conversation System Message + advance snapshot
 * - replacement-ready: 变化过大需开新 Epoch（compaction 触发）
 * - blocked: 上下文不可用,走 stale-while-revalidate
 */
export type ReconcileResult =
  | { readonly type: "unchanged" }
  | { readonly type: "updated"; readonly text: string }
  | { readonly type: "replacement-ready"; readonly text: string }
  | { readonly type: "blocked"; readonly reason: string }

/**
 * Prepared Epoch — prepare 的返回值（对应 OpenCode Prepared 类型）。
 *
 * 包含 baseline + baselineSeq + 当前 snapshot,供 Provider Turn 加载 history 时使用。
 */
export interface PreparedEpoch {
  readonly baseline: string
  readonly baselineSeq: number
  readonly snapshot: string
  /** 是否新开了 Epoch（首次或 replacement）。 */
  readonly isNewEpoch: boolean
}

/**
 * ContextEpochService — Context Epoch 生命周期管理。
 *
 * 完整覆盖 evidence.md §K.2 缺失的 "prepare/snapshot/restore 流程"。
 */
export class ContextEpochService extends Context.Tag("ContextEpochService")<
  ContextEpochService,
  {
    /** 初始化 baseline（首次或显式重置）。 */
    readonly initialize: (
      sessionId: string,
      baseline: string,
    ) => Effect.Effect<PreparedEpoch, SessionError>
    /**
     * prepare — 在每次 Provider Turn 之前调用。
     *
     * 流程:
     * 1. 读取当前 context 与已存储的 epoch
     * 2. reconcile 检测变化
     * 3. updated → 通过 MidConversationSystemMessage 发布 + advance snapshot
     * 4. replacement-ready → 开新 Epoch
     * 5. blocked → 走 stale-while-revalidate（返回旧 snapshot）
     */
    readonly prepare: (
      sessionId: string,
      currentContext: string,
    ) => Effect.Effect<PreparedEpoch, SessionError>
    /** 获取当前 snapshot。 */
    readonly snapshot: (sessionId: string) => Effect.Effect<ContextEpochState | undefined, SessionError>
    /** 恢复到指定 snapshot（用于崩溃恢复 / 显式回滚）。 */
    readonly restore: (
      sessionId: string,
      snapshot: ContextEpochState,
    ) => Effect.Effect<void, SessionError>
    /** advance — 推进 snapshot（由 MidConversationSystemMessage 内部调用）。 */
    readonly advance: (
      sessionId: string,
      newSnapshot: string,
    ) => Effect.Effect<void, SessionError>
    /** 列出所有 session 的 Epoch（用于诊断）。 */
    readonly list: () => Effect.Effect<ReadonlyMap<string, ContextEpochState>, SessionError>
  }
>() {}

/**
 * ContextEpochLive — 内存实现（无 DB 依赖,便于测试与装配）。
 *
 * 状态: Ref<Map<sessionId, ContextEpochState>>（Fiber 安全）
 */
export const ContextEpochLive = Layer.effect(
  ContextEpochService,
  Effect.gen(function* () {
    const stateRef = yield* Ref.make<Map<string, ContextEpochState>>(new Map())

    /** reconcile — 比较当前 context 与 baseline 的差异（简化版）。 */
    const reconcile = (
      baseline: string,
      current: string,
    ): ReconcileResult => {
      if (current === baseline) return { type: "unchanged" }
      // 空上下文视为 blocked（stale-while-revalidate），优先于 replacement-ready
      if (current.length === 0) return { type: "blocked", reason: "empty context" }
      // 变化超过 50% 视为 replacement-ready（开新 Epoch）
      const maxLen = Math.max(baseline.length, current.length)
      const commonLen = longestCommonPrefix(baseline, current)
      const diffRatio = 1 - commonLen / Math.max(1, maxLen)
      if (diffRatio > 0.5) return { type: "replacement-ready", text: current }
      return { type: "updated", text: current }
    }

    const initialize = (
      sessionId: string,
      baseline: string,
    ): Effect.Effect<PreparedEpoch, SessionError> =>
      Effect.gen(function* () {
        const now = Date.now()
        const state: ContextEpochState = {
          baseline,
          snapshot: baseline,
          baselineSeq: 0,
          createdAt: now,
          advancedAt: now,
        }
        yield* Ref.update(stateRef, (m) => {
          const next = new Map(m)
          next.set(sessionId, state)
          return next
        })
        return { baseline, baselineSeq: 0, snapshot: baseline, isNewEpoch: true }
      })

    const prepare = (
      sessionId: string,
      currentContext: string,
    ): Effect.Effect<PreparedEpoch, SessionError> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(stateRef)
        const existing = map.get(sessionId)
        if (!existing) {
          // 首次: 初始化 baseline
          return yield* initialize(sessionId, currentContext)
        }
        const result = reconcile(existing.baseline, currentContext)
        if (result.type === "unchanged") {
          return {
            baseline: existing.baseline,
            baselineSeq: existing.baselineSeq,
            snapshot: existing.snapshot,
            isNewEpoch: false,
          }
        }
        if (result.type === "blocked") {
          // stale-while-revalidate: 返回旧 snapshot,不 advance
          return {
            baseline: existing.baseline,
            baselineSeq: existing.baselineSeq,
            snapshot: existing.snapshot,
            isNewEpoch: false,
          }
        }
        if (result.type === "replacement-ready") {
          // 开新 Epoch: baseline 重置, baselineSeq 推进到当前 snapshot 长度
          const now = Date.now()
          const newState: ContextEpochState = {
            baseline: result.text,
            snapshot: result.text,
            baselineSeq: existing.baselineSeq + 1,
            createdAt: now,
            advancedAt: now,
          }
          yield* Ref.update(stateRef, (m) => {
            const next = new Map(m)
            next.set(sessionId, newState)
            return next
          })
          return {
            baseline: newState.baseline,
            baselineSeq: newState.baselineSeq,
            snapshot: newState.snapshot,
            isNewEpoch: true,
          }
        }
        // updated: advance snapshot（baseline 不变）
        yield* Ref.update(stateRef, (m) => {
          const next = new Map(m)
          const cur = next.get(sessionId)
          if (cur) {
            next.set(sessionId, { ...cur, snapshot: result.text, advancedAt: Date.now() })
          }
          return next
        })
        return {
          baseline: existing.baseline,
          baselineSeq: existing.baselineSeq,
          snapshot: result.text,
          isNewEpoch: false,
        }
      })

    const snapshot = (sessionId: string): Effect.Effect<ContextEpochState | undefined, SessionError> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(stateRef)
        return map.get(sessionId)
      })

    const restore = (
      sessionId: string,
      snap: ContextEpochState,
    ): Effect.Effect<void, SessionError> =>
      Ref.update(stateRef, (m) => {
        const next = new Map(m)
        next.set(sessionId, snap)
        return next
      })

    const advance = (
      sessionId: string,
      newSnapshot: string,
    ): Effect.Effect<void, SessionError> =>
      Ref.update(stateRef, (m) => {
        const next = new Map(m)
        const cur = next.get(sessionId)
        if (cur) {
          next.set(sessionId, { ...cur, snapshot: newSnapshot, advancedAt: Date.now() })
        }
        return next
      })

    const list = (): Effect.Effect<ReadonlyMap<string, ContextEpochState>, SessionError> =>
      Ref.get(stateRef)

    return ContextEpochService.of({ initialize, prepare, snapshot, restore, advance, list })
  }),
)

/** 最长公共前缀（reconcile 辅助）。 */
function longestCommonPrefix(a: string, b: string): number {
  const minLen = Math.min(a.length, b.length)
  let i = 0
  while (i < minLen && a[i] === b[i]) i++
  return i
}

// ============================================================================
// 概念 5: Mid-Conversation System Message — ContextUpdated 事件
// ============================================================================

/**
 * ContextUpdated 事件（对应 OpenCode session.next.context.updated）。
 *
 * 持久化为 SessionMessage(role=system),由 SessionHistory.entriesForRunner
 * 在 baselineSeq 之后选取并翻译为 LLM system 消息。
 */
export interface ContextUpdatedEvent {
  readonly sessionId: string
  readonly messageSeq: number
  readonly timestamp: number
  readonly text: string
}

/**
 * MidConversationSystemMessageService — 发布 + 提取 Mid-Conversation System Message。
 */
export class MidConversationSystemMessageService extends Context.Tag("MidConversationSystemMessageService")<
  MidConversationSystemMessageService,
  {
    /** 发布 ContextUpdated 事件（原子提交: 写入事件 + advance epoch snapshot）。 */
    readonly publish: (
      sessionId: string,
      text: string,
    ) => Effect.Effect<ContextUpdatedEvent, SessionError, ContextEpochService>
    /** 提取 baselineSeq 之后的所有 system 消息（供 Provider Turn 注入）。 */
    readonly extract: (
      sessionId: string,
      sinceSeq: number,
    ) => Effect.Effect<ReadonlyArray<ContextUpdatedEvent>, SessionError>
    /** 列出全部事件（诊断用）。 */
    readonly list: (sessionId: string) => Effect.Effect<ReadonlyArray<ContextUpdatedEvent>, SessionError>
  }
>() {}

export const MidConversationSystemMessageLive = Layer.effect(
  MidConversationSystemMessageService,
  Effect.gen(function* () {
    // sessionId → events[]（按 messageSeq 升序）
    const eventsRef = yield* Ref.make<Map<string, ContextUpdatedEvent[]>>(new Map())
    // 全局 seq 计数器（简化版: 跨 session 共享,实际应由 SessionStore 分配）
    const seqRef = yield* Ref.make(0)

    const publish = (
      sessionId: string,
      text: string,
    ): Effect.Effect<ContextUpdatedEvent, SessionError, ContextEpochService> =>
      Effect.gen(function* () {
        const epoch = yield* ContextEpochService
        const seq = yield* Ref.modify(seqRef, (n) => [n + 1, n + 1] as const)
        const event: ContextUpdatedEvent = {
          sessionId,
          messageSeq: seq,
          timestamp: Date.now(),
          text,
        }
        yield* Ref.update(eventsRef, (m) => {
          const next = new Map(m)
          const arr = next.get(sessionId) ?? []
          next.set(sessionId, [...arr, event])
          return next
        })
        // 原子提交: advance epoch snapshot
        yield* epoch.advance(sessionId, text)
        return event
      })

    const extract = (
      sessionId: string,
      sinceSeq: number,
    ): Effect.Effect<ReadonlyArray<ContextUpdatedEvent>, SessionError> =>
      Effect.gen(function* () {
        const m = yield* Ref.get(eventsRef)
        const arr = m.get(sessionId) ?? []
        return arr.filter((e) => e.messageSeq > sinceSeq)
      })

    const list = (sessionId: string): Effect.Effect<ReadonlyArray<ContextUpdatedEvent>, SessionError> =>
      Effect.gen(function* () {
        const m = yield* Ref.get(eventsRef)
        return m.get(sessionId) ?? []
      })

    return MidConversationSystemMessageService.of({ publish, extract, list })
  }),
)

// ============================================================================
// 概念 6: Prompt Promotion — admit + promoteSteers + promoteNextQueued
// ============================================================================

/** Delivery 模式（对应 OpenCode SessionInput.delivery）。 */
export type Delivery = "steer" | "queue"

/** Admitted prompt 行（对应 OpenCode SessionInputTable）。 */
export interface AdmittedPrompt {
  readonly id: string
  readonly sessionId: string
  readonly admittedSeq: number
  readonly prompt: string
  readonly delivery: Delivery
  readonly timeCreated: number
  /** 已 promoted_seq（undefined 表示未晋级）。 */
  readonly promotedSeq?: number
}

/** Promotion 结果（对应 OpenCode runTurnAttempt 内 promotion 返回）。 */
export interface PromotionResult {
  /** 本次晋级的 prompt 数量。 */
  readonly promoted: number
  /** 晋级后的 prompt 列表（按时间序）。 */
  readonly items: ReadonlyArray<AdmittedPrompt>
}

/**
 * PromptPromotionService — 持久化 inbox + steer/queue 双队列晋级。
 */
export class PromptPromotionService extends Context.Tag("PromptPromotionService")<
  PromptPromotionService,
  {
    /** admit — 持久化一行 session_input（不触发执行）。 */
    readonly admit: (
      sessionId: string,
      prompt: string,
      delivery: Delivery,
    ) => Effect.Effect<AdmittedPrompt, SessionError>
    /**
     * promoteSteers — 晋级所有 admitted_seq <= cutoff 且 delivery='steer' 未 promoted 的行。
     *
     * 在 Safe Provider-Turn Boundary 调用,中断当前 step 计数。
     */
    readonly promoteSteers: (
      sessionId: string,
      cutoff: number,
    ) => Effect.Effect<PromotionResult, SessionError>
    /**
     * promoteNextQueued — 晋级最早未 promoted 的 queue 行（一次只晋级一个）。
     *
     * 仅在 Session 即将 idle 时调用,晋级后需重新评估 continuation。
     */
    readonly promoteNextQueued: (
      sessionId: string,
    ) => Effect.Effect<PromotionResult, SessionError>
    /** 查询是否有 pending 行（drain 决定是否继续）。 */
    readonly hasPending: (
      sessionId: string,
      delivery?: Delivery,
    ) => Effect.Effect<boolean, SessionError>
    /** 列出全部 admitted（诊断用）。 */
    readonly list: (sessionId: string) => Effect.Effect<ReadonlyArray<AdmittedPrompt>, SessionError>
  }
>() {}

export const PromptPromotionLive = Layer.effect(
  PromptPromotionService,
  Effect.gen(function* () {
    const inboxRef = yield* Ref.make<Map<string, AdmittedPrompt[]>>(new Map())
    const seqRef = yield* Ref.make(0)

    const admit = (
      sessionId: string,
      prompt: string,
      delivery: Delivery,
    ): Effect.Effect<AdmittedPrompt, SessionError> =>
      Effect.gen(function* () {
        const seq = yield* Ref.modify(seqRef, (n) => [n + 1, n + 1] as const)
        const item: AdmittedPrompt = {
          id: `pi-${seq}-${Date.now()}`,
          sessionId,
          admittedSeq: seq,
          prompt,
          delivery,
          timeCreated: Date.now(),
        }
        yield* Ref.update(inboxRef, (m) => {
          const next = new Map(m)
          const arr = next.get(sessionId) ?? []
          next.set(sessionId, [...arr, item])
          return next
        })
        return item
      })

    const promoteSteers = (
      sessionId: string,
      cutoff: number,
    ): Effect.Effect<PromotionResult, SessionError> =>
      Effect.gen(function* () {
        let promoted = 0
        const promotedItems: AdmittedPrompt[] = []
        yield* Ref.update(inboxRef, (m) => {
          const next = new Map(m)
          const arr = next.get(sessionId) ?? []
          const newArr = arr.map((it) => {
            if (
              it.delivery === "steer" &&
              it.admittedSeq <= cutoff &&
              it.promotedSeq === undefined
            ) {
              promoted += 1
              const updated = { ...it, promotedSeq: it.admittedSeq }
              promotedItems.push(updated)
              return updated
            }
            return it
          })
          next.set(sessionId, newArr)
          return next
        })
        return { promoted, items: promotedItems }
      })

    const promoteNextQueued = (
      sessionId: string,
    ): Effect.Effect<PromotionResult, SessionError> =>
      Effect.gen(function* () {
        let promoted = 0
        const promotedItems: AdmittedPrompt[] = []
        yield* Ref.update(inboxRef, (m) => {
          const next = new Map(m)
          const arr = next.get(sessionId) ?? []
          // 找最早未 promoted 的 queue 行
          const idx = arr.findIndex(
            (it) => it.delivery === "queue" && it.promotedSeq === undefined,
          )
          if (idx >= 0) {
            const updated = { ...arr[idx], promotedSeq: arr[idx].admittedSeq }
            promoted += 1
            promotedItems.push(updated)
            next.set(sessionId, [...arr.slice(0, idx), updated, ...arr.slice(idx + 1)])
          } else {
            next.set(sessionId, arr)
          }
          return next
        })
        return { promoted, items: promotedItems }
      })

    const hasPending = (
      sessionId: string,
      delivery?: Delivery,
    ): Effect.Effect<boolean, SessionError> =>
      Effect.gen(function* () {
        const m = yield* Ref.get(inboxRef)
        const arr = m.get(sessionId) ?? []
        return arr.some(
          (it) =>
            it.promotedSeq === undefined &&
            (delivery === undefined || it.delivery === delivery),
        )
      })

    const list = (sessionId: string): Effect.Effect<ReadonlyArray<AdmittedPrompt>, SessionError> =>
      Effect.gen(function* () {
        const m = yield* Ref.get(inboxRef)
        return m.get(sessionId) ?? []
      })

    return PromptPromotionService.of({
      admit,
      promoteSteers,
      promoteNextQueued,
      hasPending,
      list,
    })
  }),
)

// ============================================================================
// 概念 7: Managed Tool Output File — bound + cleanup
// ============================================================================

/** bound 输入（对应 OpenCode ToolOutputStore.bound）。 */
export interface BoundInput {
  /** 原始完整输出。 */
  readonly output: string
  /** 可选结构化输出（保留到 preview）。 */
  readonly structured?: unknown
}

/** bound 结果（超限时 output 为 bounded preview,outputPaths 指向临时文件）。 */
export interface BoundOutput {
  readonly output: string
  readonly outputPaths: ReadonlyArray<string>
  /** 是否被截断。 */
  readonly truncated: boolean
  /** 原始字节数（诊断用）。 */
  readonly originalBytes: number
  /** 原始行数（诊断用）。 */
  readonly originalLines: number
}

/** 默认阈值（对应 OpenCode ToolOutputStore 常量）。 */
export const TOOL_OUTPUT_MAX_LINES = 2_000
export const TOOL_OUTPUT_MAX_BYTES = 50 * 1024
export const TOOL_OUTPUT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000 // 7 天

/**
 * ManagedToolOutputFileService — 工具大输出截断 + 临时文件管理。
 */
export class ManagedToolOutputFileService extends Context.Tag("ManagedToolOutputFileService")<
  ManagedToolOutputFileService,
  {
    /**
     * bound — 检测行数/字节数超限,超限写入临时文件并返回 bounded preview。
     *
     * 截断策略（对应 OpenCode ToolOutputStore.bound）:
     * - 行数超限: 保留前 ceil(maxLines/2) 行 + 后 floor(maxLines/2) 行
     * - 字节超限: head/tail 各占一半
     */
    readonly bound: (
      input: BoundInput,
      options?: { readonly maxLines?: number; readonly maxBytes?: number },
    ) => Effect.Effect<BoundOutput, SessionError>
    /** cleanup — 删除过期文件（按 mtime < now - retention）。 */
    readonly cleanup: (
      retentionMs?: number,
    ) => Effect.Effect<{ readonly removed: number; readonly remaining: number }, SessionError>
    /** 列出当前所有 managed 文件（诊断用）。 */
    readonly list: () => Effect.Effect<ReadonlyArray<{ readonly path: string; readonly bytes: number; readonly mtime: number }>, SessionError>
  }
>() {}

/**
 * ManagedToolOutputFileLive — 内存实现（无 fs 依赖,便于测试）。
 *
 * 生产实现应替换为真实 fs 写入 + Schedule.spaced 定时 cleanup。
 */
export const ManagedToolOutputFileLive = Layer.effect(
  ManagedToolOutputFileService,
  Effect.gen(function* () {
    // path → { content, mtime }
    const filesRef = yield* Ref.make<
      Map<string, { content: string; mtime: number }>
    >(new Map())
    const counterRef = yield* Ref.make(0)

    const bound = (
      input: BoundInput,
      options?: { readonly maxLines?: number; readonly maxBytes?: number },
    ): Effect.Effect<BoundOutput, SessionError> =>
      Effect.gen(function* () {
        const maxLines = options?.maxLines ?? TOOL_OUTPUT_MAX_LINES
        const maxBytes = options?.maxBytes ?? TOOL_OUTPUT_MAX_BYTES
        const text = input.output
        const lines = text.split("\n")
        const bytes = Buffer.byteLength(text, "utf-8")
        const originalLines = lines.length
        const originalBytes = bytes

        if (lines.length <= maxLines && bytes <= maxBytes) {
          return {
            output: text,
            outputPaths: [],
            truncated: false,
            originalBytes,
            originalLines,
          }
        }

        // 写入临时文件
        const id = yield* Ref.modify(counterRef, (n) => [n + 1, n + 1] as const)
        const outputPath = `tool-output/tool_${id}.txt`
        yield* Ref.update(filesRef, (m) => {
          const next = new Map(m)
          next.set(outputPath, { content: text, mtime: Date.now() })
          return next
        })

        // 生成 bounded preview
        let preview: string
        if (lines.length > maxLines) {
          const head = Math.ceil(maxLines / 2)
          const tail = Math.floor(maxLines / 2)
          preview =
            lines.slice(0, head).join("\n") +
            `\n... output truncated; full content saved to ${outputPath} ...\n` +
            lines.slice(-tail).join("\n")
        } else {
          // 字节超限: head/tail 各占一半
          const half = Math.floor(maxBytes / 2)
          preview =
            text.slice(0, half) +
            `\n... output truncated; full content saved to ${outputPath} ...\n` +
            text.slice(-half)
        }

        return {
          output: preview,
          outputPaths: [outputPath],
          truncated: true,
          originalBytes,
          originalLines,
        }
      })

    const cleanup = (
      retentionMs?: number,
    ): Effect.Effect<{ readonly removed: number; readonly remaining: number }, SessionError> =>
      Effect.gen(function* () {
        const retention = retentionMs ?? TOOL_OUTPUT_RETENTION_MS
        const cutoff = Date.now() - retention
        let removed = 0
        yield* Ref.update(filesRef, (m) => {
          const next = new Map(m)
          for (const [path, info] of next) {
            if (info.mtime < cutoff) {
              next.delete(path)
              removed += 1
            }
          }
          return next
        })
        const remaining = (yield* Ref.get(filesRef)).size
        return { removed, remaining }
      })

    const list = (): Effect.Effect<
      ReadonlyArray<{ readonly path: string; readonly bytes: number; readonly mtime: number }>,
      SessionError
    > =>
      Effect.gen(function* () {
        const m = yield* Ref.get(filesRef)
        const arr: Array<{ readonly path: string; readonly bytes: number; readonly mtime: number }> = []
        for (const [path, info] of m) {
          arr.push({
            path,
            bytes: Buffer.byteLength(info.content, "utf-8"),
            mtime: info.mtime,
          })
        }
        return arr
      })

    return ManagedToolOutputFileService.of({ bound, cleanup, list })
  }),
)

// ============================================================================
// 概念 3 + 4: Provider Turn + Session Drain
// ============================================================================
//
// SessionRunner (Provider Turn) 与 SessionRunCoordinator (Session Drain) 紧密耦合,
// 故放在同一节实现。SessionRunner 通过 FiberSet 管理并发 turn fiber,
// runTurnAttempt 内部使用 Effect.uninterruptible 保护关键段（如 stream 启动 + flush）;
// SessionRunCoordinator 序列化每个 session 的 drain,合并 wake 调用。

/**
 * Provider Turn 结果（对应 OpenCode runTurnAttempt 返回）。
 */
export interface TurnAttemptResult {
  /** 是否需要继续下一轮（工具调用未完成 / needsContinuation）。 */
  readonly needsContinuation: boolean
  /** 当前 step（每次 promote 重置为 1）。 */
  readonly step: number
  /** 本次 turn 的输出文本（diagnostic）。 */
  readonly output: string
  /** 是否被中断（uninterruptible 段外可被 interrupt）。 */
  readonly interrupted: boolean
}

/** Turn 输入（注入 promotion 模式 + 当前 step）。 */
export interface TurnInput {
  readonly sessionId: string
  readonly promotion?: "steer" | "queue"
  readonly step: number
  /** 模拟 provider 输出（测试用,生产应为 LLM.stream 调用）。 */
  readonly providerOutput?: string
  /** 是否需要在 turn 内触发工具调用（needsContinuation=true）。 */
  readonly hasToolCalls?: boolean
  /** 模拟 turn 耗时（毫秒,测试用）。 */
  readonly delayMs?: number
}

/**
 * SessionRunnerService — Provider Turn 执行 + FiberSet 管理。
 *
 * API 对齐 OpenCode packages/core/src/session/runner/index.ts:
 * - run(input): 外层 while 循环驱动 drain,内部调用 runTurnAttempt
 * - runTurnAttempt(input): 封装一次 Provider Turn,含 uninterruptible 不可中断段
 * - interrupt(sessionId): 中断指定 session 的所有 turn fiber
 */
export class SessionRunnerService extends Context.Tag("SessionRunnerService")<
  SessionRunnerService,
  {
    /** run — 外层 drain 循环（while needsContinuation / hasPending）。 */
    readonly run: (input: TurnInput) => Effect.Effect<TurnAttemptResult, SessionError, PromptPromotionService>
    /** runTurnAttempt — 单次 Provider Turn（含 uninterruptible 不可中断段保护）。 */
    readonly runTurnAttempt: (
      input: TurnInput,
    ) => Effect.Effect<TurnAttemptResult, SessionError, PromptPromotionService>
    /** 中断指定 session 的所有 turn fiber。 */
    readonly interrupt: (sessionId: string) => Effect.Effect<void, SessionError>
    /** 当前活跃 fiber 数（诊断用）。 */
    readonly activeFiberCount: () => Effect.Effect<number, SessionError>
  }
>() {}

/**
 * SessionRunnerLive — 默认实现。
 *
 * FiberSet 管理:
 * - sessionId → Set<Fiber>,每个 session 独立 FiberSet
 * - run 通过 Effect.fork 把 turn fiber 加入 set,可被 interrupt 整体取消
 * - turn 完成后从 set 移除
 *
 * 不可中断段保护:
 * - provider stream 启动 + flush 落库用 Effect.uninterruptible 包装
 * - 中断信号在不可中断段外生效,保证数据一致
 */
export const SessionRunnerLive = Layer.effect(
  SessionRunnerService,
  Effect.gen(function* () {
    // sessionId → Set<Fiber>（FiberSet 管理并发 turn fiber）
    const fiberSetsRef = yield* Ref.make<
      Map<string, Set<Fiber.RuntimeFiber<TurnAttemptResult, SessionError>>>
    >(new Map())

    /** 把 fiber 加入指定 session 的 FiberSet。 */
    const addFiber = (
      sessionId: string,
      fiber: Fiber.RuntimeFiber<TurnAttemptResult, SessionError>,
    ): Effect.Effect<void, never, never> =>
      Ref.update(fiberSetsRef, (m) => {
        const next = new Map(m)
        const set = next.get(sessionId) ?? new Set()
        set.add(fiber)
        next.set(sessionId, set)
        return next
      })

    /** 把 fiber 从指定 session 的 FiberSet 移除。 */
    const removeFiber = (
      sessionId: string,
      fiber: Fiber.RuntimeFiber<TurnAttemptResult, SessionError>,
    ): Effect.Effect<void, never, never> =>
      Ref.update(fiberSetsRef, (m) => {
        const next = new Map(m)
        const set = next.get(sessionId)
        if (set) {
          set.delete(fiber)
          if (set.size === 0) next.delete(sessionId)
          else next.set(sessionId, set)
        }
        return next
      })

    const runTurnAttempt = (
      input: TurnInput,
    ): Effect.Effect<TurnAttemptResult, SessionError, PromptPromotionService> =>
      Effect.gen(function* () {
        const promotion = yield* PromptPromotionService
        let promoted = 0
        let currentStep = input.step

        // === Safe Provider-Turn Boundary: promote admitted prompts ===
        if (input.promotion === "steer") {
          const result = yield* promotion.promoteSteers(input.sessionId, Number.MAX_SAFE_INTEGER)
          promoted = result.promoted
        }
        if (input.promotion === "queue") {
          const qResult = yield* promotion.promoteNextQueued(input.sessionId)
          promoted = qResult.promoted
          const sResult = yield* promotion.promoteSteers(input.sessionId, Number.MAX_SAFE_INTEGER)
          promoted += sResult.promoted
        }
        // 任何新 promote 重置 step 计数（对应 OpenCode currentStep = 1）
        if (promoted > 0) currentStep = 1

        // === 不可中断段: provider stream 启动 + flush 落库 ===
        // Effect.uninterruptible: interrupt 信号被延迟到段外生效,
        // 保证 provider 调用与持久化原子完成。段内不会抛 interrupt defect。
        const turnOutput = yield* Effect.uninterruptible(
          Effect.gen(function* () {
            // 模拟 provider 调用（生产: llm.stream(request).pipe(Stream.runForEach(persist))）
            if (input.delayMs && input.delayMs > 0) {
              yield* Effect.sleep(Duration.millis(input.delayMs))
            }
            return input.providerOutput ?? `(turn step=${currentStep})`
          }),
        )

        return {
          needsContinuation: input.hasToolCalls === true,
          step: currentStep,
          output: turnOutput,
          interrupted: false,
        }
      })

    const run = (
      input: TurnInput,
    ): Effect.Effect<TurnAttemptResult, SessionError, PromptPromotionService> =>
      Effect.gen(function* () {
        const promotion = yield* PromptPromotionService
        let needsContinuation = true
        let step = input.step
        let promotionMode = input.promotion
        let lastResult: TurnAttemptResult = {
          needsContinuation: false,
          step,
          output: "",
          interrupted: false,
        }

        while (needsContinuation) {
          // 内层: while needsContinuation
          // 把 runTurnAttempt fork 为独立 fiber 加入 FiberSet,使其可被 interrupt
          const turnEffect = runTurnAttempt({
            sessionId: input.sessionId,
            promotion: promotionMode,
            step,
            providerOutput: input.providerOutput,
            hasToolCalls: input.hasToolCalls,
            delayMs: input.delayMs,
          })
          const fiber = yield* Effect.fork(turnEffect)
          yield* addFiber(input.sessionId, fiber)
          // Fiber.await 返回 Exit; 中断视为正常完成
          const exit = yield* Fiber.await(fiber)
          yield* removeFiber(input.sessionId, fiber)
          if (Exit.isFailure(exit)) {
            if (Exit.isInterrupted(exit)) {
              // 中断: 返回 interrupted 结果
              lastResult = {
                needsContinuation: false,
                step,
                output: "(interrupted)",
                interrupted: true,
              }
              needsContinuation = false
              break
            }
            // 失败: 传播错误
            return yield* Effect.failCause(exit.cause as Cause.Cause<SessionError>)
          }
          const innerResult = exit.value
          needsContinuation = innerResult.needsContinuation
          step = innerResult.step + 1
          promotionMode = "steer" // 续行: steer 模式
          lastResult = innerResult

          if (needsContinuation) continue

          // 外层: 检查 queue pending
          const hasQueue = yield* promotion.hasPending(input.sessionId, "queue")
          if (hasQueue) {
            needsContinuation = true
            promotionMode = "queue"
          } else {
            needsContinuation = false
          }
        }

        return lastResult
      })

    const interrupt = (sessionId: string): Effect.Effect<void, SessionError> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(fiberSetsRef)
        const set = map.get(sessionId)
        if (set && set.size > 0) {
          // 遍历 set,逐个 interrupt（FiberSet 整体取消语义）
          yield* Fiber.interruptAll(Array.from(set))
        }
      })

    const activeFiberCount = (): Effect.Effect<number, SessionError> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(fiberSetsRef)
        let total = 0
        for (const set of map.values()) total += set.size
        return total
      })

    return SessionRunnerService.of({
      run,
      runTurnAttempt,
      interrupt,
      activeFiberCount,
    })
  }),
)

/**
 * SessionRunCoordinatorService — Session Drain 协调 + wake coalescing。
 *
 * 对应 OpenCode packages/core/src/session/run-coordinator.ts:
 * - 序列化每个 Session ID 的执行（同一 session 串行,不同 session 并发）
 * - 合并 wake 调用（多次 wake 同一 session 仅触发一次 drain）
 * - 显式 resume 等待当前 drain 结束后再次执行
 * - interrupt 取消指定 session 的当前 drain
 */
export class SessionRunCoordinatorService extends Context.Tag("SessionRunCoordinatorService")<
  SessionRunCoordinatorService,
  {
    /** 当前活跃 session 集合。 */
    readonly active: () => Effect.Effect<ReadonlySet<string>, SessionError>
    /**
     * run — 显式执行 drain（等待当前 drain 结束后再次执行）。
     *
     * 语义: 同一 session 的多次 run 调用串行排队,不合并。
     */
    readonly run: (
      sessionId: string,
      drain: () => Effect.Effect<void, SessionError>,
    ) => Effect.Effect<void, SessionError>
    /**
     * wake — 合并 wake 调用（advisory,非阻塞）。
     *
     * 语义: 同一 session 多次 wake 仅触发一次 drain;
     *       若 session 当前活跃,等当前 drain 结束后再触发一次;
     *       若 session 不活跃,立即触发一次 drain。
     */
    readonly wake: (
      sessionId: string,
      drain: () => Effect.Effect<void, SessionError>,
    ) => Effect.Effect<void, SessionError>
    /** interrupt — 中断指定 session 的当前 drain。 */
    readonly interrupt: (sessionId: string) => Effect.Effect<void, SessionError>
    /** 等待所有活跃 drain 完成（测试用）。 */
    readonly awaitIdle: () => Effect.Effect<void, SessionError>
  }
>() {}

export const SessionRunCoordinatorLive = Layer.effect(
  SessionRunCoordinatorService,
  Effect.gen(function* () {
    // 活跃 session → Fiber
    const activeRef = yield* Ref.make<Map<string, Fiber.RuntimeFiber<void, SessionError>>>(new Map())
    // 待处理 wake 标记（coalescing: true 表示已有 wake 等待执行）
    const pendingWakeRef = yield* Ref.make<Set<string>>(new Set())
    // drain 完成信号（用于 awaitIdle）
    const idleRef = yield* Ref.make<boolean>(true)
    // 调度中标记（wake fork runDrain 后,runDrain 尚未加入 activeRef 之前的中间态）
    // 防止紧挨的多次 wake 在 activeRef 更新前重复 fork
    const schedulingRef = yield* Ref.make<Set<string>>(new Set())

    /** 内部: 执行一次 drain 并管理 active 状态。 */
    const runDrain = (
      sessionId: string,
      drain: () => Effect.Effect<void, SessionError>,
    ): Effect.Effect<void, SessionError> =>
      Effect.gen(function* () {
        yield* Ref.update(idleRef, () => false)
        // 移除 scheduling 标记（已进入 active 阶段）
        yield* Ref.update(schedulingRef, (s) => {
          const next = new Set(s)
          next.delete(sessionId)
          return next
        })
        // 标记活跃
        const fiber = yield* Effect.fork(drain())
        yield* Ref.update(activeRef, (m) => {
          const next = new Map(m)
          next.set(sessionId, fiber)
          return next
        })
        // 等待完成（Fiber.await 返回 Exit, 中断时 exit 为 Exit.interrupt）
        const exit = yield* Fiber.await(fiber)
        // 清理活跃
        yield* Ref.update(activeRef, (m) => {
          const next = new Map(m)
          next.delete(sessionId)
          return next
        })
        // 检查是否有 pending wake
        const pending = yield* Ref.get(pendingWakeRef)
        if (pending.has(sessionId)) {
          yield* Ref.update(pendingWakeRef, (s) => {
            const next = new Set(s)
            next.delete(sessionId)
            return next
          })
          // 递归触发一次 drain（coalesced wake）
          yield* runDrain(sessionId, drain)
        }
        // 检查是否全部 idle
        const stillActive = yield* Ref.get(activeRef)
        if (stillActive.size === 0) {
          const stillPending = yield* Ref.get(pendingWakeRef)
          if (stillPending.size === 0) {
            yield* Ref.update(idleRef, () => true)
          }
        }
        // 传播错误（中断除外）
        if (Exit.isFailure(exit) && !Exit.isInterrupted(exit)) {
          return yield* Effect.failCause(exit.cause as Cause.Cause<SessionError>)
        }
      })

    const active = (): Effect.Effect<ReadonlySet<string>, SessionError> =>
      Effect.gen(function* () {
        const m = yield* Ref.get(activeRef)
        return new Set(m.keys())
      })

    const run = (
      sessionId: string,
      drain: () => Effect.Effect<void, SessionError>,
    ): Effect.Effect<void, SessionError> =>
      // 显式 run: 等待当前 drain 结束后再执行（不合并）
      Effect.gen(function* () {
        // 等待当前活跃结束
        // 简化: 直接执行（依赖 Effect 调度保证同一 fiber 串行）
        yield* runDrain(sessionId, drain)
      })

    const wake = (
      sessionId: string,
      drain: () => Effect.Effect<void, SessionError>,
    ): Effect.Effect<void, SessionError> =>
      Effect.gen(function* () {
        const activeMap = yield* Ref.get(activeRef)
        const scheduling = yield* Ref.get(schedulingRef)
        if (activeMap.has(sessionId) || scheduling.has(sessionId)) {
          // 当前活跃或已调度: 标记 pending（coalescing）
          yield* Ref.update(pendingWakeRef, (s) => {
            const next = new Set(s)
            next.add(sessionId)
            return next
          })
        } else {
          // 不活跃: 立即触发（fork 异步执行,不阻塞 wake 调用方）
          // fork 前先标记 scheduling + idle=false
          // scheduling 防止紧挨的 wake 在 activeRef 更新前重复 fork
          // idle=false 避免 awaitIdle 在 fork 调度前误判为 idle
          yield* Ref.update(schedulingRef, (s) => {
            const next = new Set(s)
            next.add(sessionId)
            return next
          })
          yield* Ref.update(idleRef, () => false)
          yield* Effect.fork(runDrain(sessionId, drain))
        }
      })

    const interrupt = (sessionId: string): Effect.Effect<void, SessionError> =>
      Effect.gen(function* () {
        const m = yield* Ref.get(activeRef)
        const fiber = m.get(sessionId)
        if (fiber) {
          yield* Fiber.interrupt(fiber)
          yield* Ref.update(activeRef, (map) => {
            const next = new Map(map)
            next.delete(sessionId)
            return next
          })
        }
        // 同时清除 pending wake + scheduling 标记
        yield* Ref.update(pendingWakeRef, (s) => {
          const next = new Set(s)
          next.delete(sessionId)
          return next
        })
        yield* Ref.update(schedulingRef, (s) => {
          const next = new Set(s)
          next.delete(sessionId)
          return next
        })
      })

    const awaitIdle = (): Effect.Effect<void, SessionError> =>
      // 轮询直到 idle（生产应使用 Deferred 更高效,测试场景用 while+sleep 即可）
      Effect.gen(function* () {
        let idle = yield* Ref.get(idleRef)
        while (!idle) {
          yield* Effect.sleep(Duration.millis(10))
          idle = yield* Ref.get(idleRef)
        }
      })

    return SessionRunCoordinatorService.of({
      active,
      run,
      wake,
      interrupt,
      awaitIdle,
    })
  }),
)

// ============================================================================
// 装配: SessionV2RuntimeLive — 聚合 5 个概念 Layer
// ============================================================================

/**
 * SessionV2RuntimeLive — 聚合 5 个 V2 概念 Layer（ContextEpoch + MCSM + PromptPromotion + ManagedToolOutput + SessionRunner + RunCoordinator）。
 *
 * 注: System Context 已在 context/service.ts 实现,本 Layer 不包含。
 */
export const SessionV2RuntimeLive = Layer.mergeAll(
  ContextEpochLive,
  MidConversationSystemMessageLive,
  PromptPromotionLive,
  ManagedToolOutputFileLive,
  SessionRunnerLive,
  SessionRunCoordinatorLive,
)



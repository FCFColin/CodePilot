// trace-context.ts — requestId / traceId FiberRef 传播 (Task 1.3.4, S3 可观测性修复)
//
// 解决自检 V1 P0-D10.4.1: 生产故障无法追溯, 缺少 requestId/traceId 传播。
//
// 设计要点:
// - 使用 FiberRef 在 fiber 树中传播 requestId/traceId (对应 OpenTelemetry context propagation)
// - withRequestId(effect): 生成新 requestId 并在 effect 执行期间设置 FiberRef,
//   所有子 fiber (LLM 调用 / 工具执行 / audit_log 落库) 共享同一 requestId
// - getRequestId / getTraceId: 读取当前 FiberRef (未设置时返回空串)
// - 当前 traceId = requestId (单一 correlation ID; 未来可拆分为独立 trace span)
// - audit_log 表已含 request_id / trace_id 列 (db/schema.ts:509,511),
//   当未来添加 audit_log 生产写入路径时, 通过 getRequestId()/getTraceId() 填充
//
// 全盘 Effect-TS (ADR-024): FiberRef + Effect.locally, 无运行时副作用。

import { randomUUID } from "node:crypto"
import { Effect, FiberRef } from "effect"

// ============================================================================
// FiberRef 定义 — fiber-local 状态, 自动向子 fiber 传播
// ============================================================================

/**
 * 当前请求 ID 的 FiberRef。
 *
 * 通过 withRequestId 设置, 子 fiber 自动继承。未设置时为空串。
 * 对应 audit_log.request_id 列 (db/schema.ts:509)。
 */
export const requestIdRef: FiberRef<string> = FiberRef.unsafeMake("")

/**
 * 当前 trace ID 的 FiberRef。
 *
 * 当前实现: traceId = requestId (单一 correlation ID)。
 * 未来可拆分为独立 trace span (一次用户请求 = 一个 trace, 多个 requestId)。
 * 对应 audit_log.trace_id 列 (db/schema.ts:511)。
 */
export const traceIdRef: FiberRef<string> = FiberRef.unsafeMake("")

// ============================================================================
// withRequestId — 为 effect 生成并设置 requestId/traceId
// ============================================================================

/**
 * 生成新 requestId (uuid), 在 effect 执行期间设置 requestIdRef / traceIdRef,
 * 使所有子操作 (LLM 调用 / 工具执行 / 日志) 共享同一 correlation ID。
 *
 * 对应 OpenTelemetry context propagation: 一次用户请求 = 一个 requestId。
 *
 * @example
 * ```ts
 * // 在 agent loop run 入口包裹, 整轮迭代共享 requestId
 * const stream = yield* withRequestId(loopIteration(...))
 * ```
 *
 * @returns effect 的结果, requestId 在 effect 执行期间有效 (执行后恢复原值)
 */
export const withRequestId = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> => {
  const id = randomUUID()
  // Effect.locally 是 data-first 签名: Effect.locally(self, fiberRef, value)
  // 先设 traceIdRef (内层), 再设 requestIdRef (外层), 两者共享同一 id。
  return Effect.locally(
    Effect.locally(effect, traceIdRef, id),
    requestIdRef,
    id,
  )
}

// ============================================================================
// setRequestId — 为当前 fiber 持久设置 requestId/traceId (跨 Stream 消费)
// ============================================================================

/**
 * 生成新 requestId (uuid) 并通过 FiberRef.set 持久设置到当前 fiber,
 * 不恢复原值 (区别于 withRequestId 的 Effect.locally 作用域)。
 *
 * 适用场景: Stream 生产-消费分离的入口 (如 AgentLoopService.run)。
 * withRequestId 使用 Effect.locally, 作用域在 Effect 完成 (返回 Stream) 时即结束,
 * Stream 消费发生在作用域外, FiberRef 已被恢复为空串。
 * setRequestId 通过 FiberRef.set 持久设置, 跨 Stream 消费传播,
 * 子 fiber (Stream 内部执行) 自动继承。
 *
 * 适用于 run 等顶层入口 (每个 run = 新请求, 无需恢复原值)。
 */
export const setRequestId = (): Effect.Effect<void, never, never> =>
  Effect.gen(function* () {
    const id = randomUUID()
    yield* FiberRef.set(requestIdRef, id)
    yield* FiberRef.set(traceIdRef, id)
  })

// ============================================================================
// getRequestId / getTraceId — 读取当前 FiberRef
// ============================================================================

/**
 * 读取当前 requestId (从 FiberRef)。
 *
 * 未在 withRequestId 包裹内调用时返回空串。
 * audit_log 写入路径应调用本函数填充 request_id 列;
 * 若返回空串, 调用方可即时生成一个 (randomUUID) 兜底。
 */
export const getRequestId = (): Effect.Effect<string, never, never> =>
  FiberRef.get(requestIdRef)

/**
 * 读取当前 traceId (从 FiberRef)。
 *
 * 当前实现与 requestId 相同 (单一 correlation ID)。
 */
export const getTraceId = (): Effect.Effect<string, never, never> =>
  FiberRef.get(traceIdRef)

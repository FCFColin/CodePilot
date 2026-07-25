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
// : FiberRef + Effect.locally, 无运行时副作用。

import { randomUUID } from 'node:crypto';
import { Effect, FiberRef } from 'effect';

// ============================================================================
// FiberRef 定义 — fiber-local 状态, 自动向子 fiber 传播
// ============================================================================

/**
 * 当前请求 ID 的 FiberRef。
 *
 * 通过 withRequestId 设置, 子 fiber 自动继承。未设置时为空串。
 * 对应 audit_log.request_id 列 (db/schema.ts:509)。
 */
export const requestIdRef: FiberRef.FiberRef<string> = FiberRef.unsafeMake('');

/**
 * 当前 trace ID 的 FiberRef。
 *
 * 当前实现: traceId = requestId (单一 correlation ID)。
 * 未来可拆分为独立 trace span (一次用户请求 = 一个 trace, 多个 requestId)。
 * 对应 audit_log.trace_id 列 (db/schema.ts:511)。
 */
export const traceIdRef: FiberRef.FiberRef<string> = FiberRef.unsafeMake('');

// ============================================================================
// W3C TraceContext — 跨进程 trace 传播 (Task P6-6)
// ============================================================================

/**
 * W3C Trace Context 数据结构 (对应 traceparent header 的解析结果)。
 *
 * - traceId: 32 hex 字符 (16 字节), 同一 trace 内所有 span 共享
 * - spanId: 16 hex 字符 (8 字节), 当前 span 唯一标识
 * - sampled: 2 hex 字符 (1 字节), 采样标志 ("01" 采样 / "00" 未采样)
 */
export interface TraceContext {
  readonly traceId: string;
  readonly spanId: string;
  readonly sampled: string;
}

/**
 * 当前 W3C TraceContext 的 FiberRef。
 *
 * 通过 withTraceContext 设置, 子 fiber 自动继承。未设置时为 null。
 * 用于跨进程 trace 串联 (main → sidecar) 的进程内传播。
 */
export const traceContextRef: FiberRef.FiberRef<TraceContext | null> =
  FiberRef.unsafeMake<TraceContext | null>(null);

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
export const withRequestId = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => {
  const id = randomUUID();
  // Effect.locally 是 data-first 签名: Effect.locally(self, fiberRef, value)
  // 先设 traceIdRef (内层), 再设 requestIdRef (外层), 两者共享同一 id。
  return Effect.locally(Effect.locally(effect, traceIdRef, id), requestIdRef, id);
};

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
    const id = randomUUID();
    yield* FiberRef.set(requestIdRef, id);
    yield* FiberRef.set(traceIdRef, id);
    // Bridge: 初始化 W3C TraceContext (traceId = requestId 去横线 = 32 hex,
    // spanId 新生成, sampled=01)。使 setRequestId 入口的进程内 trace 与
    // 跨进程 traceparent 传播统一。
    const tctx: TraceContext = {
      traceId: id.replace(/-/g, ''),
      spanId: randomUUID().replace(/-/g, '').slice(0, 16),
      sampled: '01',
    };
    yield* FiberRef.set(traceContextRef, tctx);
  });

// ============================================================================
// setTraceId — 为当前 fiber 持久设置指定 traceId (P1-A-2 per-session trace)
// ============================================================================

/**
 * 为当前 fiber 持久设置指定的 traceId (P1-A-2: per-session trace_id),
 * 同时生成新的 per-turn requestId + W3C TraceContext。
 *
 * 与 {@link setRequestId} 的区别:
 * - setRequestId: traceId = requestId = 新 uuid (per-turn)
 * - setTraceId:   traceId = 调用方传入的 session traceId (跨 turn 稳定),
 *                 requestId = 新 uuid (per-turn), 两者分离
 *
 * 适用场景: AgentLoopService.run 入口, 从 SessionStore 读取 session.traceId
 * 后调用本函数, 使同一 session 的所有 turn 共享同一 traceId, 贯穿全部 audit_log。
 *
 * @param traceId session 级 traceId (通常为 crypto.randomUUID(), 含横线)
 */
export const setTraceId = (traceId: string): Effect.Effect<void, never, never> =>
  Effect.gen(function* () {
    const requestId = randomUUID();
    yield* FiberRef.set(requestIdRef, requestId);
    yield* FiberRef.set(traceIdRef, traceId);
    const tctx: TraceContext = {
      traceId: traceId.replace(/-/g, ''),
      spanId: randomUUID().replace(/-/g, '').slice(0, 16),
      sampled: '01',
    };
    yield* FiberRef.set(traceContextRef, tctx);
  });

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
export const getRequestId = (): Effect.Effect<string, never, never> => FiberRef.get(requestIdRef);

/**
 * 读取当前 traceId (从 FiberRef)。
 *
 * 当前实现与 requestId 相同 (单一 correlation ID)。
 */
export const getTraceId = (): Effect.Effect<string, never, never> => FiberRef.get(traceIdRef);

// ============================================================================
// W3C TraceContext 生成 / 解析 / 传播 (Task P6-6)
// ============================================================================

/** 生成 16 hex spanId (取 randomUUID 去横线后的前 16 字符)。 */
const generateSpanId = (): string => randomUUID().replace(/-/g, '').slice(0, 16);

/** 生成 32 hex traceId (randomUUID 去横线)。 */
const generateTraceId = (): string => randomUUID().replace(/-/g, '');

/**
 * 生成新的 W3C TraceContext。
 *
 * - 无 existing (或 existing=null): 生成新 trace (新 traceId + 新 spanId, sampled="01")
 * - 有 existing: 沿用 traceId + sampled, 仅换 spanId (同 trace 子操作)
 *
 * @param existing 父 span 的 TraceContext, 沿用其 traceId; 传 null 等同无 existing
 */
export const generateTraceContext = (existing: TraceContext | null = null): TraceContext => {
  const spanId = generateSpanId();
  if (existing) {
    return { traceId: existing.traceId, spanId, sampled: existing.sampled };
  }
  return { traceId: generateTraceId(), spanId, sampled: '01' };
};

/**
 * 生成 W3C traceparent header 值: `00-{traceId}-{spanId}-{flags}`。
 */
export const generateTraceParent = (ctx: TraceContext): string =>
  `00-${ctx.traceId}-${ctx.spanId}-${ctx.sampled}`;

const HEX32 = /^[0-9a-f]{32}$/;
const HEX16 = /^[0-9a-f]{16}$/;
const HEX2 = /^[0-9a-f]{2}$/;
const ZERO_TRACE_ID = '00000000000000000000000000000000';
const ZERO_SPAN_ID = '0000000000000000';

/**
 * 从 HTTP headers 解析 W3C traceparent (大小写不敏感)。
 *
 * 严格校验 W3C 格式, 任一非法条件返回 null:
 * - 必须为 4 段 (`version-traceId-spanId-flags`)
 * - version 必须为 "00"
 * - traceId 必须为 32 hex 字符, 且不能全 0
 * - spanId 必须为 16 hex 字符, 且不能全 0
 * - flags 必须为 2 hex 字符
 *
 * @param headers HTTP headers (key 大小写不敏感查找 traceparent)
 * @returns 解析后的 TraceContext, 或 null (缺失/非法)
 */
export const extractTraceContext = (
  headers: Record<string, string | undefined>,
): TraceContext | null => {
  const key = Object.keys(headers).find((k) => k.toLowerCase() === 'traceparent');
  const tp = key ? headers[key] : undefined;
  if (!tp) return null;

  const parts = tp.split('-');
  if (parts.length !== 4) return null;
  const [version, traceId, spanId, flags] = parts;
  if (version !== '00') return null;
  if (!HEX32.test(traceId)) return null;
  if (!HEX16.test(spanId)) return null;
  if (!HEX2.test(flags)) return null;
  if (traceId === ZERO_TRACE_ID) return null;
  if (spanId === ZERO_SPAN_ID) return null;
  return { traceId, spanId, sampled: flags };
};

/**
 * 在 effect 执行期间设置 TraceContext (FiberRef.locally 作用域)。
 *
 * 子 fiber 自动继承当前 TraceContext; effect 结束后恢复原值。
 *
 * @example
 * ```ts
 * const result = yield* withTraceContext(ctx, myEffect)
 * ```
 */
export const withTraceContext = <A, E, R>(
  ctx: TraceContext,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> => Effect.locally(effect, traceContextRef, ctx);

/**
 * 读取当前 TraceContext (从 FiberRef)。
 *
 * 未在 withTraceContext 包裹内调用 (且未通过 setRequestId 桥接初始化) 时返回 null。
 */
export const getTraceContext = (): Effect.Effect<TraceContext | null, never, never> =>
  FiberRef.get(traceContextRef);

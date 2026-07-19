/**
 * AgentEventBus — AgentLoop ↔ Session 事件总线（ 修复 #16 P1）。
 *
 * 设计来源：-report.md §3 [P1] #16
 * - AgentLoop 与 Session 间无事件总线，无法解耦
 * - 与 OpenCode 上游 AgentLoop/Session V2 范式不一致
 *
 * 修复方案：
 * - 引入 `Queue.dropping`（容量配置）作为 AgentLoop-Session 事件总线
 * - AgentLoop 生产事件，Session 消费
 * - 补充 `Stream.takeUntil` 用于会话终止时优雅关闭事件流
 *
 * 全盘 Effect-TS（）：
 * - Context.Tag + Service 模式
 * - Queue.dropping 背压控制（满则丢弃，保护生产者不阻塞）
 * - Stream.fromQueue + Stream.takeUntil 优雅关闭
 * - Ref 管理 per-session 队列注册表
 * - addFinalizer 资源清理
 *
 * 关键不变量：
 * - 每个 session 拥有独立队列（多会话并发不互扰）
 * - 容量达上限时新事件被丢弃（dropping 策略，非 blocking）
 * - shutdown 后 publish 静默成功（解耦生产者/消费者生命周期）
 * - subscribe 返回的 Stream 在 until 信号为 true 或队列关闭时优雅终止
 */
import { Context, Effect, Layer, Queue, Ref, Stream } from "effect"
import type { AgentEvent } from "./types"
import type { SessionId } from "../session/store"

// ============================================================================
// 事件总线配置
// ============================================================================

/**
 * 事件总线配置（per-session 队列）。
 *
 * 容量策略：`Queue.dropping` —— 队列满时新事件被静默丢弃，
 * 保护 AgentLoop（生产者）不被慢消费者阻塞。
 */
export interface EventBusConfig {
  /** 队列容量。默认 256，与 OpenCode 上游一致。 */
  readonly capacity?: number
}

/** 默认容量（与 OpenCode AgentLoop/Session V2 一致）。 */
export const DEFAULT_EVENT_BUS_CAPACITY = 256

// ============================================================================
// 事件包（Envelope）
// ============================================================================

/**
 * 事件总线中传输的事件包。
 *
 * 在原 AgentEvent 之上附加：
 * - sessionId：标识事件所属会话（多会话共享同一 bus 时用于过滤）
 * - seq：事件序号（per-session 单调递增，便于消费者去重/排序）
 * - emittedAt：发射时间戳（ms）
 */
export interface AgentEventEnvelope {
  readonly sessionId: SessionId
  readonly seq: number
  readonly emittedAt: number
  readonly event: AgentEvent
}

// ============================================================================
// AgentEventBus Service（Context.Tag 模式）
// ============================================================================

/**
 * AgentEventBus 服务接口。
 *
 * 生命周期：
 * 1. `register(sessionId, config?)`：为 session 创建独立 dropping 队列
 * 2. `publish(sessionId, event)`：AgentLoop 在 emit 事件时同步发布到队列
 * 3. `subscribe(sessionId, until)`：Session 消费者订阅事件流，until 信号触发优雅关闭
 * 4. `shutdown(sessionId)`：关闭并释放队列资源
 *
 * 解耦保证：
 * - publish 不依赖消费者在线（队列在则入队，队列满则丢弃，队列关则静默）
 * - subscribe 不依赖生产者在线（队列关则流终止）
 */
export interface AgentEventBusInterface {
  /** 为 session 注册一个独立 dropping 队列。重复注册返回已有队列。 */
  readonly register: (
    sessionId: SessionId,
    config?: EventBusConfig,
  ) => Effect.Effect<Queue.Queue<AgentEventEnvelope>>

  /**
   * 发布事件到指定 session 的队列。
   *
   * 解耦语义：
   * - 队列未注册 / 已关闭：静默成功（生产者无感知）
   * - 队列满：dropping 策略丢弃新事件，publish 仍成功
   * - publish 不阻塞 AgentLoop 主流程
   */
  readonly publish: (sessionId: SessionId, event: AgentEvent) => Effect.Effect<void>

  /**
   * 订阅指定 session 的事件流。
   *
   * 优雅关闭：
   * - `until` 谓词对每个元素求值, 返回 true 时发出该元素并终止流 (inclusive)
   * - 队列被 shutdown 时 Stream.fromQueue 自然结束
   * - 二者任一先发生即关闭，保证资源释放
   *
   * @param until 元素级终止谓词 (如检测 turn_end 事件, 或外部取消信号)
   */
  readonly subscribe: (
    sessionId: SessionId,
    until: (env: AgentEventEnvelope) => Effect.Effect<boolean>,
  ) => Effect.Effect<Stream.Stream<AgentEventEnvelope>>

  /** 关闭并释放指定 session 的队列。重复关闭静默成功。 */
  readonly shutdown: (sessionId: SessionId) => Effect.Effect<void>

  /** 关闭所有已注册队列（用于 Layer 卸载时清理）。 */
  readonly shutdownAll: () => Effect.Effect<void>
}

/** AgentEventBus — Context.Tag Service（全盘 Effect-TS）。 */
export class AgentEventBus extends Context.Tag("AgentEventBus")<
  AgentEventBus,
  AgentEventBusInterface
>() {}

// ============================================================================
// 内部状态：per-session 队列注册表
// ============================================================================

interface BusState {
  /** sessionId → 队列 + per-session seq 计数器。 */
  readonly queues: Map<string, {
    readonly queue: Queue.Queue<AgentEventEnvelope>
    seqCounter: number
  }>
}

// ============================================================================
// makeAgentEventBus — 事件总线工厂（消除 Live/TestLive 重复）
// ============================================================================

function makeAgentEventBus(registerFinalizer: boolean) {
  return Effect.gen(function* () {
    const state = yield* Ref.make<BusState>({ queues: new Map() })

    if (registerFinalizer) {
      yield* Effect.addFinalizer(() =>
        Ref.get(state).pipe(
          Effect.flatMap((s) =>
            Effect.forEach(
              Array.from(s.queues.values()),
              (entry) => Queue.shutdown(entry.queue),
              { concurrency: "unbounded" },
            ),
          ),
          Effect.catchAllCause((cause) =>
            Effect.logWarning("[EventBus] finalizer queue shutdown failed", { cause }).pipe(
              Effect.andThen(Effect.void),
            ),
          ),
        ),
      )
    }

    const lookup = (sessionId: SessionId) =>
      Ref.modify(state, (s): [Queue.Queue<AgentEventEnvelope> | undefined, BusState] => {
        return [s.queues.get(sessionId as string)?.queue, s]
      })

    const register = Effect.fn("AgentEventBus.register")(
      function* (sessionId: SessionId, config?: EventBusConfig) {
        const existing = yield* lookup(sessionId)
        if (existing !== undefined) return existing

        const capacity = config?.capacity ?? DEFAULT_EVENT_BUS_CAPACITY
        const queue = yield* Queue.dropping<AgentEventEnvelope>(capacity)

        yield* Ref.update(state, (s) => {
          const queues = new Map(s.queues)
          queues.set(sessionId as string, { queue, seqCounter: 0 })
          return { ...s, queues }
        })

        return queue
      },
    )

    const publish = Effect.fn("AgentEventBus.publish")(
      function* (sessionId: SessionId, event: AgentEvent) {
        const entry = yield* Ref.modify(
          state,
          (s): [
            { queue: Queue.Queue<AgentEventEnvelope>; seq: number } | undefined,
            BusState,
          ] => {
            const existing = s.queues.get(sessionId as string)
            if (!existing) return [undefined, s]
            const seq = existing.seqCounter + 1
            const queues = new Map(s.queues)
            queues.set(sessionId as string, { ...existing, seqCounter: seq })
            return [{ queue: existing.queue, seq }, { ...s, queues }]
          },
        )

        if (!entry) return

        const envelope: AgentEventEnvelope = {
          sessionId,
          seq: entry.seq,
          emittedAt: Date.now(),
          event,
        }

        yield* Queue.offer(entry.queue, envelope).pipe(
          Effect.catchAllCause((cause) =>
            Effect.logWarning("[EventBus] publish offer failed", { cause }),
          ),
        )
      },
    )

    const subscribe = Effect.fn("AgentEventBus.subscribe")(
      function* (sessionId: SessionId, until: (env: AgentEventEnvelope) => Effect.Effect<boolean>) {
        const queue = yield* lookup(sessionId)
        if (queue === undefined) {
          return Stream.empty as Stream.Stream<AgentEventEnvelope>
        }
        return Stream.fromQueue(queue).pipe(
          Stream.takeUntilEffect(until),
        ) as Stream.Stream<AgentEventEnvelope>
      },
    )

    const shutdown = Effect.fn("AgentEventBus.shutdown")(
      function* (sessionId: SessionId) {
        const entry = yield* Ref.modify(
          state,
          (s): [Queue.Queue<AgentEventEnvelope> | undefined, BusState] => {
            const existing = s.queues.get(sessionId as string)
            if (!existing) return [undefined, s]
            const queues = new Map(s.queues)
            queues.delete(sessionId as string)
            return [existing.queue, { ...s, queues }]
          },
        )
        if (entry) {
          yield* Queue.shutdown(entry).pipe(
            Effect.catchAllCause((cause) =>
              Effect.logWarning("[EventBus] shutdown queue failed", { cause }).pipe(
                Effect.andThen(Effect.void),
              ),
            ),
          )
        }
      },
    )

    const shutdownAll = Effect.fn("AgentEventBus.shutdownAll")(
      function* () {
        const entries = yield* Ref.modify(
          state,
          (s): [Array<Queue.Queue<AgentEventEnvelope>>, BusState] => {
            const qs = Array.from(s.queues.values()).map((e) => e.queue)
            return [qs, { queues: new Map() }]
          },
        )
        yield* Effect.forEach(
          entries,
          (q) =>
            Queue.shutdown(q).pipe(
              Effect.catchAllCause((cause) =>
                Effect.logWarning("[EventBus] shutdownAll queue failed", { cause }).pipe(
                  Effect.andThen(Effect.void),
                ),
              ),
            ),
          { concurrency: "unbounded" },
        )
      },
    )

    return AgentEventBus.of({ register, publish, subscribe, shutdown, shutdownAll })
  })
}

/**
 * AgentEventBusLive — 使用 `Queue.dropping` 实现的事件总线（生产用，含 finalizer）。
 *
 * 关键 Effect-TS 范式：
 * - `Queue.dropping(capacity)`：满则丢弃策略（背压控制）
 * - `Stream.fromQueue(queue)`：队列转流
 * - `Stream.takeUntil(effect)`：until 信号为 true 时优雅关闭流
 * - `Queue.shutdown`：显式关闭队列，触发 Stream 自然终止
 * - `Layer.scoped + Effect.addFinalizer`：Layer 卸载时自动清理所有队列
 */
export const AgentEventBusLive = Layer.scoped(AgentEventBus, makeAgentEventBus(true))

// ============================================================================
// Session 消费者辅助：通过事件总线订阅 AgentLoop 事件流
// ============================================================================

/**
 * Session 端消费者：订阅指定 session 的 AgentLoop 事件流。
 *
 * 用途：Session 通过此函数订阅 AgentLoop 生产的事件，
 * 实现 AgentLoop（生产者）↔ Session（消费者）解耦（ 修复 #16）。
 *
 * 优雅关闭：
 * - `until` 谓词返回 true 时发出该元素并终止流 (如检测 turn_end 事件)
 * - AgentEventBus.shutdown(sessionId) 时 Stream.fromQueue 自然结束
 *
 * @param sessionId 目标会话 ID
 * @param until     元素级终止谓词 (如 env.event.type === "turn_end")
 * @returns 事件流（AgentEventEnvelope），消费者通过 Stream.runForEach 消费
 *
 * @example
 * ```ts
 * const stream = yield* subscribeSessionEvents(sessionId, (env) =>
 *   Effect.succeed(env.event.type === "turn_end"),
 * )
 * yield* stream.pipe(
 *   Stream.runForEach((env) =>
 *     Effect.logInfo(`[event-bus] seq=${env.seq} type=${env.event.type}`),
 *   ),
 * )
 * ```
 */
export function subscribeSessionEvents(
  sessionId: SessionId,
  until: (env: AgentEventEnvelope) => Effect.Effect<boolean>,
): Effect.Effect<Stream.Stream<AgentEventEnvelope>, never, AgentEventBus> {
  return Effect.gen(function* () {
    const bus = yield* AgentEventBus
    return yield* bus.subscribe(sessionId, until)
  })
}

/**
 * Session 端消费者：批量收集指定 session 的事件流（用于测试与同步消费场景）。
 *
 * 与 `subscribeSessionEvents` 的区别：
 * - 此函数主动 runDrain 流并返回所有事件包数组（同步消费）
 * - `subscribeSessionEvents` 返回 Stream（异步消费，可与其他 Stream 组合）
 *
 * @param sessionId 目标会话 ID
 * @param until     元素级终止谓词
 * @returns 事件包数组（按 seq 升序）
 */
export function collectSessionEvents(
  sessionId: SessionId,
  until: (env: AgentEventEnvelope) => Effect.Effect<boolean>,
): Effect.Effect<AgentEventEnvelope[], never, AgentEventBus> {
  return Effect.gen(function* () {
    const stream = yield* subscribeSessionEvents(sessionId, until)
    const acc: AgentEventEnvelope[] = []
    yield* stream.pipe(
      Stream.runForEach((env) =>
        Effect.sync(() => {
          acc.push(env)
        }),
      ),
    )
    return acc
  })
}
// ============================================================================

/**
 * AgentEventBusTestLive — 测试用 in-memory 实现（无 finalizer）。
 *
 * 与 Live 版本共享同一工厂函数，仅跳过 addFinalizer 注册，
 * 便于测试中显式控制 shutdown 时机与 Layer 复用。
 */
export const AgentEventBusTestLive = Layer.effect(AgentEventBus, makeAgentEventBus(false))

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
import { Context, Duration, Effect, Layer, Queue, Ref, Schema, Stream } from 'effect';
import { type AgentEvent, isCriticalEvent } from './types';
import type { SessionId } from '../session/store';

// ============================================================================
// 事件总线配置
// ============================================================================

/**
 * 事件总线配置（per-session 队列）。
 *
 * 容量策略（P0-A 分级）：
 * - best-effort 队列：`Queue.dropping` —— 队列满时新事件被静默丢弃 + 计数 + 告警，
 *   保护 AgentLoop（生产者）不被慢消费者阻塞。仅用于 text_delta/thinking_delta。
 * - critical 队列：`Queue.bounded` —— 队列满时产生背压（生产者挂起），
 *   30s 超时后 fail effect，保证关键事件不丢失。用于 turn_end/error/goal_achieved/tool_call/tool_result/usage。
 */
export interface EventBusConfig {
  /** best-effort 队列容量。默认 512。critical 队列容量固定（见 DEFAULT_CRITICAL_QUEUE_CAPACITY）。 */
  readonly capacity?: number;
  /**
   * `publish` critical 路径背压超时毫秒数：critical 队列满时生产者最多等待此时长，
   * 超时后 fail with EventBusError。默认 30000（30s）。
   *
   * 可在测试中配置为较小值（如 50ms）以避免实等 30s；同时避免 TestClock 与
   * Effect.timeout + Queue.offer（bounded full）交互触发的 "Not a valid effect: undefined" 缺陷。
   */
  readonly criticalOfferTimeoutMs?: number;
}

/** best-effort 队列默认容量（流式文本片段，dropping 策略）。 */
export const DEFAULT_EVENT_BUS_CAPACITY = 512;

/** critical 队列容量（生命周期/状态机关键事件，bounded 背压策略）。 */
export const DEFAULT_CRITICAL_QUEUE_CAPACITY = 64;

/** `publish` critical 路径背压超时默认毫秒数：队列满时生产者最多等待 30s，超时后 fail。 */
export const DEFAULT_CRITICAL_OFFER_TIMEOUT_MS = 30_000;

// ============================================================================
// 错误类型（P0-A）
// ============================================================================

/**
 * EventBus 错误。
 *
 * 用于 `publish` critical 路径背压超时（critical 队列满 30s 仍无消费者拉取）等
 * 关键事件投递失败场景。caller 可 catch 此错误以避免阻断主流程。
 */
export class EventBusError extends Schema.TaggedError<EventBusError>()('EventBusError', {
  message: Schema.String,
}) {}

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
  readonly sessionId: SessionId;
  readonly seq: number;
  readonly emittedAt: number;
  readonly event: AgentEvent;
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
  ) => Effect.Effect<Queue.Queue<AgentEventEnvelope>>;

  /**
   * 发布事件到指定 session 的队列（P0-A 内部按 event._tag 路由，不暴露 publishCritical）。
   *
   * 内部路由：
   * - critical 事件（turn_end / error / goal_achieved / tool_call / tool_result / usage）→ critical 队列（bounded 64 背压）
   * - best-effort 事件（text_delta / thinking_delta）→ best-effort 队列（dropping 512）
   *
   * 解耦语义：
   * - 队列未注册 / 已关闭：静默成功（生产者无感知）
   * - best-effort 队列满：dropping 策略丢弃新事件，publish 仍成功，drop 计数 +1 + logWarning
   * - critical 队列满（bounded 64）：产生背压，生产者挂起等待消费者拉取；
   *   等待超过 {@link DEFAULT_CRITICAL_OFFER_TIMEOUT_MS}（30s，可经 EventBusConfig.criticalOfferTimeoutMs 配置）
   *   fail with `EventBusError`。caller 应 catch 此错误以避免阻断主流程（通常记录告警后继续）。
   */
  readonly publish: (
    sessionId: SessionId,
    event: AgentEvent,
  ) => Effect.Effect<void, EventBusError>;

  /**
   * 查询指定 session 的 best-effort 事件累计丢弃数（P0-A 可观测性）。
   *
   * `shutdown(sessionId)` 后该 session 计数清零。
   */
  readonly getDropCount: (sessionId: SessionId) => Effect.Effect<number, never>;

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
  ) => Effect.Effect<Stream.Stream<AgentEventEnvelope>>;

  /** 关闭并释放指定 session 的队列。重复关闭静默成功。 */
  readonly shutdown: (sessionId: SessionId) => Effect.Effect<void>;

  /** 关闭所有已注册队列（用于 Layer 卸载时清理）。 */
  readonly shutdownAll: () => Effect.Effect<void>;
}

/** AgentEventBus — Context.Tag Service（全盘 Effect-TS）。 */
export class AgentEventBus extends Context.Tag('AgentEventBus')<
  AgentEventBus,
  AgentEventBusInterface
>() {}

// ============================================================================
// 内部状态：per-session 队列注册表
// ============================================================================

interface BusState {
  /** sessionId → 双队列（critical + best-effort）+ per-session seq 计数器。 */
  readonly queues: Map<string, SessionQueues>;
}

/** per-session 队列集合：critical（bounded 背压）+ best-effort（dropping）。 */
interface SessionQueues {
  readonly criticalQueue: Queue.Queue<AgentEventEnvelope>;
  readonly bestEffortQueue: Queue.Queue<AgentEventEnvelope>;
  /** publish critical 路径背压超时（ms），来自 EventBusConfig.criticalOfferTimeoutMs。 */
  readonly criticalOfferTimeoutMs: number;
  seqCounter: number;
}

// ============================================================================
// makeAgentEventBus — 事件总线工厂（消除 Live/TestLive 重复）
// ============================================================================

function makeAgentEventBus(registerFinalizer: boolean) {
  return Effect.gen(function* () {
    const state = yield* Ref.make<BusState>({ queues: new Map() });
    /** per-session best-effort 丢弃计数（P0-A 可观测性）。 */
    const dropCounters = yield* Ref.make<Map<string, number>>(new Map());

    if (registerFinalizer) {
      yield* Effect.addFinalizer(() =>
        Ref.get(state).pipe(
          Effect.flatMap((s) =>
            Effect.forEach(
              Array.from(s.queues.values()),
              (entry) =>
                Effect.all([
                  Queue.shutdown(entry.criticalQueue),
                  Queue.shutdown(entry.bestEffortQueue),
                ]),
              { concurrency: 'unbounded' },
            ),
          ),
          Effect.catchAllCause((cause) =>
            Effect.logWarning('[EventBus] finalizer queue shutdown failed', { cause }).pipe(
              Effect.andThen(Effect.void),
            ),
          ),
        ),
      );
    }

    /** 原子读取某 session 的双队列集合（不修改 state）。 */
    const lookupEntry = (sessionId: SessionId) =>
      Ref.modify(state, (s): [SessionQueues | undefined, BusState] => [
        s.queues.get(sessionId as string),
        s,
      ]);

    const register = Effect.fn('AgentEventBus.register')(function* (
      sessionId: SessionId,
      config?: EventBusConfig,
    ) {
      const existing = yield* lookupEntry(sessionId);
      if (existing !== undefined) return existing.bestEffortQueue;

      const bestEffortCapacity = config?.capacity ?? DEFAULT_EVENT_BUS_CAPACITY;
      const criticalOfferTimeoutMs =
        config?.criticalOfferTimeoutMs ?? DEFAULT_CRITICAL_OFFER_TIMEOUT_MS;
      // critical 队列：bounded 背压（满则挂起生产者，不丢弃）
      const criticalQueue = yield* Queue.bounded<AgentEventEnvelope>(
        DEFAULT_CRITICAL_QUEUE_CAPACITY,
      );
      // best-effort 队列：dropping（满则丢弃 + 计数）
      const bestEffortQueue = yield* Queue.dropping<AgentEventEnvelope>(bestEffortCapacity);

      yield* Ref.update(state, (s) => {
        const queues = new Map(s.queues);
        queues.set(sessionId as string, {
          criticalQueue,
          bestEffortQueue,
          criticalOfferTimeoutMs,
          seqCounter: 0,
        });
        return { ...s, queues };
      });

      // 向后兼容：register 返回 best-effort 队列（现有测试用 Queue.size 校验 dropping 语义）
      return bestEffortQueue;
    });

    // P0-A: publish 内部按 event._tag 路由（不暴露 publishCritical，保持接口兼容）。
    //   - critical 事件 → criticalQueue（bounded 64 背压，满则挂起，超时 → EventBusError）
    //   - best-effort 事件 → bestEffortQueue（dropping 512，满则丢弃 + 计数 + logWarning）
    //
    // 关键设计：仅在 critical 队列可能满时才附加 Effect.timeout，避免对每次非阻塞 offer
    // 都在 TestClock 上注册 sleep 事件。TestClock.sleep 在中断时不清理
    // data.sleeps 条目（Effect 3.22 已知缺陷），大量 abandoned deferred 会导致
    // TestClock.adjust 时 "Not a valid effect: undefined"。
    // 通过 Queue.size 预检：非满时直接 offer（无 timeout 开销、无 TestClock 污染），
    // 满时才走 timeout 背压路径。极端竞态下（size 检查后队列被填满）offer 仍会
    // 阻塞，但下一轮调用会进入 timeout 分支，不会永久卡死。
    //
    // 超时时长通过 EventBusConfig.criticalOfferTimeoutMs 配置（默认 30s），测试中
    // 可设为小值（如 50ms）+ 真实时钟，规避 TestClock + Effect.timeout + Queue.offer
    // （bounded full）交互触发的 "Not a valid effect: undefined" 缺陷。
    const publish = Effect.fn('AgentEventBus.publish')(function* (
      sessionId: SessionId,
      event: AgentEvent,
    ) {
      const entry = yield* Ref.modify(
        state,
        (s): [
          {
            criticalQueue: Queue.Queue<AgentEventEnvelope>;
            bestEffortQueue: Queue.Queue<AgentEventEnvelope>;
            seq: number;
            timeoutMs: number;
          } | undefined,
          BusState,
        ] => {
          const existing = s.queues.get(sessionId as string);
          if (!existing) return [undefined, s];
          const seq = existing.seqCounter + 1;
          const queues = new Map(s.queues);
          queues.set(sessionId as string, { ...existing, seqCounter: seq });
          return [
            {
              criticalQueue: existing.criticalQueue,
              bestEffortQueue: existing.bestEffortQueue,
              seq,
              timeoutMs: existing.criticalOfferTimeoutMs,
            },
            { ...s, queues },
          ];
        },
      );

      // 队列未注册 / 已关闭：静默成功（生产者无感知）
      if (!entry) return;

      const envelope: AgentEventEnvelope = {
        sessionId,
        seq: entry.seq,
        emittedAt: Date.now(),
        event,
      };

      if (isCriticalEvent(event)) {
        // critical 路径：bounded 64 背压，满则挂起，超时 → EventBusError
        // 预检队列容量：非满时直接 offer，避免无谓的 timeout sleep 注册
        const size = yield* Queue.size(entry.criticalQueue);
        if (size < DEFAULT_CRITICAL_QUEUE_CAPACITY) {
          yield* Queue.offer(entry.criticalQueue, envelope);
          return;
        }
        // bounded 队列满：挂起（背压）；超时 → TimeoutException → 转 EventBusError
        const timeoutMs = entry.timeoutMs;
        yield* Queue.offer(entry.criticalQueue, envelope).pipe(
          Effect.timeout(Duration.millis(timeoutMs)),
          Effect.catchTag('TimeoutException', () =>
            Effect.fail(
              new EventBusError({
                message: `publish(critical) timed out after ${timeoutMs}ms (critical queue full, sessionId=${sessionId as string})`,
              }),
            ),
          ),
          Effect.asVoid,
        );
        return;
      }

      // best-effort 路径：dropping 队列，满则返回 false（丢弃）；closed 也返回 false（已被 catchAllCause 兜底）
      const offered = yield* Queue.offer(entry.bestEffortQueue, envelope).pipe(
        Effect.catchAllCause((cause) =>
          Effect.logWarning('[EventBus] publish offer failed', { cause }).pipe(
            Effect.as<boolean>(false),
          ),
        ),
      );
      if (offered === false) {
        const sidStr = sessionId as string;
        yield* Ref.update(dropCounters, (m) => {
          const next = new Map(m);
          next.set(sidStr, (next.get(sidStr) ?? 0) + 1);
          return next;
        });
        yield* Effect.logWarning('[EventBus] dropping event', {
          sessionId,
          eventTag: event.type,
        });
      }
    });

    const subscribe = Effect.fn('AgentEventBus.subscribe')(function* (
      sessionId: SessionId,
      until: (env: AgentEventEnvelope) => Effect.Effect<boolean>,
    ) {
      const entry = yield* lookupEntry(sessionId);
      if (entry === undefined) {
        return Stream.empty as Stream.Stream<AgentEventEnvelope>;
      }
      // 同时消费 critical + best-effort 两个队列（P0-A 双队列）
      const criticalStream = Stream.fromQueue(entry.criticalQueue);
      const bestEffortStream = Stream.fromQueue(entry.bestEffortQueue);
      return criticalStream.pipe(
        Stream.merge(bestEffortStream),
        Stream.takeUntilEffect(until),
      ) as Stream.Stream<AgentEventEnvelope>;
    });

    const shutdown = Effect.fn('AgentEventBus.shutdown')(function* (sessionId: SessionId) {
      const sidStr = sessionId as string;
      const entry = yield* Ref.modify(
        state,
        (s): [SessionQueues | undefined, BusState] => {
          const existing = s.queues.get(sidStr);
          if (!existing) return [undefined, s];
          const queues = new Map(s.queues);
          queues.delete(sidStr);
          return [existing, { ...s, queues }];
        },
      );
      if (entry) {
        yield* Queue.shutdown(entry.criticalQueue).pipe(
          Effect.catchAllCause((cause) =>
            Effect.logWarning('[EventBus] shutdown criticalQueue failed', { cause }).pipe(
              Effect.andThen(Effect.void),
            ),
          ),
        );
        yield* Queue.shutdown(entry.bestEffortQueue).pipe(
          Effect.catchAllCause((cause) =>
            Effect.logWarning('[EventBus] shutdown bestEffortQueue failed', { cause }).pipe(
              Effect.andThen(Effect.void),
            ),
          ),
        );
      }
      // 清零该 session 的 drop 计数（P0-A：shutdown 后计数归零）
      yield* Ref.update(dropCounters, (m) => {
        if (!m.has(sidStr)) return m;
        const next = new Map(m);
        next.delete(sidStr);
        return next;
      });
    });

    const shutdownAll = Effect.fn('AgentEventBus.shutdownAll')(function* () {
      const entries = yield* Ref.modify(
        state,
        (s): [Array<SessionQueues>, BusState] => {
          return [Array.from(s.queues.values()), { queues: new Map() }];
        },
      );
      yield* Effect.forEach(
        entries,
        (e) =>
          Effect.all([Queue.shutdown(e.criticalQueue), Queue.shutdown(e.bestEffortQueue)]).pipe(
            Effect.catchAllCause((cause) =>
              Effect.logWarning('[EventBus] shutdownAll queue failed', { cause }).pipe(
                Effect.andThen(Effect.void),
              ),
            ),
          ),
        { concurrency: 'unbounded' },
      );
      // 清零所有 drop 计数
      yield* Ref.set(dropCounters, new Map());
    });

    const getDropCount = Effect.fn('AgentEventBus.getDropCount')(function* (sessionId: SessionId) {
      const map = yield* Ref.get(dropCounters);
      return map.get(sessionId as string) ?? 0;
    });

    return AgentEventBus.of({
      register,
      publish,
      subscribe,
      shutdown,
      shutdownAll,
      getDropCount,
    });
  });
}

/**
 * AgentEventBusLive — 双队列事件总线（生产用，含 finalizer）。
 *
 * 关键 Effect-TS 范式（P0-A 分级）：
 * - `Queue.bounded(64)` critical 队列：满则背压（挂起生产者），30s 超时 fail，保证关键事件不丢失
 * - `Queue.dropping(512)` best-effort 队列：满则丢弃 + 计数 + logWarning，保护生产者不阻塞
 * - `Stream.fromQueue` + `Stream.merge`：双队列合并为单一事件流供消费者订阅
 * - `Stream.takeUntilEffect`：until 信号为 true 时优雅关闭流
 * - `Queue.shutdown`：显式关闭队列，触发 Stream 自然终止
 * - `Layer.scoped + Effect.addFinalizer`：Layer 卸载时自动清理所有队列
 */
export const AgentEventBusLive = Layer.scoped(AgentEventBus, makeAgentEventBus(true));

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
    const bus = yield* AgentEventBus;
    return yield* bus.subscribe(sessionId, until);
  });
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
    const stream = yield* subscribeSessionEvents(sessionId, until);
    const acc: AgentEventEnvelope[] = [];
    yield* stream.pipe(
      Stream.runForEach((env) =>
        Effect.sync(() => {
          acc.push(env);
        }),
      ),
    );
    return acc;
  });
}
// ============================================================================

/**
 * AgentEventBusTestLive — 测试用 in-memory 实现（无 finalizer）。
 *
 * 与 Live 版本共享同一工厂函数，仅跳过 addFinalizer 注册，
 * 便于测试中显式控制 shutdown 时机与 Layer 复用。
 */
export const AgentEventBusTestLive = Layer.effect(AgentEventBus, makeAgentEventBus(false));

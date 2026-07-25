// AgentEventBus 单元测试
//
// 验证:
// 1. Queue.dropping 事件总线基础语义 (register/publish/subscribe/shutdown)
// 2. dropping 容量策略 (满则丢弃, 不阻塞生产者)
// 3. Stream.takeUntilEffect 优雅关闭 (until 信号触发)
// 4. AgentLoop ↔ Session 通过事件总线解耦 (集成测试)
// 5. AgentEventBus 缺失时向后兼容 (向后兼容旧测试场景)
// 6. addFinalizer 资源清理 (Layer 卸载自动 shutdownAll)
// 7. per-session 队列隔离 (多会话并发不互扰)
//
// 测试模式说明:
// - 事件传递: 用 `until = Effect.sync(() => events.length >= N)` 终止流,
//   不在 produce 中调用 bus.shutdown (避免 shutdown 后 Stream.fromQueue
//   立即返回 none 导致已缓冲事件丢失的竞态)
// - shutdown 语义: 用 Effect.fork + Effect.sleep 确保 consume 已阻塞在
//   queue.take 后再 shutdown
// - dropping 策略: 直接检查 Queue.size, 不经流消费

import { describe, it, expect } from 'bun:test';
import { Effect, Fiber, Layer, Queue, Ref, Stream } from 'effect';
import { makeDrizzleDbLive } from '../../database';
import {
  AgentEventBus,
  AgentEventBusLive,
  AgentEventBusTestLive,
  DEFAULT_EVENT_BUS_CAPACITY,
  subscribeSessionEvents,
  collectSessionEvents,
  type AgentEventEnvelope,
} from '../event-bus';
import { AgentEvent as Ev, type ProviderResponse, type ToolCall } from '../types';
import {
  AgentLoopService,
  makeAgentLoopLive,
  type Provider,
  type ToolRegistry,
  type ToolDefinition,
} from '../loop';
import { SessionStore, SessionStoreTestLive, makeSessionId, type SessionId } from '../../session';
import type { AgentEvent } from '../types';
import type { ToolResult } from '../../tool-framework';

// ============================================================================
// 测试辅助：Mock Provider 与 ToolRegistry (与 loop.test.ts 同模式)
// ============================================================================

function makeMockProvider(responses: ProviderResponse[]): Provider {
  let idx = 0;
  return {
    stream: () =>
      Effect.gen(function* () {
        if (idx >= responses.length) {
          idx = responses.length - 1;
        }
        const response = responses[idx++] ?? responses[responses.length - 1];
        const events: AgentEvent[] = [];
        if (response.text) events.push(Ev.textDelta(response.text));
        if (response.thinking) events.push(Ev.thinkingDelta(response.thinking));
        for (const tc of response.toolCalls) events.push(Ev.toolCall(tc.name, tc.arguments));
        events.push(Ev.usage(response.usage.inputTokens, response.usage.outputTokens));
        return Stream.fromIterable(events);
      }),
    formatAssistantMessage: (text, toolCalls) =>
      JSON.stringify({ role: 'assistant', text, toolCalls }),
  };
}

function resp(text: string, toolCalls: ToolCall[] = []): ProviderResponse {
  return {
    text,
    thinking: '',
    toolCalls,
    stopReason: 'stop',
    usage: { inputTokens: 10, outputTokens: 20 },
  };
}

function makeMockToolRegistry(toolNames: string[]): ToolRegistry {
  const defs: Record<string, ToolDefinition> = {};
  for (const name of toolNames) {
    defs[name] = {
      name,
      description: `mock ${name}`,
      execute: () =>
        Effect.succeed({
          output: `result of ${name}`,
          isError: false,
        } as ToolResult),
    };
  }
  return {
    get: (n) => defs[n],
    list: () => Object.values(defs),
    filterByPolicy: () => Object.values(defs),
    formatToolsForLLM: () =>
      Object.values(defs).map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: { type: 'object', properties: {} },
      })),
  };
}

// ============================================================================
// Tests: AgentEventBus 基础语义
// ============================================================================


describe('AgentEventBus: 基础语义 (Queue.dropping + Stream.takeUntilEffect)', () => {
  it('register + publish + subscribe: 事件包正确传递', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-basic-1');

      yield* bus.register(sid);

      // until 基于 events.length: 谓词在元素处理前求值, 用 N-1 确保第 N 个元素后终止
      // (takeUntilEffect 检查谓词 → 若 true 则发出当前元素并停止)
      const events: AgentEventEnvelope[] = [];
      const targetCount = 3;
      const until = () => Effect.sync(() => events.length >= targetCount - 1);
      const stream = yield* bus.subscribe(sid, until);

      const consume = stream.pipe(
        Stream.runForEach((env) =>
          Effect.sync(() => {
            events.push(env);
          }),
        ),
      );
      const produce = Effect.gen(function* () {
        yield* bus.publish(sid, Ev.textDelta('hello'));
        yield* bus.publish(sid, Ev.usage(10, 20));
        yield* bus.publish(sid, Ev.turnEnd());
      });

      // 并发: 消费者 (until 收到 3 个后自终止) + 生产者
      yield* Effect.all([consume, produce], { concurrency: 'unbounded' });

      // P0-3 重构后事件经双队列（critical bounded + best-effort dropping）合并，
      // Stream.merge 消费顺序非确定；按 seq（发布顺序）排序后再断言
      events.sort((a, b) => a.seq - b.seq);
      expect(events.length).toBe(3);
      expect(events[0].event.type).toBe('text_delta');
      expect(events[1].event.type).toBe('usage');
      expect(events[2].event.type).toBe('turn_end');
      // envelope 元数据
      expect(events[0].sessionId).toBe(sid);
      expect(events[0].seq).toBe(1);
      expect(events[1].seq).toBe(2);
      expect(events[2].seq).toBe(3);
      expect(events[0].emittedAt).toBeGreaterThan(0);

      // 清理
      yield* bus.shutdown(sid);
    });

    await Effect.runPromise(
      Effect.provide(program, AgentEventBusTestLive) as unknown as Effect.Effect<void>,
    );
  });

  it('Queue.dropping: 队列满时新事件被丢弃 (直接检查 Queue.size)', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-dropping-1');

      // 容量=2 的 dropping 队列, 无消费者
      const queue = yield* bus.register(sid, { capacity: 2 });

      // 发布 5 个事件, 无消费者拉取 → 队列满后新事件被丢弃
      for (let i = 0; i < 5; i++) {
        yield* bus.publish(sid, Ev.textDelta(`msg-${i}`));
      }

      // dropping 策略: 队列大小不超过容量 2
      const size = yield* Queue.size(queue);
      expect(size).toBeLessThanOrEqual(2);

      yield* bus.shutdown(sid);
    });

    await Effect.runPromise(
      Effect.provide(program, AgentEventBusTestLive) as unknown as Effect.Effect<void>,
    );
  });

  it('Stream.takeUntilEffect: until 信号为 true 时优雅关闭流', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-takeuntil-1');

      yield* bus.register(sid);

      // 先发布 2 个事件到队列 (takeUntilEffect 谓词在元素被拉取后求值,
      // 需要至少 1 个元素才能触发 until=true 终止)
      yield* bus.publish(sid, Ev.textDelta('first'));
      yield* bus.publish(sid, Ev.textDelta('second'));

      // until 立即返回 true: 第一个元素被发出后流立即终止 (inclusive 语义)
      const stream = yield* bus.subscribe(sid, () => Effect.succeed(true));

      const events: AgentEventEnvelope[] = [];
      yield* stream.pipe(
        Stream.runForEach((env) =>
          Effect.sync(() => {
            events.push(env);
          }),
        ),
      );

      // takeUntil 语义: until=true 时, 第一个元素被发出 (inclusive) 后流终止
      // 因此只消费 1 个事件, 第二个事件不被消费
      expect(events.length).toBe(1);
      expect(events[0].event.type).toBe('text_delta');

      yield* bus.shutdown(sid);
    });

    await Effect.runPromise(
      Effect.provide(program, AgentEventBusTestLive) as unknown as Effect.Effect<void>,
    );
  });

  it('shutdown: 队列关闭后 Stream 自然结束', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-shutdown-1');

      yield* bus.register(sid);

      // until=false 永不主动终止, 靠 shutdown 关闭
      const stream = yield* bus.subscribe(sid, () => Effect.succeed(false));

      const events: AgentEventEnvelope[] = [];
      const consume = stream.pipe(
        Stream.runForEach((env) =>
          Effect.sync(() => {
            events.push(env);
          }),
        ),
      );

      // Fork 消费者 (开始拉取, 阻塞在空队列的 queue.take)
      const consumeFiber = yield* consume.pipe(Effect.fork);

      // 让消费者 fiber 启动并阻塞在 queue.take
      yield* Effect.sleep('50 millis');

      // 发布 1 个事件 (唤醒消费者处理)
      yield* bus.publish(sid, Ev.textDelta('a'));
      yield* Effect.sleep('50 millis'); // 让消费者处理事件并再次阻塞在 take

      // shutdown → Queue.shutdown → 唤醒阻塞的 take 返回 none → Stream 终止
      yield* bus.shutdown(sid);

      // 等待消费者 fiber 结束
      yield* Fiber.join(consumeFiber);

      expect(events.length).toBe(1);
      expect(events[0].event.type).toBe('text_delta');
    });

    await Effect.runPromise(
      Effect.provide(program, AgentEventBusTestLive) as unknown as Effect.Effect<void>,
    );
  });

  it('publish 到未注册 session: 静默成功 (解耦保证)', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-not-registered');

      // 未注册就 publish, 应静默成功
      const pubResult = yield* bus.publish(sid, Ev.textDelta('no-op'));
      expect(pubResult).toBeUndefined();
    });

    await Effect.runPromise(
      Effect.provide(program, AgentEventBusTestLive) as unknown as Effect.Effect<void>,
    );
  });

  it('subscribe 未注册 session: 返回空流 (解耦保证)', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-not-registered-2');

      const stream = yield* bus.subscribe(sid, () => Effect.succeed(false));
      const events: AgentEventEnvelope[] = [];
      yield* stream.pipe(
        Stream.runForEach((env) =>
          Effect.sync(() => {
            events.push(env);
          }),
        ),
      );

      expect(events.length).toBe(0);
    });

    await Effect.runPromise(
      Effect.provide(program, AgentEventBusTestLive) as unknown as Effect.Effect<void>,
    );
  });

  it('register 重复调用: 返回同一队列 (幂等)', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-idempotent-1');

      const q1 = yield* bus.register(sid);
      const q2 = yield* bus.register(sid);

      // 同一 session 重复 register 返回同一队列实例
      expect(q1).toBe(q2);

      yield* bus.shutdown(sid);
    });

    await Effect.runPromise(
      Effect.provide(program, AgentEventBusTestLive) as unknown as Effect.Effect<void>,
    );
  });

  it('per-session 队列隔离: 多会话并发不互扰', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid1 = makeSessionId('sess-iso-1');
      const sid2 = makeSessionId('sess-iso-2');

      yield* bus.register(sid1);
      yield* bus.register(sid2);

      const events1: AgentEventEnvelope[] = [];
      const events2: AgentEventEnvelope[] = [];
      const targetPerSession = 2;

      // 各自 until 基于 per-session 计数 (用 N-1: 谓词在元素处理前求值)
      const stream1 = yield* bus.subscribe(sid1, () =>
        Effect.sync(() => events1.length >= targetPerSession - 1),
      );
      const stream2 = yield* bus.subscribe(sid2, () =>
        Effect.sync(() => events2.length >= targetPerSession - 1),
      );

      const consume1 = stream1.pipe(
        Stream.runForEach((env) =>
          Effect.sync(() => {
            events1.push(env);
          }),
        ),
      );
      const consume2 = stream2.pipe(
        Stream.runForEach((env) =>
          Effect.sync(() => {
            events2.push(env);
          }),
        ),
      );

      const produce = Effect.gen(function* () {
        yield* bus.publish(sid1, Ev.textDelta('a1'));
        yield* bus.publish(sid1, Ev.textDelta('a2'));
        yield* bus.publish(sid2, Ev.textDelta('b1'));
        yield* bus.publish(sid2, Ev.textDelta('b2'));
      });

      // 并发: 两个消费者 + 生产者 (各自 until 收到 2 个后自终止)
      yield* Effect.all([consume1, consume2, produce], { concurrency: 'unbounded' });

      // 各自只收到自己的事件
      expect(events1.length).toBe(2);
      expect(events2.length).toBe(2);
      expect(events1.every((e) => e.sessionId === sid1)).toBe(true);
      expect(events2.every((e) => e.sessionId === sid2)).toBe(true);
      // sid1 seq 从 1 开始, sid2 seq 也从 1 开始 (per-session 独立计数)
      expect(events1[0].seq).toBe(1);
      expect(events2[0].seq).toBe(1);

      // 清理
      yield* bus.shutdown(sid1);
      yield* bus.shutdown(sid2);
    });

    await Effect.runPromise(
      Effect.provide(program, AgentEventBusTestLive) as unknown as Effect.Effect<void>,
    );
  });

  it('shutdownAll: 一次性关闭所有队列', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid1 = makeSessionId('sess-all-1');
      const sid2 = makeSessionId('sess-all-2');
      const sid3 = makeSessionId('sess-all-3');

      yield* bus.register(sid1);
      yield* bus.register(sid2);
      yield* bus.register(sid3);

      yield* bus.publish(sid1, Ev.textDelta('1'));
      yield* bus.publish(sid2, Ev.textDelta('2'));
      yield* bus.publish(sid3, Ev.textDelta('3'));

      // 全部关闭
      yield* bus.shutdownAll();

      // shutdownAll 后 publish 应静默成功 (队列已从注册表移除)
      const pubResult = yield* bus.publish(sid1, Ev.textDelta('no-op'));
      expect(pubResult).toBeUndefined();
    });

    await Effect.runPromise(
      Effect.provide(program, AgentEventBusTestLive) as unknown as Effect.Effect<void>,
    );
  });

  it('DEFAULT_EVENT_BUS_CAPACITY = 512 (P0-A: best-effort dropping 容量提升)', () => {
    expect(DEFAULT_EVENT_BUS_CAPACITY).toBe(512);
  });
});

// ============================================================================
// Tests: subscribeSessionEvents / collectSessionEvents 辅助函数
// ============================================================================


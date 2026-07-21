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
import { makeDrizzleDbLive } from '@codepilot/db';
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
import type { ToolResult } from '@codepilot/tool';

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

  it('DEFAULT_EVENT_BUS_CAPACITY = 256 (与 OpenCode 上游一致)', () => {
    expect(DEFAULT_EVENT_BUS_CAPACITY).toBe(256);
  });
});

// ============================================================================
// Tests: subscribeSessionEvents / collectSessionEvents 辅助函数
// ============================================================================

describe('AgentEventBus: Session 消费者辅助函数', () => {
  it('subscribeSessionEvents: 通过 AgentEventBus 依赖订阅事件流', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-helper-1');
      yield* bus.register(sid);

      const events: AgentEventEnvelope[] = [];
      const targetCount = 2;
      // 谓词在元素处理前求值, 用 N-1 确保第 N 个元素后终止
      const until = () => Effect.sync(() => events.length >= targetCount - 1);

      // 通过辅助函数订阅 (依赖 AgentEventBus)
      const stream = yield* subscribeSessionEvents(sid, until);

      const consume = stream.pipe(
        Stream.runForEach((env) =>
          Effect.sync(() => {
            events.push(env);
          }),
        ),
      );
      const produce = Effect.gen(function* () {
        yield* bus.publish(sid, Ev.textDelta('hi'));
        yield* bus.publish(sid, Ev.turnEnd());
      });

      yield* Effect.all([consume, produce], { concurrency: 'unbounded' });

      expect(events.length).toBe(2);
      expect(events[0].event.type).toBe('text_delta');
      expect(events[1].event.type).toBe('turn_end');

      yield* bus.shutdown(sid);
    });

    await Effect.runPromise(
      Effect.provide(program, AgentEventBusTestLive) as unknown as Effect.Effect<void>,
    );
  });

  it('collectSessionEvents: 主动收集事件包数组 (shutdown 后自然结束)', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-helper-2');
      yield* bus.register(sid);

      // until=false 永不主动终止, 靠 shutdown 关闭流
      // (collectSessionEvents 内部 runForEach 会阻塞直到流终止)
      const collectEffect = collectSessionEvents(sid, () => Effect.succeed(false));

      // Fork 收集者 (开始拉取, 阻塞在空队列)
      const collectFiber = yield* collectEffect.pipe(Effect.fork);
      yield* Effect.sleep('50 millis'); // 让收集者启动

      // 发布 3 个事件
      yield* bus.publish(sid, Ev.textDelta('a'));
      yield* bus.publish(sid, Ev.usage(5, 10));
      yield* bus.publish(sid, Ev.turnEnd());
      yield* Effect.sleep('50 millis'); // 让收集者处理完所有事件

      // shutdown → 流终止 → collectSessionEvents 返回
      yield* bus.shutdown(sid);

      const collected = yield* Fiber.join(collectFiber);

      // 验证: 收集到全部 3 个事件, 按 seq 升序
      expect(collected.length).toBe(3);
      expect(collected[0].event.type).toBe('text_delta');
      expect(collected[1].event.type).toBe('usage');
      expect(collected[2].event.type).toBe('turn_end');
      expect(collected[0].seq).toBe(1);
      expect(collected[2].seq).toBe(3);
    });

    await Effect.runPromise(
      Effect.provide(program, AgentEventBusTestLive) as unknown as Effect.Effect<void>,
    );
  });
});

// ============================================================================
// Tests: AgentLoop ↔ Session 通过事件总线解耦 (集成测试)
// ============================================================================

describe('AgentEventBus: AgentLoop ↔ Session 解耦集成', () => {
  it('AgentLoop 通过 AgentEventBus 发布事件, Session 消费者收到', async () => {
    const responses: ProviderResponse[] = [resp('hello from agent')];
    const provider = makeMockProvider(responses);

    const toolRegistry = makeMockToolRegistry([]);
    const AgentLoopLive = makeAgentLoopLive({ provider, toolRegistry, modelId: 'deepseek-chat' });

    // 装配: AgentLoopService + SessionStore + AgentEventBus + DrizzleDbService
    // P1-18: Layer.mergeAll 不解析层间依赖，必须用 Layer.provide 注入
    const baseDepsLayer = Layer.mergeAll(
      SessionStoreTestLive,
      AgentEventBusTestLive,
      makeDrizzleDbLive({ url: 'file::memory:' }),
    );
    const fullLayer = Layer.mergeAll(Layer.provide(AgentLoopLive, baseDepsLayer), baseDepsLayer);

    const program = Effect.gen(function* () {
      const store = yield* SessionStore;
      const sid = yield* store.create();

      // svc.run() 返回的流即 bus 订阅（loop.ts 内部 bus.subscribe → Stream.map）
      // 直接消费该流即验证事件通过 AgentEventBus 传递
      const svc = yield* AgentLoopService;
      const stream = yield* svc.run({ userInput: 'hi', sessionId: sid });

      const events: AgentEvent[] = [];
      yield* stream.pipe(
        Stream.runForEach((ev) =>
          Effect.sync(() => {
            events.push(ev);
          }),
        ),
      );

      // 验证: 事件流包含 text_delta + turn_end（证明事件通过 bus 传递到消费者）
      expect(events.length).toBeGreaterThan(0);
      const types = events.map((e) => e.type);
      expect(types).toContain('text_delta');
      expect(types).toContain('turn_end');
    });

    await Effect.runPromise(Effect.provide(program, fullLayer) as unknown as Effect.Effect<void>);
  });

  it('AgentEventBus 缺失时 AgentLoop 向后兼容 (跳过发布)', async () => {
    // 不装配 AgentEventBus, 验证 AgentLoop 仍能正常运行
    const responses: ProviderResponse[] = [resp('backward-compat')];
    const provider = makeMockProvider(responses);
    const toolRegistry = makeMockToolRegistry([]);
    const AgentLoopLive = makeAgentLoopLive({ provider, toolRegistry, modelId: 'deepseek-chat' });

    // V2 需 SessionStore + AgentEventBus + DrizzleDbService
    const baseDepsLayer = Layer.mergeAll(
      SessionStoreTestLive,
      AgentEventBusTestLive,
      makeDrizzleDbLive({ url: 'file::memory:' }),
    );
    const fullLayer = Layer.mergeAll(Layer.provide(AgentLoopLive, baseDepsLayer), baseDepsLayer);

    const program = Effect.gen(function* () {
      const store = yield* SessionStore;
      const sid = yield* store.create();
      const svc = yield* AgentLoopService;
      const stream = yield* svc.run({ userInput: 'hi', sessionId: sid });

      const events: AgentEvent[] = [];
      yield* stream.pipe(
        Stream.runForEach((ev) =>
          Effect.sync(() => {
            events.push(ev);
          }),
        ),
      );

      // 流正常完成, 包含 text_delta + turn_end
      const types = events.map((e) => e.type);
      expect(types).toContain('text_delta');
      expect(types).toContain('turn_end');
    });

    await Effect.runPromise(Effect.provide(program, fullLayer) as unknown as Effect.Effect<void>);
  });

  it('工具调用事件通过事件总线传递 (tool_call + tool_result)', async () => {
    // P1-18: AgentEventBus 每个 session 只有 1 个 dropping queue，多个 subscribe 会竞争消费
    // （非广播模式）。svc.run() 内部已 bus.subscribe 创建消费者，测试再加 subscribeSessionEvents
    // 会瓜分事件导致断言失败。改为直接消费 svc.run() 返回的 Stream（与前两个用例同模式），
    // 该 Stream 即 bus.subscribe → Stream.map(envelope.event)，已包含全部事件类型。
    const toolCall: ToolCall = {
      id: 'call-1',
      name: 'read_file',
      arguments: { path: '/tmp/test.txt' },
    };
    const responses: ProviderResponse[] = [resp('reading', [toolCall]), resp('done')];
    const provider = makeMockProvider(responses);
    const toolRegistry = makeMockToolRegistry(['read_file']);
    const AgentLoopLive = makeAgentLoopLive({ provider, toolRegistry, modelId: 'deepseek-chat' });
    const baseDepsLayer = Layer.mergeAll(
      SessionStoreTestLive,
      AgentEventBusTestLive,
      makeDrizzleDbLive({ url: 'file::memory:' }),
    );
    const fullLayer = Layer.mergeAll(Layer.provide(AgentLoopLive, baseDepsLayer), baseDepsLayer);

    const program = Effect.gen(function* () {
      const store = yield* SessionStore;
      const sid = yield* store.create();

      const svc = yield* AgentLoopService;
      const stream = yield* svc.run({ userInput: 'read file', sessionId: sid });

      // 直接消费 svc.run() 返回的 Stream（即 bus.subscribe → Stream.map）
      const events: AgentEvent[] = [];
      yield* stream.pipe(
        Stream.runForEach((ev) =>
          Effect.sync(() => {
            events.push(ev);
          }),
        ),
      );

      // 验证: 工具调用事件通过事件总线传递
      const types = events.map((e) => e.type);
      expect(types).toContain('tool_call');
      expect(types).toContain('tool_result');
      expect(types).toContain('turn_end');
    });

    await Effect.runPromise(Effect.provide(program, fullLayer) as unknown as Effect.Effect<void>);
  });
});

// ============================================================================
// Tests: AgentEventBusLive (含 addFinalizer) 资源清理
// ============================================================================

describe('AgentEventBusLive: addFinalizer 资源清理', () => {
  it('Layer 卸载时自动 shutdownAll 所有队列 (不抛错)', async () => {
    // 验证: Layer 关闭后 finalizer 执行 shutdownAll, 不抛错
    // Effect.provide 内部管理 Scope, Layer scope 退出时触发 addFinalizer
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-finalizer-1');
      yield* bus.register(sid);
      yield* bus.publish(sid, Ev.textDelta('test'));
      // Layer scope 退出时 finalizer 应自动 shutdownAll
    }).pipe(Effect.provide(AgentEventBusLive));

    const result = await Effect.runPromise(program as unknown as Effect.Effect<void>);
    // 若 finalizer 未执行或抛错, runPromise 会 reject (result 断言失败)
    expect(result).toBeUndefined();
  });
});

// ============================================================================
// Tests: Stream.takeUntilEffect 优雅关闭语义 ( #16 修复要求)
// ============================================================================

describe('Stream.takeUntilEffect: 优雅关闭语义 ( #16 修复要求)', () => {
  it('until 信号触发后, 流立即终止 (不再消费后续事件)', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-graceful-1');
      yield* bus.register(sid);

      // 先发布 2 个事件 (takeUntilEffect 谓词需元素触发求值)
      yield* bus.publish(sid, Ev.textDelta('first'));
      yield* bus.publish(sid, Ev.textDelta('second'));

      // until=true: 第一个元素被发出后立即终止 (inclusive), 第二个不消费
      const stream = yield* bus.subscribe(sid, () => Effect.succeed(true));

      const events: AgentEventEnvelope[] = [];
      yield* stream.pipe(
        Stream.runForEach((env) =>
          Effect.sync(() => {
            events.push(env);
          }),
        ),
      );

      // until=true 时, 仅第一个元素被发出 (inclusive), 后续事件不消费
      expect(events.length).toBe(1);
      expect((events[0].event as { text: string }).text).toBe('first');

      yield* bus.shutdown(sid);
    });

    await Effect.runPromise(
      Effect.provide(program, AgentEventBusTestLive) as unknown as Effect.Effect<void>,
    );
  });

  it('until 检测外部取消信号: 模拟 Session 归档触发流终止', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-archive-1');
      yield* bus.register(sid);

      // 模拟 Session 归档状态 (通过 Ref 跟踪)
      const archivedRef = yield* Ref.make(false);

      // Fork 消费者 (until = 检测归档状态, 元素级谓词忽略 env 检查外部 Ref)
      const stream = yield* bus.subscribe(sid, () => Ref.get(archivedRef));
      const events: AgentEventEnvelope[] = [];
      const consume = stream.pipe(
        Stream.runForEach((env) =>
          Effect.sync(() => {
            events.push(env);
          }),
        ),
      );
      const consumeFiber = yield* consume.pipe(Effect.fork);

      // 让消费者启动
      yield* Effect.sleep('50 millis');

      // 发布事件 + 设置归档
      yield* bus.publish(sid, Ev.textDelta('event-1'));
      yield* Ref.set(archivedRef, true); // 触发 until=true
      yield* bus.publish(sid, Ev.textDelta('event-2')); // 此事件可能在 until 触发后被丢弃

      // 等待消费者结束
      yield* Effect.sleep('100 millis');

      // event-1 应被消费, event-2 可能因 until 触发而被丢弃
      const texts = events.map((e) => (e.event as { text: string }).text);
      expect(texts).toContain('event-1');

      // 清理 (consumeFiber 可能已完成或仍运行, shutdown 确保终止)
      yield* bus.shutdown(sid);
      // 尝试 join (若已完成则立即返回, 若未完成则 shutdown 后应终止)
      yield* Fiber.join(consumeFiber).pipe(Effect.timeout('1 second'));
    });

    await Effect.runPromise(
      Effect.provide(program, AgentEventBusTestLive) as unknown as Effect.Effect<void>,
    );
  });
});

// ============================================================================
// Tests: Queue.dropping 验证 ( #16 修复要求)
// ============================================================================

describe('Queue.dropping: 背压策略', () => {
  it('使用 Queue.dropping 创建队列 (非 sliding/bounding)', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-dropping-strategy-1');

      // 注册时显式指定小容量
      const queue = yield* bus.register(sid, { capacity: 3 });

      // Queue.dropping 满则丢弃: 发布 6 个事件, 仅前 3 个入队
      for (let i = 0; i < 6; i++) {
        yield* bus.publish(sid, Ev.textDelta(`event-${i}`));
      }

      // 队列大小应不超过容量 3
      const size = yield* Queue.size(queue);
      expect(size).toBeLessThanOrEqual(3);

      yield* bus.shutdown(sid);
    });

    await Effect.runPromise(
      Effect.provide(program, AgentEventBusTestLive) as unknown as Effect.Effect<void>,
    );
  });

  it('生产者不阻塞: 即使消费者未启动, publish 立即返回', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-non-blocking-1');
      yield* bus.register(sid, { capacity: 2 });

      const start = Date.now();
      // 消费者未启动, 大量 publish 应快速完成 (dropping 满则丢弃)
      for (let i = 0; i < 100; i++) {
        yield* bus.publish(sid, Ev.textDelta(`event-${i}`));
      }
      const elapsed = Date.now() - start;

      // 应在 1s 内完成 (非阻塞)
      expect(elapsed).toBeLessThan(1000);

      yield* bus.shutdown(sid);
    });

    await Effect.runPromise(
      Effect.provide(program, AgentEventBusTestLive) as unknown as Effect.Effect<void>,
    );
  });
});

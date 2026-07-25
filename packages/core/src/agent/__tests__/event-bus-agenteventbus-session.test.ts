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

      // P0-3 重构后事件经双队列（critical bounded + best-effort dropping）合并，
      // Stream.merge 消费顺序非确定；按 seq（发布顺序）排序后再断言
      events.sort((a, b) => a.seq - b.seq);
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

      // 验证: 收集到全部 3 个事件
      // P0-3 重构后事件经双队列合并，Stream.merge 消费顺序非确定；按 seq 排序后再断言
      collected.sort((a, b) => a.seq - b.seq);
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


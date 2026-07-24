// P0-A 事件总线：分级 + 背压 + 可观测性 测试
//
// 验证:
// 1. publishCritical: critical 队列满时背压（挂起），消费者拉取后送达不丢失
// 2. publishCritical: 队列满 30s 超时 → fail with EventBusError（TestClock 快进，无需实等 30s）
// 3. publish (best-effort): 队列满时丢弃并自增 drop 计数
// 4. getDropCount: 返回正确累计丢弃数（含无丢弃/未注册场景）
// 5. shutdown: 清零该 session 的 drop 计数
// 6. 双队列 subscribe: 同时消费 critical + best-effort 事件
//
// 测试模式说明:
// - 背压测试: 先填满 critical 队列(64)，fork 第 65 个 publishCritical，用 Fiber.poll
//   确认挂起，再启动消费者拉取，验证 65 个全部送达（无丢失）
// - 超时测试: 用 TestContext(TestClock) 快进 30s，避免实等；Effect.either 捕获 EventBusError
// - dropping 计数: 直接用小容量 best-effort 队列 + 无消费者触发丢弃

import { describe, it, expect } from 'bun:test';
import {
  Duration,
  Effect,
  Either,
  Fiber,
  Layer,
  Option,
  Stream,
  TestClock,
  TestContext,
} from 'effect';
import {
  AgentEventBus,
  AgentEventBusTestLive,
  EventBusError,
  DEFAULT_CRITICAL_QUEUE_CAPACITY,
  type AgentEventEnvelope,
} from '../event-bus';
import { AgentEvent as Ev } from '../types';
import { makeSessionId } from '../../session';

/** 提供 AgentEventBus 测试实现（live clock）。 */
const provide = (program: Effect.Effect<unknown, unknown, never>) =>
  Effect.provide(program, AgentEventBusTestLive) as unknown as Effect.Effect<void>;

/** 提供 AgentEventBus 测试实现 + TestClock（用于快进超时测试）。 */
const provideWithTestClock = (program: Effect.Effect<unknown, unknown, never>) =>
  Effect.provide(program, Layer.merge(AgentEventBusTestLive, TestContext)) as unknown as Effect.Effect<void>;

describe('P0-A: 事件总线分级 + 背压 + 可观测性', () => {
  it('publishCritical: critical 队列满时背压（挂起），消费者拉取后送达不丢失', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-critical-bp');
      yield* bus.register(sid);

      const cap = DEFAULT_CRITICAL_QUEUE_CAPACITY; // 64
      // 填满 critical 队列（无消费者）：64 个全部入队
      for (let i = 0; i < cap; i++) {
        yield* bus.publishCritical(sid, { type: 'error', error: `fill-${i}` });
      }

      // 第 65 个 critical 事件：bounded 队列满 → 背压挂起
      const publishFiber = yield* Effect.fork(
        bus.publishCritical(sid, { type: 'error', error: 'overflow' }),
      );

      // 确认挂起（背压）：50ms 后 fiber 仍运行中
      yield* Effect.sleep('50 millis');
      const poll = yield* Fiber.poll(publishFiber);
      expect(Option.isNone(poll)).toBe(true);

      // 启动消费者：until 在收到 cap 个后为 true → 第 cap+1 个触发终止（inclusive）
      const received: AgentEventEnvelope[] = [];
      const targetTotal = cap + 1;
      const stream = yield* bus.subscribe(sid, () =>
        Effect.sync(() => received.length >= targetTotal - 1),
      );
      yield* stream.pipe(
        Stream.runForEach((env) =>
          Effect.sync(() => {
            received.push(env);
          }),
        ),
      );

      // 消费者拉取腾出空间后 publishFiber 完成（背压解除）
      yield* Fiber.join(publishFiber);

      // 全部 cap+1 个 critical 事件送达（无丢失）
      expect(received.length).toBe(targetTotal);
      expect(received[targetTotal - 1].event).toEqual({ type: 'error', error: 'overflow' });

      yield* bus.shutdown(sid);
    });

    await Effect.runPromise(provide(program));
  });

  it('publishCritical: 队列满 30s 超时 → fail with EventBusError', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-critical-timeout');
      yield* bus.register(sid);

      // 填满 critical 队列
      for (let i = 0; i < DEFAULT_CRITICAL_QUEUE_CAPACITY; i++) {
        yield* bus.publishCritical(sid, { type: 'error', error: `fill-${i}` });
      }

      // 第 65 个 → 背压挂起 + 30s 超时
      const publishFiber = yield* Effect.fork(
        bus.publishCritical(sid, { type: 'error', error: 'overflow' }),
      );

      // 快进 30s（TestClock）→ 触发 Effect.timeout → TimeoutException → EventBusError
      yield* TestClock.adjust(Duration.seconds(30));

      // join 应失败为 EventBusError（Effect.either 捕获 typed failure）
      const result = yield* Effect.either(Fiber.join(publishFiber));
      expect(Either.isLeft(result)).toBe(true);
      if (Either.isLeft(result)) {
        expect(result.left).toBeInstanceOf(EventBusError);
      }

      yield* bus.shutdown(sid);
    });

    await Effect.runPromise(provideWithTestClock(program));
  });

  it('publish (best-effort): 队列满时丢弃并自增 drop 计数', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-drop');
      // 小容量 best-effort 队列（critical 队列固定 64，不影响本测试）
      yield* bus.register(sid, { capacity: 2 });

      // 发布 5 个 best-effort 事件，无消费者 → 前 2 个入队，后 3 个丢弃
      for (let i = 0; i < 5; i++) {
        yield* bus.publish(sid, Ev.textDelta(`msg-${i}`));
      }

      const count = yield* bus.getDropCount(sid);
      expect(count).toBe(3);

      yield* bus.shutdown(sid);
    });

    await Effect.runPromise(provide(program));
  });

  it('getDropCount: 无丢弃的 session 返回 0', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-no-drop');
      yield* bus.register(sid);

      // 发布 1 个（未超容量 512）→ 无丢弃
      yield* bus.publish(sid, Ev.textDelta('only-one'));
      const count = yield* bus.getDropCount(sid);
      expect(count).toBe(0);

      yield* bus.shutdown(sid);
    });

    await Effect.runPromise(provide(program));
  });

  it('shutdown: 清零该 session 的 drop 计数', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-clear');
      yield* bus.register(sid, { capacity: 1 });

      // 制造丢弃：容量 1，发布 3 个 → 2 个丢弃
      for (let i = 0; i < 3; i++) {
        yield* bus.publish(sid, Ev.textDelta(`msg-${i}`));
      }
      expect(yield* bus.getDropCount(sid)).toBe(2);

      // shutdown 清零该 session 计数
      yield* bus.shutdown(sid);
      expect(yield* bus.getDropCount(sid)).toBe(0);
    });

    await Effect.runPromise(provide(program));
  });

  it('双队列 subscribe: 同时消费 critical + best-effort 事件', async () => {
    const program = Effect.gen(function* () {
      const bus = yield* AgentEventBus;
      const sid = makeSessionId('sess-dual');
      yield* bus.register(sid);

      const received: AgentEventEnvelope[] = [];
      const targetTotal = 3;
      // 收到 targetTotal-1 个后，第 targetTotal 个触发终止（inclusive）
      const stream = yield* bus.subscribe(sid, () =>
        Effect.sync(() => received.length >= targetTotal - 1),
      );
      const consume = stream.pipe(
        Stream.runForEach((env) =>
          Effect.sync(() => {
            received.push(env);
          }),
        ),
      );
      const produce = Effect.gen(function* () {
        yield* bus.publish(sid, Ev.textDelta('best-effort-1')); // best-effort 队列
        yield* bus.publishCritical(sid, { type: 'usage', inputTokens: 10, outputTokens: 20 }); // critical 队列
        yield* bus.publish(sid, Ev.textDelta('best-effort-2')); // best-effort 队列
      });

      yield* Effect.all([consume, produce], { concurrency: 'unbounded' });

      expect(received.length).toBe(targetTotal);
      const tags = received.map((e) => e.event.type);
      expect(tags).toContain('text_delta');
      expect(tags).toContain('usage');

      yield* bus.shutdown(sid);
    });

    await Effect.runPromise(provide(program));
  });
});

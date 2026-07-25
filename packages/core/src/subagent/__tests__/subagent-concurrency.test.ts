// subagent-concurrency.test.ts — P0-B 子智能体并发上限 + 信号量 + 配额测试。
//
// 覆盖场景：
// 1. spawnParallel(10 tasks, maxConcurrency=3): 任意时刻活跃子代理数 ≤ 3
// 2. coordinator schedule(maxConcurrency=2): 任意时刻并行子任务数 ≤ 2
// 3. 超过 maxTotalSubAgents 时 begin 返回 quota_exceeded
// 4. withPermits 在 Effect.fail 时释放许可（信号量崩溃释放原语验证）
// 5. spawnParallel 子代理失败时信号量释放，后续任务可执行

import { describe, it, expect } from 'bun:test';
import { Effect, Layer, Ref, Stream } from 'effect';
import { makeDrizzleDbLive } from '../../database';
import { ActiveTrackerService, SubAgentService } from '../service';
import {
  makeActiveTrackerLive,
  makeSubAgentOrchestratorLive,
  makeCoordinator,
  type SubTask,
  type SubTaskExecutor,
  type SubTaskResult,
  type TaskDecompositionInput,
} from '../coordinator';
import {
  DEFAULT_MAX_CONCURRENCY,
  DEFAULT_MAX_TOTAL_SUBAGENTS,
  SubAgentError,
  type RunInfo,
} from '../types';
import type { Provider, ToolDefinition, ToolRegistry } from '../../agent/loop';
import type { AgentDefinition } from '../types';
import type { AgentEvent } from '../../agent/types';
import { AgentEvent as Ev } from '../../agent/types';

// ============================================================================
// 测试辅助：Mock Provider / ToolRegistry / Agent
// ============================================================================

/** 构造带延迟的 mock Provider（用于并发测试，stream() 内 sleep 确保重叠窗口）。 */
function makeSlowMockProvider(delayMs: number = 30): Provider {
  return {
    stream: () =>
      Effect.gen(function* () {
        yield* Effect.sleep(delayMs);
        const events: AgentEvent[] = [
          Ev.textDelta('result'),
          Ev.usage(10, 20),
        ];
        return Stream.fromIterable(events);
      }),
    formatAssistantMessage: (text) => JSON.stringify({ role: 'assistant', text }),
  };
}

/** 构造始终 "crash" 的 mock Provider（stream 发出 error 事件，collectFinalText 转为 SubAgentError）。 */
function makeCrashMockProvider(delayMs: number = 10): Provider {
  return {
    stream: () =>
      Effect.gen(function* () {
        yield* Effect.sleep(delayMs);
        return Stream.fromIterable([Ev.error('subagent crash')]);
      }),
    formatAssistantMessage: () => '',
  };
}

function makeMockToolRegistry(): ToolRegistry {
  const defs: Record<string, ToolDefinition> = {};
  return {
    get: (name) => defs[name],
    list: () => Object.values(defs),
    filterByPolicy: () => Object.values(defs),
    formatToolsForLLM: () => [],
  };
}

function makeAgent(id: string): AgentDefinition {
  return {
    id,
    name: id,
    description: `agent ${id}`,
    systemPrompt: '',
    teamRole: 'worker',
  };
}

// ============================================================================
// 测试辅助：追踪最大并发数的 ActiveTrackerService
// ============================================================================

/**
 * 构造追踪最大并发活跃数的 ActiveTrackerService Layer。
 * maxConcurrentRef 在 begin 时更新，记录任意时刻活跃子代理数的峰值。
 */
function makeTrackingTrackerLive(
  maxConcurrentRef: Ref.Ref<number>,
): Layer.Layer<ActiveTrackerService> {
  return Layer.effect(
    ActiveTrackerService,
    Effect.gen(function* () {
      const runsRef = yield* Ref.make<ReadonlyArray<RunInfo>>([]);

      const begin = (name: string) =>
        Effect.gen(function* () {
          const info: RunInfo = { name, startedAt: Date.now() };
          yield* Ref.update(runsRef, (runs) => [...runs, info]);
          const count = (yield* Ref.get(runsRef)).length;
          yield* Ref.update(maxConcurrentRef, (m) => Math.max(m, count));
          return Effect.gen(function* () {
            yield* Ref.update(runsRef, (runs) => runs.filter((r) => r !== info));
          });
        });

      const active = Ref.get(runsRef);
      const activeCount = Effect.gen(function* () {
        const runs = yield* Ref.get(runsRef);
        return runs.length;
      });
      const activeNames = Effect.gen(function* () {
        const runs = yield* Ref.get(runsRef);
        return Array.from(new Set(runs.map((r) => r.name))).sort();
      });

      return ActiveTrackerService.of({ begin, active, activeCount, activeNames });
    }),
  );
}

// ============================================================================
// 测试
// ============================================================================

describe('P0-B: 子智能体并发上限 + 信号量 + 配额', () => {
  // --------------------------------------------------------------------------
  // 1. spawnParallel 并发上限
  // --------------------------------------------------------------------------
  it('spawnParallel(10 tasks, maxConcurrency=3): 任意时刻活跃子代理数 ≤ 3', async () => {
    const maxConcurrentRef = Effect.runSync(Ref.make(0));
    const provider = makeSlowMockProvider(30);
    const toolRegistry = makeMockToolRegistry();
    const orchestratorLive = makeSubAgentOrchestratorLive({
      provider,
      toolRegistry,
      maxConcurrency: 3,
    });
    const trackerLive = makeTrackingTrackerLive(maxConcurrentRef);
    const fullLayer = Layer.mergeAll(
      orchestratorLive,
      trackerLive,
      makeDrizzleDbLive({ url: 'file::memory:' }),
    );

    const tasks = Array.from({ length: 10 }, (_, i) => ({ task: `task-${i}` }));

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const results = yield* svc.spawnParallel(tasks);
      expect(results.length).toBe(10);
      // 所有任务应成功
      for (const r of results) {
        expect(r.success).toBe(true);
      }
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));

    const maxConcurrent = Effect.runSync(Ref.get(maxConcurrentRef));
    expect(maxConcurrent).toBeLessThanOrEqual(3);
    // 信号量应允许至少 2 个并发（排除串行退化）
    expect(maxConcurrent).toBeGreaterThanOrEqual(2);
  });

  // --------------------------------------------------------------------------
  // 2. coordinator schedule 并发上限
  // --------------------------------------------------------------------------
  it('coordinator schedule(maxConcurrency=2): 任意时刻并行子任务数 ≤ 2', async () => {
    const activeRef = Effect.runSync(Ref.make(0));
    const maxRef = Effect.runSync(Ref.make(0));

    const executor: SubTaskExecutor = {
      execute: (st: SubTask) =>
        Effect.gen(function* () {
          const current = yield* Ref.modify(activeRef, (n) => [n + 1, n + 1] as const);
          yield* Ref.update(maxRef, (m) => Math.max(m, current));
          yield* Effect.sleep(20);
          yield* Ref.update(activeRef, (n) => n - 1);
          const result: SubTaskResult = {
            subTaskId: st.id,
            status: 'success',
            output: `output-${st.id}`,
          };
          return result;
        }),
    };

    const coordinator = makeCoordinator({ executor, maxConcurrency: 2 });
    const input: TaskDecompositionInput = {
      task: 'A。B。C。D。E',
      availableAgents: [makeAgent('a1')],
    };

    const report = await Effect.runPromise(coordinator.coordinate(input));
    expect(report.totalSubTasks).toBe(5);
    expect(report.successCount).toBe(5);

    const maxConcurrent = Effect.runSync(Ref.get(maxRef));
    expect(maxConcurrent).toBeLessThanOrEqual(2);
    expect(maxConcurrent).toBeGreaterThanOrEqual(2);
  });

  // --------------------------------------------------------------------------
  // 3. 超过 maxTotalSubAgents 时返回 quota_exceeded
  // --------------------------------------------------------------------------
  it('超过 maxTotalSubAgents 时 begin 返回 SubAgentError(code=quota_exceeded)', async () => {
    const trackerLive = makeActiveTrackerLive({ maxTotalSubAgents: 2 });

    const program = Effect.gen(function* () {
      const tracker = yield* ActiveTrackerService;
      // 前 2 个 begin 成功
      yield* tracker.begin('a');
      yield* tracker.begin('b');
      expect(yield* tracker.activeCount).toBe(2);
      // 第 3 个 begin 应失败
      const result = yield* Effect.either(tracker.begin('c'));
      expect(result._tag).toBe('Left');
      if (result._tag === 'Left') {
        expect(result.left).toBeInstanceOf(SubAgentError);
        expect((result.left as SubAgentError).code).toBe('quota_exceeded');
      }
      // 活跃数仍为 2（第 3 个未启动）
      expect(yield* tracker.activeCount).toBe(2);
    });

    await Effect.runPromise(Effect.provide(program, trackerLive));
  });

  it('默认 maxTotalSubAgents=16', async () => {
    // 验证默认值：前 16 个 begin 成功，第 17 个失败
    const trackerLive = makeActiveTrackerLive();
    const names = Array.from({ length: 17 }, (_, i) => `agent-${i}`);

    const program = Effect.gen(function* () {
      const tracker = yield* ActiveTrackerService;
      for (let i = 0; i < DEFAULT_MAX_TOTAL_SUBAGENTS; i++) {
        yield* tracker.begin(names[i]);
      }
      expect(yield* tracker.activeCount).toBe(DEFAULT_MAX_TOTAL_SUBAGENTS);
      // 第 17 个失败
      const result = yield* Effect.either(tracker.begin(names[16]));
      expect(result._tag).toBe('Left');
    });

    await Effect.runPromise(Effect.provide(program, trackerLive));
  });

  // --------------------------------------------------------------------------
  // 4. withPermits 在 Effect.fail 时释放许可（信号量崩溃释放原语）
  // --------------------------------------------------------------------------
  it('withPermits 在 Effect.fail 时释放许可，后续 Effect 可获取', async () => {
    const sem = Effect.runSync(Effect.makeSemaphore(1));

    // 第一个 Effect 失败
    await expect(
      Effect.runPromise(sem.withPermits(1)(Effect.fail(new Error('crash')))),
    ).rejects.toThrow('crash');

    // 第二个 Effect 应能立即获取许可（证明失败后已释放）
    const result = await Effect.runPromise(sem.withPermits(1)(Effect.succeed('ok')));
    expect(result).toBe('ok');
  });

  // --------------------------------------------------------------------------
  // 5. spawnParallel 子代理失败时信号量释放，后续任务可执行
  // --------------------------------------------------------------------------
  it('spawnParallel: 子代理失败时信号量释放，全部任务均返回结果', async () => {
    const crashProvider = makeCrashMockProvider(10);
    const toolRegistry = makeMockToolRegistry();
    const orchestratorLive = makeSubAgentOrchestratorLive({
      provider: crashProvider,
      toolRegistry,
      maxConcurrency: 2,
    });
    const fullLayer = Layer.mergeAll(
      orchestratorLive,
      makeActiveTrackerLive(),
      makeDrizzleDbLive({ url: 'file::memory:' }),
    );

    const tasks = Array.from({ length: 6 }, (_, i) => ({ task: `crash-task-${i}` }));

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const results = yield* svc.spawnParallel(tasks);
      // 全部 6 个任务均返回结果（信号量释放，无死锁）
      expect(results.length).toBe(6);
      // 每个任务因 provider crash 返回 success=false
      for (const r of results) {
        expect(r.success).toBe(false);
      }
      // tracker 应清空（所有 done 回调均执行）
      const tracker = yield* ActiveTrackerService;
      expect(yield* tracker.activeCount).toBe(0);
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));
  });

  // --------------------------------------------------------------------------
  // 6. 默认 maxConcurrency=4
  // --------------------------------------------------------------------------
  it('spawnParallel 默认 maxConcurrency=4 限制并发', async () => {
    const maxConcurrentRef = Effect.runSync(Ref.make(0));
    const provider = makeSlowMockProvider(25);
    const toolRegistry = makeMockToolRegistry();
    // 不传 maxConcurrency，使用默认值
    const orchestratorLive = makeSubAgentOrchestratorLive({
      provider,
      toolRegistry,
    });
    const trackerLive = makeTrackingTrackerLive(maxConcurrentRef);
    const fullLayer = Layer.mergeAll(
      orchestratorLive,
      trackerLive,
      makeDrizzleDbLive({ url: 'file::memory:' }),
    );

    const tasks = Array.from({ length: 8 }, (_, i) => ({ task: `task-${i}` }));

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      const results = yield* svc.spawnParallel(tasks);
      expect(results.length).toBe(8);
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));

    const maxConcurrent = Effect.runSync(Ref.get(maxConcurrentRef));
    expect(maxConcurrent).toBeLessThanOrEqual(DEFAULT_MAX_CONCURRENCY);
  });

  // --------------------------------------------------------------------------
  // 7. P0-3: 两次并发 spawnParallel 峰值并发 ≤ maxConcurrency
  // 验证信号量在实例作用域共享（非 per-call 创建）
  // --------------------------------------------------------------------------
  it('P0-3: 两次并发 spawnParallel 共享同一信号量，峰值并发 ≤ maxConcurrency', async () => {
    const maxConcurrentRef = Effect.runSync(Ref.make(0));
    const provider = makeSlowMockProvider(30);
    const toolRegistry = makeMockToolRegistry();
    const orchestratorLive = makeSubAgentOrchestratorLive({
      provider,
      toolRegistry,
      maxConcurrency: 3,
    });
    const trackerLive = makeTrackingTrackerLive(maxConcurrentRef);
    const fullLayer = Layer.mergeAll(
      orchestratorLive,
      trackerLive,
      makeDrizzleDbLive({ url: 'file::memory:' }),
    );

    // 两组任务同时发起，验证全局峰值
    const tasks1 = Array.from({ length: 5 }, (_, i) => ({ task: `group1-task-${i}` }));
    const tasks2 = Array.from({ length: 5 }, (_, i) => ({ task: `group2-task-${i}` }));

    const program = Effect.gen(function* () {
      const svc = yield* SubAgentService;
      // 两组任务并发发起（不等待第一组完成）
      const [results1, results2] = yield* Effect.all([
        svc.spawnParallel(tasks1),
        svc.spawnParallel(tasks2),
      ], { concurrency: 'unbounded' });
      expect(results1.length).toBe(5);
      expect(results2.length).toBe(5);
    });

    await Effect.runPromise(Effect.provide(program, fullLayer));

    const maxConcurrent = Effect.runSync(Ref.get(maxConcurrentRef));
    // 修复后：两次并发 spawnParallel 共享同一信号量，峰值 ≤ maxConcurrency(3)
    // 修复前：每调用创建独立信号量，峰值可达 2×maxConcurrency(6)
    expect(maxConcurrent).toBeLessThanOrEqual(3);
    // 确保不是串行退化（至少有 2 个并发）
    expect(maxConcurrent).toBeGreaterThanOrEqual(2);
  });
});

// concurrency.integration.test.ts — P2-B-2 子智能体并发模型集成测试
//
// 在 P0-B 单元测试（subagent-concurrency.test.ts）基础上，补充三组集成场景：
// 1. 信号量 + coordinator 协同：任意时刻并行子任务数 <= maxConcurrency
//    （跨拓扑层复用同一信号量，验证层间串行 + 层内并行不突破上限）
// 2. 依赖拓扑分层正确性：多层级依赖被正确分层，层内无依赖任务并行、层间串行
// 3. 失败传播与 skip 行为：上游失败 -> 下游 skipped，独立分支不受影响
//
// 与 subagent-concurrency.test.ts 的区别：
// - 单元测试聚焦 spawnParallel / withPermits / quota 单点原语
// - 本集成测试聚焦 coordinator.schedule 的拓扑分层 + 信号量 + 失败传播组合行为

import { describe, it, expect } from 'bun:test';
import { Effect, Ref } from 'effect';
import {
  makeCoordinator,
  type SubTask,
  type SubTaskExecutor,
  type SubTaskResult,
  type TaskDecompositionInput,
} from '../coordinator';
import { DEFAULT_MAX_CONCURRENCY } from '../types';
import type { AgentDefinition } from '../types';

function makeAgent(id: string): AgentDefinition {
  return {
    id,
    name: id,
    description: `agent ${id}`,
    systemPrompt: '',
    teamRole: 'worker',
  };
}

interface TrackingExecutorDeps {
  readonly activeRef: Ref.Ref<number>;
  readonly maxRef: Ref.Ref<number>;
  readonly startOrder: Ref.Ref<string[]>;
  readonly completed: Ref.Ref<Set<string>>;
  readonly delayMs: number;
}

function makeTrackingExecutor(
  deps: TrackingExecutorDeps,
  failures: ReadonlySet<string> = new Set(),
): SubTaskExecutor {
  return {
    execute: (st: SubTask) =>
      Effect.gen(function* () {
        yield* Ref.update(deps.activeRef, (n) => n + 1);
        const current = yield* Ref.get(deps.activeRef);
        yield* Ref.update(deps.maxRef, (m) => Math.max(m, current));
        yield* Ref.update(deps.startOrder, (arr) => [...arr, st.id]);
        yield* Effect.sleep(deps.delayMs);
        yield* Ref.update(deps.activeRef, (n) => n - 1);
        yield* Ref.update(deps.completed, (s) => new Set([...s, st.id]));
        const result: SubTaskResult = failures.has(st.id)
          ? { subTaskId: st.id, status: 'failure', error: `forced failure: ${st.id}` }
          : { subTaskId: st.id, status: 'success', output: `output-${st.id}` };
        return result;
      }),
  };
}

function makeSubTasks(tasks: ReadonlyArray<{
  readonly id: string;
  readonly dependsOn?: ReadonlyArray<string>;
}>): ReadonlyArray<SubTask> {
  return tasks.map((t) => ({
    id: t.id,
    goal: t.id,
    assignedAgentId: 'a1',
    dependsOn: t.dependsOn ?? [],
  }));
}
describe('P2-B-2: 子智能体并发模型集成测试', () => {
  describe('并发限制（信号量）', () => {
    it('maxConcurrency=2：跨多层拓扑，任意时刻并行子任务数 <= 2', async () => {
      const activeRef = Effect.runSync(Ref.make(0));
      const maxRef = Effect.runSync(Ref.make(0));
      const startOrder = Effect.runSync(Ref.make<string[]>([]));
      const completed = Effect.runSync(Ref.make<Set<string>>(new Set()));
      const executor = makeTrackingExecutor({
        activeRef, maxRef, startOrder, completed, delayMs: 30,
      });
      const coordinator = makeCoordinator({ executor, maxConcurrency: 2 });
      const subTasks = makeSubTasks([
        { id: 'L0-a' }, { id: 'L0-b' }, { id: 'L0-c' },
        { id: 'L1-a', dependsOn: ['L0-a'] }, { id: 'L1-b', dependsOn: ['L0-b'] }, { id: 'L1-c', dependsOn: ['L0-c'] },
        { id: 'L2-a', dependsOn: ['L1-a'] }, { id: 'L2-b', dependsOn: ['L1-b'] }, { id: 'L2-c', dependsOn: ['L1-c'] },
      ]);
      const results = await Effect.runPromise(coordinator.schedule(subTasks));
      expect(results.length).toBe(9);
      for (const r of results) expect(r.status).toBe('success');
      const maxConcurrent = Effect.runSync(Ref.get(maxRef));
      expect(maxConcurrent).toBeLessThanOrEqual(2);
      expect(maxConcurrent).toBeGreaterThanOrEqual(2);
    });

    it('maxConcurrency=1：拓扑层内任务串行执行，峰值 = 1', async () => {
      const activeRef = Effect.runSync(Ref.make(0));
      const maxRef = Effect.runSync(Ref.make(0));
      const startOrder = Effect.runSync(Ref.make<string[]>([]));
      const completed = Effect.runSync(Ref.make<Set<string>>(new Set()));
      const executor = makeTrackingExecutor({
        activeRef, maxRef, startOrder, completed, delayMs: 15,
      });
      const coordinator = makeCoordinator({ executor, maxConcurrency: 1 });
      const subTasks = makeSubTasks([{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]);
      const results = await Effect.runPromise(coordinator.schedule(subTasks));
      expect(results.length).toBe(4);
      const maxConcurrent = Effect.runSync(Ref.get(maxRef));
      expect(maxConcurrent).toBe(1);
    });

    it('默认 maxConcurrency=DEFAULT_MAX_CONCURRENCY（4）', async () => {
      const activeRef = Effect.runSync(Ref.make(0));
      const maxRef = Effect.runSync(Ref.make(0));
      const startOrder = Effect.runSync(Ref.make<string[]>([]));
      const completed = Effect.runSync(Ref.make<Set<string>>(new Set()));
      const executor = makeTrackingExecutor({
        activeRef, maxRef, startOrder, completed, delayMs: 25,
      });
      const coordinator = makeCoordinator({ executor });
      const subTasks = makeSubTasks([
        { id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }, { id: 'f' },
      ]);
      const results = await Effect.runPromise(coordinator.schedule(subTasks));
      expect(results.length).toBe(6);
      const maxConcurrent = Effect.runSync(Ref.get(maxRef));
      expect(maxConcurrent).toBeLessThanOrEqual(DEFAULT_MAX_CONCURRENCY);
    });

    it('空子任务列表：返回空结果，不创建信号量', async () => {
      const executor: SubTaskExecutor = {
        execute: () => Effect.die('should not be called'),
      };
      const coordinator = makeCoordinator({ executor, maxConcurrency: 2 });
      const results = await Effect.runPromise(coordinator.schedule([]));
      expect(results).toEqual([]);
    });
  });
  describe('依赖拓扑分层', () => {
    it('无依赖任务全部进入第 0 层并行执行', async () => {
      const startOrder = Effect.runSync(Ref.make<string[]>([]));
      const completed = Effect.runSync(Ref.make<Set<string>>(new Set()));
      const executor = makeTrackingExecutor({
        activeRef: Effect.runSync(Ref.make(0)),
        maxRef: Effect.runSync(Ref.make(0)),
        startOrder, completed, delayMs: 20,
      });
      const coordinator = makeCoordinator({ executor, maxConcurrency: 4 });
      const subTasks = makeSubTasks([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
      const results = await Effect.runPromise(coordinator.schedule(subTasks));
      expect(results.length).toBe(3);
      for (const r of results) expect(r.status).toBe('success');
      const started = Effect.runSync(Ref.get(startOrder));
      expect(new Set(started)).toEqual(new Set(['a', 'b', 'c']));
    });

    it('链式依赖 a->b->c 被分成 3 层串行执行', async () => {
      const startOrder = Effect.runSync(Ref.make<string[]>([]));
      const completed = Effect.runSync(Ref.make<Set<string>>(new Set()));
      const executor = makeTrackingExecutor({
        activeRef: Effect.runSync(Ref.make(0)),
        maxRef: Effect.runSync(Ref.make(0)),
        startOrder, completed, delayMs: 15,
      });
      const coordinator = makeCoordinator({ executor, maxConcurrency: 4 });
      const subTasks = makeSubTasks([
        { id: 'a' },
        { id: 'b', dependsOn: ['a'] },
        { id: 'c', dependsOn: ['b'] },
      ]);
      const results = await Effect.runPromise(coordinator.schedule(subTasks));
      expect(results.length).toBe(3);
      const started = Effect.runSync(Ref.get(startOrder));
      expect(started).toEqual(['a', 'b', 'c']);
    });

    it('菱形依赖：a->{b,c}->d，b/c 同层并行，d 等两者完成', async () => {
      const startOrder = Effect.runSync(Ref.make<string[]>([]));
      const completed = Effect.runSync(Ref.make<Set<string>>(new Set()));
      const activeRef = Effect.runSync(Ref.make(0));
      const maxRef = Effect.runSync(Ref.make(0));
      const executor = makeTrackingExecutor({
        activeRef, maxRef, startOrder, completed, delayMs: 30,
      });
      const coordinator = makeCoordinator({ executor, maxConcurrency: 4 });
      const subTasks = makeSubTasks([
        { id: 'a' },
        { id: 'b', dependsOn: ['a'] },
        { id: 'c', dependsOn: ['a'] },
        { id: 'd', dependsOn: ['b', 'c'] },
      ]);
      const results = await Effect.runPromise(coordinator.schedule(subTasks));
      expect(results.length).toBe(4);
      const started = Effect.runSync(Ref.get(startOrder));
      expect(started[0]).toBe('a');
      expect(started[started.length - 1]).toBe('d');
      const middle = started.slice(1, -1).sort();
      expect(middle).toEqual(['b', 'c']);
      const maxConcurrent = Effect.runSync(Ref.get(maxRef));
      expect(maxConcurrent).toBeGreaterThanOrEqual(2);
    });
    it('依赖不存在的 subTaskId 视为无依赖（第 0 层）', async () => {
      const startOrder = Effect.runSync(Ref.make<string[]>([]));
      const completed = Effect.runSync(Ref.make<Set<string>>(new Set()));
      const executor = makeTrackingExecutor({
        activeRef: Effect.runSync(Ref.make(0)),
        maxRef: Effect.runSync(Ref.make(0)),
        startOrder, completed, delayMs: 10,
      });
      const coordinator = makeCoordinator({ executor, maxConcurrency: 4 });
      const subTasks = makeSubTasks([
        { id: 'a' },
        { id: 'b', dependsOn: ['ghost'] },
      ]);
      const results = await Effect.runPromise(coordinator.schedule(subTasks));
      expect(results.length).toBe(2);
      for (const r of results) expect(r.status).toBe('success');
    });

    it('coordinate 全流程：decompose 检测依赖关键词 -> 拓扑分层 -> 全部成功', async () => {
      const startOrder = Effect.runSync(Ref.make<string[]>([]));
      const completed = Effect.runSync(Ref.make<Set<string>>(new Set()));
      const executor = makeTrackingExecutor({
        activeRef: Effect.runSync(Ref.make(0)),
        maxRef: Effect.runSync(Ref.make(0)),
        startOrder, completed, delayMs: 15,
      });
      const coordinator = makeCoordinator({ executor, maxConcurrency: 4 });
      const input: TaskDecompositionInput = {
        task: 'step A. then step B. finally step C',
        availableAgents: [makeAgent('a1')],
      };
      const report = await Effect.runPromise(coordinator.coordinate(input));
      expect(report.totalSubTasks).toBe(3);
      expect(report.successCount).toBe(3);
      expect(report.subtasks[1].dependsOn).toEqual(['subtask-1']);
      expect(report.subtasks[2].dependsOn).toEqual(['subtask-2']);
      const started = Effect.runSync(Ref.get(startOrder));
      expect(started).toEqual(['subtask-1', 'subtask-2', 'subtask-3']);
    });
  });
  describe('失败传播与 skip 行为', () => {
    it('上游失败 -> 直接下游 skipped', async () => {
      const executor: SubTaskExecutor = {
        execute: (st) =>
          Effect.gen(function* () {
            if (st.id === 'a') {
              return { subTaskId: 'a', status: 'failure' as const, error: 'a failed' };
            }
            return { subTaskId: st.id, status: 'success' as const, output: `ok-${st.id}` };
          }),
      };
      const coordinator = makeCoordinator({ executor, maxConcurrency: 4 });
      const subTasks = makeSubTasks([
        { id: 'a' },
        { id: 'b', dependsOn: ['a'] },
        { id: 'c', dependsOn: ['b'] },
      ]);
      const results = await Effect.runPromise(coordinator.schedule(subTasks));
      const byId = new Map(results.map((r) => [r.subTaskId, r]));
      expect(byId.get('a')?.status).toBe('failure');
      expect(byId.get('b')?.status).toBe('skipped');
      expect(byId.get('c')?.status).toBe('success');
      expect(byId.get('b')?.error).toContain('a');
    });

    it('独立分支不受失败分支影响（菱形分叉后一侧失败）', async () => {
      const executor: SubTaskExecutor = {
        execute: (st) =>
          Effect.gen(function* () {
            if (st.id === 'b') {
              return { subTaskId: 'b', status: 'failure' as const, error: 'b failed' };
            }
            return { subTaskId: st.id, status: 'success' as const, output: `ok-${st.id}` };
          }),
      };
      const coordinator = makeCoordinator({ executor, maxConcurrency: 4 });
      const subTasks = makeSubTasks([
        { id: 'a' },
        { id: 'b', dependsOn: ['a'] },
        { id: 'c', dependsOn: ['a'] },
        { id: 'd', dependsOn: ['b', 'c'] },
      ]);
      const results = await Effect.runPromise(coordinator.schedule(subTasks));
      const byId = new Map(results.map((r) => [r.subTaskId, r]));
      expect(byId.get('a')?.status).toBe('success');
      expect(byId.get('b')?.status).toBe('failure');
      expect(byId.get('c')?.status).toBe('success');
      expect(byId.get('d')?.status).toBe('skipped');
    });
    it('全部失败时下游全部 skipped（无成功分支）', async () => {
      const executor: SubTaskExecutor = {
        execute: (st) =>
          Effect.gen(function* () {
            return { subTaskId: st.id, status: 'failure' as const, error: `${st.id} failed` };
          }),
      };
      const coordinator = makeCoordinator({ executor, maxConcurrency: 2 });
      const subTasks = makeSubTasks([
        { id: 'a' }, { id: 'b' },
        { id: 'c', dependsOn: ['a', 'b'] },
      ]);
      const results = await Effect.runPromise(coordinator.schedule(subTasks));
      const byId = new Map(results.map((r) => [r.subTaskId, r]));
      expect(byId.get('a')?.status).toBe('failure');
      expect(byId.get('b')?.status).toBe('failure');
      expect(byId.get('c')?.status).toBe('skipped');
      expect(byId.get('c')?.error).toContain('a');
      expect(byId.get('c')?.error).toContain('b');
    });

    it('coordinate 全流程：失败 + skipped 在 report 中正确汇总', async () => {
      const executor: SubTaskExecutor = {
        execute: (st) =>
          Effect.gen(function* () {
            if (st.id === 'subtask-1') {
              return { subTaskId: st.id, status: 'failure' as const, error: 'first failed' };
            }
            return { subTaskId: st.id, status: 'success' as const, output: `ok-${st.id}` };
          }),
      };
      const coordinator = makeCoordinator({ executor, maxConcurrency: 4 });
      const input: TaskDecompositionInput = {
        task: 'step A. then step B. finally step C',
        availableAgents: [makeAgent('a1')],
      };
      const report = await Effect.runPromise(coordinator.coordinate(input));
      expect(report.totalSubTasks).toBe(3);
      expect(report.successCount).toBe(1);
      expect(report.failureCount).toBe(1);
      expect(report.skippedCount).toBe(1);
      expect(report.summary).toContain('失败 1');
      expect(report.summary).toContain('跳过 1');
    });

    it('结果按原始 subTasks 顺序排序（不因拓扑执行顺序乱序）', async () => {
      const executor: SubTaskExecutor = {
        execute: (st) =>
          Effect.gen(function* () {
            yield* Effect.sleep(10);
            return { subTaskId: st.id, status: 'success' as const, output: `ok-${st.id}` };
          }),
      };
      const coordinator = makeCoordinator({ executor, maxConcurrency: 4 });
      const subTasks = makeSubTasks([
        { id: 'first' },
        { id: 'second', dependsOn: ['first'] },
        { id: 'third', dependsOn: ['second'] },
        { id: 'fourth', dependsOn: ['third'] },
      ]);
      const results = await Effect.runPromise(coordinator.schedule(subTasks));
      expect(results.map((r) => r.subTaskId)).toEqual([
        'first', 'second', 'third', 'fourth',
      ]);
    });
  });
});
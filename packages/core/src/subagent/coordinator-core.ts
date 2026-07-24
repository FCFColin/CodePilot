// Coordinator 核心 — 任务分解 + 并行调度 + 结果汇总 + Layer 工厂。
//
// 从 coordinator.ts 拆分（codebase-slim-v3 Phase 6 Task 6.1）。
// Orchestrator 部分见 orchestrator-helpers.ts / orchestrator-live.ts。
//
// 职责：
// - 类型契约（TaskDecompositionInput / SubTask / SubTaskResult / CoordinationReport /
//   SubTaskExecutor / CoordinatorConfig / CoordinatorService / CoordinatorDelegate）
// - 纯函数逻辑（decomposeTask / topologicalLayers / scheduleSubTasks / aggregateResults）
// - 实例 + Layer 工厂（buildCoordinatorService / makeCoordinatorLive / makeCoordinator）
import { Context, Effect, Layer, type Scope } from 'effect';
import type { ToolRequirements } from '../tool-framework';
import type { CacheSafeParams } from '@codepilot/llm';
import type { AgentDefinition } from './types';
import { SubAgentError, DEFAULT_MAX_CONCURRENCY } from './types';

// ============================================================================
// Coordinator 类型定义
// ============================================================================

/**
 * 任务分解输入。parentCacheSafeParams 提供时由 decompose 复制到每个 SubTask，
 * fork 出的子 agent 共享父 cache 前缀（Anthropic 5min/1h ephemeral cache）。
 */
export interface TaskDecompositionInput {
  readonly task: string;
  readonly availableAgents: ReadonlyArray<AgentDefinition>;
  readonly parentCacheSafeParams?: CacheSafeParams;
}

/** 子任务定义（decompose 输出 / schedule 输入）。 */
export interface SubTask {
  readonly id: string;
  readonly goal: string;
  readonly assignedAgentId: string;
  readonly dependsOn: ReadonlyArray<string>;
  readonly cacheSafeParams?: CacheSafeParams;
}

/** 子任务执行结果：success / failure / skipped（因上游失败而跳过）。 */
export interface SubTaskResult {
  readonly subTaskId: string;
  readonly status: 'success' | 'failure' | 'skipped';
  readonly output?: string;
  readonly error?: string;
}

/** 协调汇总报告（aggregate 输出 / coordinate 输出）。 */
export interface CoordinationReport {
  readonly totalSubTasks: number;
  readonly successCount: number;
  readonly failureCount: number;
  readonly skippedCount: number;
  readonly subtasks: ReadonlyArray<SubTask>;
  readonly results: ReadonlyArray<SubTaskResult>;
  readonly summary: string;
}

/**
 * 子任务执行器抽象（避免 Coordinator 与 SubAgentService 循环依赖）。
 * 由 Orchestrator 实现并注入到 makeCoordinatorLive / makeCoordinator。
 * R 通道包含 ToolRequirements | Scope.Scope。
 */
export interface SubTaskExecutor {
  readonly execute: (
    subTask: SubTask,
  ) => Effect.Effect<SubTaskResult, SubAgentError, ToolRequirements | Scope.Scope>;
}

export interface CoordinatorConfig {
  readonly executor: SubTaskExecutor;
  /** P0-B: 单次 schedule 内最大并行子任务数（默认 4）。 */
  readonly maxConcurrency?: number;
}

/**
 * Coordinator Service — 多智能体任务协调器。
 * 四个方法：decompose / schedule / aggregate / coordinate（组合三步）。
 */
export interface CoordinatorService {
  readonly decompose: (
    input: TaskDecompositionInput,
  ) => Effect.Effect<ReadonlyArray<SubTask>, SubAgentError>;
  readonly schedule: (
    subTasks: ReadonlyArray<SubTask>,
  ) => Effect.Effect<ReadonlyArray<SubTaskResult>, SubAgentError, ToolRequirements | Scope.Scope>;
  readonly aggregate: (
    results: ReadonlyArray<SubTaskResult>,
    subtasks: ReadonlyArray<SubTask>,
  ) => Effect.Effect<CoordinationReport, never>;
  readonly coordinate: (
    input: TaskDecompositionInput,
  ) => Effect.Effect<CoordinationReport, SubAgentError, ToolRequirements | Scope.Scope>;
}

export class Coordinator extends Context.Tag('Coordinator')<Coordinator, CoordinatorService>() {}

// ============================================================================
// 任务分解逻辑
// ============================================================================

/** 关键词 → capability 映射表（用于按任务描述关键词匹配 agent 能力）。 */
const KEYWORD_CAPABILITY_MAP: ReadonlyArray<{
  readonly keywords: ReadonlyArray<string>;
  readonly capability: string;
}> = [
  { keywords: ['test', '测试', 'spec', '单元测试'], capability: 'test-generation' },
  { keywords: ['review', '审查', '评审', 'code review'], capability: 'code-review' },
  { keywords: ['doc', '文档', 'readme', '注释'], capability: 'documentation' },
  { keywords: ['refactor', '重构', '重写', '优化'], capability: 'refactoring' },
  { keywords: ['research', '调研', '调查', '分析'], capability: 'research' },
  { keywords: ['fix', 'bug', '修复', '缺陷'], capability: 'debugging' },
  { keywords: ['build', '构建', '编译', '打包'], capability: 'build' },
  { keywords: ['deploy', '部署', '发布', '上线'], capability: 'deployment' },
  { keywords: ['security', '安全', '漏洞', '审计'], capability: 'security' },
];

/** 依赖指示关键词（出现则当前子任务依赖前一个子任务）。 */
const DEPENDENCY_KEYWORDS: ReadonlyArray<string> = [
  '然后', '接着', '之后', '随后', '再', '最后', 'then', 'after', 'next', 'finally',
];

/** 从任务描述提取子目标（按句号/换行/分号分割）。 */
function extractSubGoals(task: string): string[] {
  const parts = task
    .split(/[。.\n;；!！?？]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return parts.length > 0 ? parts : [task.trim()].filter((s) => s.length > 0);
}

/** 按 capability 关键词匹配 agent：返回第一个命中关键词且存在对应能力 agent 的规则。 */
function matchAgentByCapability(
  agents: ReadonlyArray<AgentDefinition>,
  goal: string,
): AgentDefinition | undefined {
  const lowerGoal = goal.toLowerCase();
  for (const { keywords, capability } of KEYWORD_CAPABILITY_MAP) {
    if (keywords.some((kw) => lowerGoal.includes(kw.toLowerCase()))) {
      const matched = agents.find((a) => a.capabilities?.includes(capability));
      if (matched !== undefined) return matched;
    }
  }
  return undefined;
}

/** 检测子任务依赖：含依赖关键词 → 依赖前一个子任务。 */
function detectDependency(
  goal: string,
  prevSubTaskIds: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const lowerGoal = goal.toLowerCase();
  if (DEPENDENCY_KEYWORDS.some((kw) => lowerGoal.includes(kw.toLowerCase()))) {
    return prevSubTaskIds.length > 0 ? [prevSubTaskIds[prevSubTaskIds.length - 1]] : [];
  }
  return [];
}

/**
 * 任务分解核心逻辑（纯函数）。
 * 步骤：提取子目标 → 按 KEYWORD_CAPABILITY_MAP 匹配 → 无匹配时 fallback worker → 检测依赖。
 * Task P1-5 扩展：parentCacheSafeParams 复制到每个 SubTask。
 */
function decomposeTask(input: TaskDecompositionInput): ReadonlyArray<SubTask> {
  const { task, availableAgents, parentCacheSafeParams } = input;

  if (availableAgents.length === 0) return [];

  const subGoals = extractSubGoals(task);
  const subTasks: SubTask[] = [];
  const prevIds: string[] = [];

  for (let i = 0; i < subGoals.length; i++) {
    const goal = subGoals[i];
    let assigned = matchAgentByCapability(availableAgents, goal);
    if (assigned === undefined) {
      assigned =
        availableAgents.find((a) => a.teamRole === 'worker') ??
        availableAgents.find((a) => !a.canCoordinate) ??
        availableAgents[0];
    }

    const id = `subtask-${i + 1}`;
    const dependsOn = detectDependency(goal, prevIds);
    subTasks.push({
      id,
      goal,
      assignedAgentId: assigned.id,
      dependsOn,
      cacheSafeParams: parentCacheSafeParams,
    });
    prevIds.push(id);
  }

  return subTasks;
}

// ============================================================================
// 并行调度逻辑
// ============================================================================

/**
 * 拓扑分层：按 dependsOn 将子任务分成可并行的层。
 * - 第 0 层：dependsOn 为空或依赖不存在的子任务
 * - 第 N 层：所有依赖都在前 N-1 层中的子任务
 * 检测到循环依赖时，将剩余任务强制作为最后一层（避免死锁）。
 */
function topologicalLayers(
  subTasks: ReadonlyArray<SubTask>,
): ReadonlyArray<ReadonlyArray<SubTask>> {
  const taskIds = new Set(subTasks.map((t) => t.id));
  const resolved = new Set<string>();
  const layers: SubTask[][] = [];

  let remaining = [...subTasks];
  let safetyCounter = 0;
  const maxIterations = subTasks.length + 1;

  while (remaining.length > 0 && safetyCounter < maxIterations) {
    safetyCounter++;
    const currentLayer = remaining.filter((t) =>
      t.dependsOn.every((dep) => resolved.has(dep) || !taskIds.has(dep)),
    );

    if (currentLayer.length === 0) {
      // 循环依赖：剩余任务互相依赖，强制全部作为最后一层
      layers.push(remaining);
      break;
    }

    layers.push(currentLayer);
    for (const t of currentLayer) resolved.add(t.id);
    remaining = remaining.filter((t) => !resolved.has(t.id));
  }

  return layers;
}

/**
 * 并行调度核心逻辑。
 * 策略：拓扑分层 → 逐层 Effect.all 并行 → 层间串行 → 失败传播（下游 skipped）。
 * P0-B: 用 Effect.makeSemaphore 限制每层内实际并行度 ≤ maxConcurrency。
 * 返回结果按原始 subTasks 顺序排序。
 */
function scheduleSubTasks(
  subTasks: ReadonlyArray<SubTask>,
  executor: SubTaskExecutor,
  maxConcurrency: number = DEFAULT_MAX_CONCURRENCY,
): Effect.Effect<ReadonlyArray<SubTaskResult>, SubAgentError, ToolRequirements | Scope.Scope> {
  return Effect.gen(function* () {
    if (subTasks.length === 0) return [] as const;

    // P0-B: 信号量在本次 schedule 内共享，跨层复用，限制总并行度。
    const sem = yield* Effect.makeSemaphore(maxConcurrency);
    const layers = topologicalLayers(subTasks);
    const collected: SubTaskResult[] = [];
    const failedIds = new Set<string>();

    for (const layer of layers) {
      const toExecute: SubTask[] = [];
      const skippedResults: SubTaskResult[] = [];

      for (const st of layer) {
        const failedDeps = st.dependsOn.filter((dep) => failedIds.has(dep));
        if (failedDeps.length > 0) {
          skippedResults.push({
            subTaskId: st.id,
            status: 'skipped',
            error: `上游子任务失败: ${failedDeps.join(', ')}`,
          });
        } else {
          toExecute.push(st);
        }
      }

      const executed: ReadonlyArray<SubTaskResult> =
        toExecute.length > 0
          ? yield* Effect.all(
              toExecute.map((st) => sem.withPermits(1)(executor.execute(st))),
              { concurrency: 'unbounded' },
            )
          : [];

      collected.push(...skippedResults, ...executed);
      for (const r of executed) {
        if (r.status === 'failure') failedIds.add(r.subTaskId);
      }
    }

    const orderMap = new Map(subTasks.map((t, i) => [t.id, i]));
    return collected.sort(
      (a, b) => (orderMap.get(a.subTaskId) ?? 0) - (orderMap.get(b.subTaskId) ?? 0),
    );
  });
}

// ============================================================================
// 结果汇总逻辑
// ============================================================================

/**
 * 结果汇总（纯函数）。生成 summary：
 * - 全部成功：「全部成功：N/N 子任务完成」
 * - 部分失败：「协调完成：共 N 子任务，成功 X，失败 Y，跳过 Z」
 * - 无子任务：「无子任务执行」
 */
function aggregateResults(
  results: ReadonlyArray<SubTaskResult>,
  subtasks: ReadonlyArray<SubTask>,
): CoordinationReport {
  const totalSubTasks = results.length;
  const successCount = results.filter((r) => r.status === 'success').length;
  const failureCount = results.filter((r) => r.status === 'failure').length;
  const skippedCount = results.filter((r) => r.status === 'skipped').length;

  let summary: string;
  if (totalSubTasks === 0) {
    summary = '无子任务执行';
  } else if (failureCount === 0 && skippedCount === 0) {
    summary = `全部成功：${successCount}/${totalSubTasks} 子任务完成`;
  } else {
    const parts: string[] = [];
    if (successCount > 0) parts.push(`成功 ${successCount}`);
    if (failureCount > 0) parts.push(`失败 ${failureCount}`);
    if (skippedCount > 0) parts.push(`跳过 ${skippedCount}`);
    summary = `协调完成：共 ${totalSubTasks} 子任务，${parts.join('，')}`;
  }

  return { totalSubTasks, successCount, failureCount, skippedCount, subtasks, results, summary };
}

// ============================================================================
// Coordinator 实例 + Layer 工厂
// ============================================================================

/** 构建 CoordinatorService 实例（内部工厂，makeCoordinatorLive/makeCoordinator 共用）。 */
function buildCoordinatorService(config: CoordinatorConfig): CoordinatorService {
  const { executor, maxConcurrency } = config;

  const decompose = (
    input: TaskDecompositionInput,
  ): Effect.Effect<ReadonlyArray<SubTask>, SubAgentError> =>
    Effect.sync(() => decomposeTask(input));

  const schedule = (
    subTasks: ReadonlyArray<SubTask>,
  ): Effect.Effect<ReadonlyArray<SubTaskResult>, SubAgentError, ToolRequirements | Scope.Scope> =>
    scheduleSubTasks(subTasks, executor, maxConcurrency ?? DEFAULT_MAX_CONCURRENCY);

  const aggregate = (
    results: ReadonlyArray<SubTaskResult>,
    subtasks: ReadonlyArray<SubTask>,
  ): Effect.Effect<CoordinationReport, never> =>
    Effect.sync(() => aggregateResults(results, subtasks));

  const coordinate = (
    input: TaskDecompositionInput,
  ): Effect.Effect<CoordinationReport, SubAgentError, ToolRequirements | Scope.Scope> =>
    Effect.gen(function* () {
      const subtasks = yield* decompose(input);
      if (subtasks.length === 0) return aggregateResults([], []);
      const results = yield* schedule(subtasks);
      return aggregateResults(results, subtasks);
    });

  return { decompose, schedule, aggregate, coordinate };
}

/** 构造 Coordinator Live Layer（接收 CoordinatorConfig，返回 Layer<Coordinator>）。 */
export function makeCoordinatorLive(config: CoordinatorConfig): Layer.Layer<Coordinator> {
  return Layer.effect(
    Coordinator,
    Effect.sync(() => Coordinator.of(buildCoordinatorService(config))),
  );
}

/** 构造 Coordinator 实例（不通过 Layer，供闭包注入）。 */
export function makeCoordinator(config: CoordinatorConfig): CoordinatorService {
  return buildCoordinatorService(config);
}

/** coordinatorDelegate 类型 — 供 makeTeamMessageMethods 注入。 */
export type CoordinatorDelegate = (
  input: TaskDecompositionInput,
) => Effect.Effect<CoordinationReport, SubAgentError, ToolRequirements | Scope.Scope>;

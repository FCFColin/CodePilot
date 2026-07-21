// Coordinator + Orchestrator — 多智能体任务协调器 + SubAgent Live Layer 实现。
//
// 第一部分 Coordinator：任务分解 + 并行调度 + 结果汇总。
// 第二部分 Orchestrator：SubAgentService Live Layer（spawn/spawnParallel 实现 +
//   ActiveTrackerLive/SubagentRegistryLive/makeResearchSubagent/makeSubAgentFullLayer）。
import { Context, Effect, Layer, Ref, Stream, Scope, Either } from 'effect';
import type { ToolRequirements } from '@codepilot/tool';
import type { CacheSafeParams } from '@codepilot/llm';
import {
  AgentLoopService,
  makeAgentLoopLive,
  SessionStore,
  type Provider,
  type ToolRegistry,
  type AgentEvent,
} from '../agent';
import type { AgentDefinition } from '../agent/agent-registry';
import { SessionStoreTestLive } from '../session/store';
import { AgentEventBusTestLive } from '../agent/event-bus';
import { makeDrizzleDbLive } from '@codepilot/db';
import {
  DEFAULT_MAX_ITERATIONS,
  DEFAULT_MAX_TOOL_CALLS,
  DEFAULT_READONLY_TOOLS,
  DEFAULT_SUBAGENT_SYSTEM_PROMPT,
  RESEARCH_SYSTEM_PROMPT,
  SubAgentError,
  type RunInfo,
  type SubAgentProtocol,
  type SubAgentResult,
  type SubAgentTask,
} from './types';
import {
  ActiveTrackerService,
  SubAgentService,
  SubagentRegistryService,
  makeTeamMessageMethods,
  type AgentMessage,
  type Team,
} from './service';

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
 * 返回结果按原始 subTasks 顺序排序。
 */
function scheduleSubTasks(
  subTasks: ReadonlyArray<SubTask>,
  executor: SubTaskExecutor,
): Effect.Effect<ReadonlyArray<SubTaskResult>, SubAgentError, ToolRequirements | Scope.Scope> {
  return Effect.gen(function* () {
    if (subTasks.length === 0) return [] as const;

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
              toExecute.map((st) => executor.execute(st)),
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
  const { executor } = config;

  const decompose = (
    input: TaskDecompositionInput,
  ): Effect.Effect<ReadonlyArray<SubTask>, SubAgentError> =>
    Effect.sync(() => decomposeTask(input));

  const schedule = (
    subTasks: ReadonlyArray<SubTask>,
  ): Effect.Effect<ReadonlyArray<SubTaskResult>, SubAgentError, ToolRequirements | Scope.Scope> =>
    scheduleSubTasks(subTasks, executor);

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

// ============================================================================
// Orchestrator — 工具过滤 + Live Layer + ResearchSubagent
// ============================================================================

/** 创建工具注册表的过滤视图（对应 Python ToolRegistry.subset），仅暴露 allowedNames 中的工具。 */
export function filterToolRegistry(
  registry: ToolRegistry,
  allowedNames: ReadonlyArray<string>,
): ToolRegistry {
  const allowed = new Set(allowedNames);
  return {
    get: (name: string) => (allowed.has(name) ? registry.get(name) : undefined),
    list: () => registry.list().filter((t) => allowed.has(t.name)),
    filterByPolicy: (opts: { readonly readonly: boolean }) =>
      registry.filterByPolicy(opts).filter((t) => allowed.has(t.name)),
    formatToolsForLLM: () =>
      registry
        .list()
        .filter((t) => allowed.has(t.name))
        .map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: { type: 'object', properties: {} },
        })),
  };
}

/** 收集 AgentEvent 流中的 text_delta 事件，拼接为最终文本。遇到 error 事件且无 text → 抛 SubAgentError。 */
function collectFinalText(
  stream: Stream.Stream<AgentEvent, never, ToolRequirements>,
): Effect.Effect<string, SubAgentError, ToolRequirements> {
  return Effect.gen(function* () {
    let text = '';
    let errorMsg: string | null = null;
    yield* stream.pipe(
      Stream.runForEach((ev: AgentEvent) =>
        Effect.sync(() => {
          switch (ev.type) {
            case 'text_delta':
              text += ev.text;
              break;
            case 'error':
              errorMsg = ev.error;
              break;
            default:
              break;
          }
        }),
      ),
    );
    if (errorMsg !== null && text === '') {
      return yield* Effect.fail(new SubAgentError({ message: errorMsg }));
    }
    return text;
  });
}

/** 子代理名称计数器（对应 Python f"subagent-{id(task_def) % 10000}"）。 */
const subagentIdCounterRef = Effect.runSync(Ref.make(0));
const generateSubagentName = Ref.modify(subagentIdCounterRef, (n) => {
  const next = (n + 1) % 10000;
  return [`subagent-${next}`, next] as const;
});

// ============================================================================
// 共享 helper：构造独立子 AgentLoop Layer + 运行 subProgram（spawnImpl /
// spawnWithoutTracker / makeResearchSubagent 共用，避免重复实现）
// ============================================================================

interface SubAgentRunConfig {
  readonly provider: Provider;
  readonly toolRegistry: ToolRegistry;
  readonly modelId?: string;
}

interface SubAgentRunTask {
  readonly task: string;
  readonly systemPrompt?: string;
  readonly toolNames?: ReadonlyArray<string>;
  readonly maxToolCalls?: number;
  readonly maxIterations?: number;
}

/**
 * 在独立 Layer 中运行子 AgentLoop：构造 SessionStore + AgentEventBus + DrizzleDbService
 * deps，调用 svc.run + collectFinalText，返回最终文本。
 *
 * error 通道声明为 unknown：subProgram 失败可能来自 SessionStore/AgentLoopService/DrizzleDb 等，
 * 类型不固定。spawnImpl/spawnWithoutTracker 用 Effect.either 捕获；
 * makeResearchSubagent.run 用 Effect.mapError 转换为 SubAgentError。
 */
function runIsolatedAgentLoop(
  config: SubAgentRunConfig,
  taskDef: SubAgentRunTask,
): Effect.Effect<string, unknown, ToolRequirements | Scope.Scope> {
  return Effect.gen(function* () {
    const toolNames = taskDef.toolNames ?? DEFAULT_READONLY_TOOLS;
    const filteredTools = filterToolRegistry(config.toolRegistry, toolNames);
    const subConfig = {
      provider: config.provider,
      toolRegistry: filteredTools,
      maxToolCallsPerTurn: taskDef.maxToolCalls ?? DEFAULT_MAX_TOOL_CALLS,
      maxIterations: taskDef.maxIterations ?? DEFAULT_MAX_ITERATIONS,
      systemPrompt: taskDef.systemPrompt ?? DEFAULT_SUBAGENT_SYSTEM_PROMPT,
      // P1-18: 透传 modelId，避免 SessionRunner "No model is selected"
      modelId: config.modelId ?? 'deepseek-chat',
    };

    // P1-19: Layer.provide（非 mergeAll）以将 SessionStore/AgentEventBus/DrizzleDbService
    // 注入 SubAgentLoopLive 构建期；mergeAll 不解析层间依赖，会导致 Service not found。
    const SubAgentLoopLive = makeAgentLoopLive(subConfig);
    const subDeps = Layer.mergeAll(
      SessionStoreTestLive,
      AgentEventBusTestLive,
      makeDrizzleDbLive({ url: 'file::memory:' }),
    );
    const subLayer = Layer.mergeAll(Layer.provide(SubAgentLoopLive, subDeps), subDeps);

    const subProgram = Effect.gen(function* () {
      const store = yield* SessionStore;
      const sid = yield* store.create();
      const svc = yield* AgentLoopService;
      const stream = yield* svc.run({ userInput: taskDef.task, sessionId: sid });
      return yield* collectFinalText(stream);
    });

    return yield* subProgram.pipe(Effect.provide(subLayer));
  });
}

/** 将非 SubAgentError 错误转换为 SubAgentError（保留原错误为 cause）。 */
function toSubAgentError(e: unknown): SubAgentError {
  return e instanceof SubAgentError
    ? e
    : new SubAgentError({
        message: e instanceof Error ? e.message : String(e),
        cause: e,
      });
}

/** 将 Effect.either 结果适配为 SubAgentResult（success/failure 二选一）。 */
function toSubAgentResult(task: string, result: Either.Either<string, unknown>): SubAgentResult {
  return result._tag === 'Left'
    ? {
        task,
        success: false,
        output: '',
        error: (result.left as { message?: string }).message ?? String(result.left),
      }
    : { task, success: true, output: result.right };
}

// ============================================================================
// ActiveTrackerLive — 对应 Python ActiveTracker + get_tracker
// ============================================================================

/** ActiveTrackerService Live 实现。Ref<ReadonlyArray<RunInfo>> 替代 threading.Lock。 */
export const ActiveTrackerLive = Layer.effect(
  ActiveTrackerService,
  Effect.gen(function* () {
    const runsRef = yield* Ref.make<ReadonlyArray<RunInfo>>([]);

    const begin = (name: string): Effect.Effect<Effect.Effect<void>> =>
      Effect.gen(function* () {
        const info: RunInfo = { name, startedAt: Date.now() };
        yield* Ref.update(runsRef, (runs) => [...runs, info]);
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
      const names = new Set(runs.map((r) => r.name));
      return Array.from(names).sort();
    });

    return ActiveTrackerService.of({ begin, active, activeCount, activeNames });
  }),
);

// ============================================================================
// SubagentRegistryLive — 对应 Python SubagentRegistry + get_default
// ============================================================================

/** SubagentRegistryService Live 实现（Ref<Map<string, SubAgentProtocol>>）。 */
export const SubagentRegistryLive = Layer.effect(
  SubagentRegistryService,
  Effect.gen(function* () {
    const agentsRef = yield* Ref.make<Map<string, SubAgentProtocol>>(new Map());

    const register = (agent: SubAgentProtocol): Effect.Effect<void> =>
      Ref.update(agentsRef, (map) => {
        const next = new Map(map);
        next.set(agent.name, agent);
        return next;
      });

    const get = (name: string): Effect.Effect<SubAgentProtocol | null> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(agentsRef);
        return map.get(name) ?? null;
      });

    const list = Effect.gen(function* () {
      const map = yield* Ref.get(agentsRef);
      return Array.from(map.values());
    });

    const names = Effect.gen(function* () {
      const map = yield* Ref.get(agentsRef);
      return Array.from(map.keys()).sort();
    });

    return SubagentRegistryService.of({ register, get, list, names });
  }),
);

// ============================================================================
// SubAgentService Live Layer 构造器
// ============================================================================

/** SubAgent 编排器配置（对应 Python SubAgentOrchestrator 构造参数）。 */
export interface SubAgentOrchestratorConfig {
  readonly provider: Provider;
  readonly toolRegistry: ToolRegistry;
  /** 默认模型 ID（P1-18: 透传到 makeAgentLoopLive，避免 "No model is selected"）。 */
  readonly modelId?: string;
}

/**
 * 构造 SubAgentService Live Layer（对应 Python SubAgentOrchestrator 实例化）。
 * 此 Layer 不在构造时捕获 ActiveTrackerService，而是在 spawn/spawnParallel 被调用时
 * 再解析依赖（参考 AgentLoopService.run 的 R=SessionStore 模式）。
 */
export function makeSubAgentOrchestratorLive(
  config: SubAgentOrchestratorConfig,
): Layer.Layer<SubAgentService> {
  return Layer.effect(
    SubAgentService,
    Effect.gen(function* () {
      const teamsRef = yield* Ref.make<Map<string, Team>>(new Map());
      const messagesRef = yield* Ref.make<Map<string, AgentMessage[]>>(new Map());

      // spawn 实现（对应 Python SubAgentOrchestrator.spawn）。
      // ActiveTrackerService 在调用时解析（R 参数），而非 Layer 构造时捕获。
      const spawnImpl = (
        taskDef: SubAgentTask,
      ): Effect.Effect<
        SubAgentResult,
        SubAgentError,
        ActiveTrackerService | ToolRequirements | Scope.Scope
      > =>
        Effect.gen(function* () {
          const tracker = yield* ActiveTrackerService;
          const name = yield* generateSubagentName;
          const done = yield* tracker.begin(name);
          const result = yield* runIsolatedAgentLoop(config, taskDef).pipe(Effect.either);
          yield* done; // 对应 Python finally: done()
          return toSubAgentResult(taskDef.task, result);
        });

      // Coordinator 用 SubTaskExecutor：不经过 ActiveTrackerService（coordinator 内部不追踪状态）。
      const spawnWithoutTracker = (
        taskDef: SubAgentTask,
      ): Effect.Effect<SubAgentResult, SubAgentError, ToolRequirements | Scope.Scope> =>
        Effect.gen(function* () {
          const result = yield* runIsolatedAgentLoop(config, taskDef).pipe(Effect.either);
          return toSubAgentResult(taskDef.task, result);
        });

      // 将 SubTask 转为 SubAgentTask 执行，再将 SubAgentResult 适配为 SubTaskResult。
      // Task P1-5: 透传 subTask.cacheSafeParams 到 SubAgentTask，
      // 使 fork 出的子 agent 共享父 prompt cache 前缀。
      const executor: SubTaskExecutor = {
        execute: (subTask: SubTask) =>
          spawnWithoutTracker({
            task: subTask.goal,
            cacheSafeParams: subTask.cacheSafeParams,
          }).pipe(
            Effect.map((result): SubTaskResult => ({
              subTaskId: subTask.id,
              status: result.success ? 'success' : 'failure',
              output: result.success ? result.output : undefined,
              error: result.success ? undefined : result.error,
            })),
          ),
      };

      const coordinator = makeCoordinator({ executor });
      const coordinatorDelegate = coordinator.coordinate;
      const teamMessageMethods = makeTeamMessageMethods(teamsRef, messagesRef, coordinatorDelegate);

      // spawnParallel：Effect.forEach + concurrency:"unbounded" 等价 asyncio.gather
      const spawnParallelImpl = (
        tasks: ReadonlyArray<SubAgentTask>,
      ): Effect.Effect<
        ReadonlyArray<SubAgentResult>,
        SubAgentError,
        ActiveTrackerService | ToolRequirements | Scope.Scope
      > =>
        Effect.gen(function* () {
          if (tasks.length === 0) return [] as const;
          return yield* Effect.forEach(tasks, (task) => spawnImpl(task), {
            concurrency: 'unbounded',
          });
        });

      return SubAgentService.of({
        spawn: spawnImpl,
        spawnParallel: spawnParallelImpl,
        ...teamMessageMethods,
      });
    }),
  );
}

// ============================================================================
// ResearchSubagent 工厂（对应 Python research.py ResearchSubagent）
// ============================================================================

/** ResearchSubagent 配置（对应 Python ResearchSubagent.__init__ 参数）。 */
export interface ResearchSubagentConfig {
  readonly provider: Provider;
  readonly toolRegistry: ToolRegistry;
  readonly systemPrompt?: string;
  readonly maxToolCalls?: number;
  readonly maxIterations?: number;
  readonly modelId?: string;
}

/**
 * 构造研究子代理（对应 Python ResearchSubagent 实例）。
 * 实现 SubAgentProtocol 接口，name="research"，拥有独立的上下文窗口和只读工具子集。
 * 与 Python 版一致：默认 max_tool_calls=8（比 SubAgentTask 默认值 10 更小）、
 * max_iterations=15、max_context_tokens=32000、工具集=DEFAULT_READONLY_TOOLS。
 */
export function makeResearchSubagent(config: ResearchSubagentConfig): SubAgentProtocol {
  const systemPrompt = config.systemPrompt ?? RESEARCH_SYSTEM_PROMPT;
  const maxToolCalls = config.maxToolCalls ?? 8;
  const maxIterations = config.maxIterations ?? 15;

  return {
    name: 'research',
    description:
      'Investigate the codebase or filesystem and return a focused answer. ' +
      'Use this for research questions instead of reading files yourself.',

    run: (task: string): Effect.Effect<string, SubAgentError, ToolRequirements | Scope.Scope> =>
      // P1-19: mapError 必须在 provide 之后，以捕获 makeDrizzleDbLive 引入的
      // DrizzleDbError 并统一转换为 SubAgentError。
      runIsolatedAgentLoop(config, {
        task,
        systemPrompt,
        toolNames: DEFAULT_READONLY_TOOLS,
        maxToolCalls,
        maxIterations,
      }).pipe(Effect.mapError(toSubAgentError)),
  };
}

// ============================================================================
// 完整装配 Layer（SubAgentService + ActiveTrackerService + SubagentRegistryService）
// ============================================================================

/** 合并 SubAgentService + ActiveTrackerService + SubagentRegistryService 的完整 Layer。 */
export function makeSubAgentFullLayer(
  config: SubAgentOrchestratorConfig,
): Layer.Layer<SubAgentService | ActiveTrackerService | SubagentRegistryService> {
  const orchestratorLive = makeSubAgentOrchestratorLive(config);
  return Layer.mergeAll(orchestratorLive, ActiveTrackerLive, SubagentRegistryLive);
}

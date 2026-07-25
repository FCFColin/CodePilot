// Orchestrator Live Layer — ActiveTrackerLive + SubagentRegistryLive +
// SubAgentService Live + ResearchSubagent + 完整装配 Layer。
//
// 从 coordinator.ts 拆分（codebase-slim-v3 Phase 6 Task 6.1）。
// 依赖 coordinator-core.ts（makeCoordinator / SubTask / SubTaskExecutor / SubTaskResult）
// 和 orchestrator-helpers.ts（runIsolatedAgentLoop / toSubAgentError / toSubAgentResult）。
//
// 职责：
// - ActiveTrackerLive：运行中子代理追踪 Layer
// - SubagentRegistryLive：子代理注册表 Layer
// - makeSubAgentOrchestratorLive：SubAgentService Live Layer（spawn/spawnParallel）
// - makeResearchSubagent：研究子代理工厂
// - makeSubAgentFullLayer：完整装配 Layer
import { Effect, Layer, Ref, type Scope } from 'effect';
import type { ToolRequirements } from '../tool-framework';
import type { Provider, ToolRegistry } from '../agent';
import { TelemetryService, GEN_AI_ATTRIBUTES } from '../telemetry';
import {
  DEFAULT_MAX_CONCURRENCY,
  DEFAULT_MAX_TOTAL_SUBAGENTS,
  DEFAULT_READONLY_TOOLS,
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
import type { SubTask, SubTaskExecutor, SubTaskResult } from './coordinator-core';
import { makeCoordinator } from './coordinator-core';
import {
  runIsolatedAgentLoop,
  toSubAgentError,
  toSubAgentResult,
} from './orchestrator-helpers';

// ============================================================================
// 子代理名称计数器（对应 Python f"subagent-{id(task_def) % 10000}"）
// ============================================================================

const subagentIdCounterRef = Effect.runSync(Ref.make(0));
const generateSubagentName = Ref.modify(subagentIdCounterRef, (n) => {
  const next = (n + 1) % 10000;
  return [`subagent-${next}`, next] as const;
});

// ============================================================================
// 子代理 telemetry span 辅助 (P3-A-4: parent/child span 关联)
// ============================================================================

/**
 * 为子代理执行包裹 telemetry span (P3-A-4, ADR-001)。
 *
 * 通过 Effect.serviceOption 可选消费 TelemetryService:
 * - 已装配: 创建 child span, 记录子代理属性 (name/task/success/duration)
 * - 未装配: no-op, 直接执行 effect (不阻断主循环)
 *
 * trace context 传播: traceContextRef FiberRef 自动向子 fiber 传播,
 * TelemetryOtlpLive.startSpan 从 getTraceContext() 继承 traceId/parentSpanId,
 * 实现父→子 span 关联 (跨 agent 规划/工具调用/下游服务的完整执行路径)。
 *
 * 记录的 GenAI 语义约定属性:
 * - gen_ai.operation.name = "subagent"
 * - gen_ai.system = "codepilot"
 * - subagent.name / subagent.task / subagent.success / subagent.duration_ms
 */
function withSubagentSpan<A, E, R>(
  name: string,
  task: string,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> {
  return Effect.gen(function* () {
    const opt = yield* Effect.serviceOption(TelemetryService);
    if (opt._tag === 'None') return yield* effect;
    const tel = opt.value;
    // startSpan 失败时降级为无 span 执行 (telemetry 不阻断业务)
    const spanEither = yield* tel
      .startSpan('subagent.spawn', {
        [GEN_AI_ATTRIBUTES.OPERATION_NAME]: 'subagent',
        [GEN_AI_ATTRIBUTES.SYSTEM]: 'codepilot',
        'subagent.name': name,
        'subagent.task': task,
      })
      .pipe(Effect.either);
    if (spanEither._tag === 'Left') return yield* effect;
    const span = spanEither.right;
    const start = Date.now();
    return yield* effect.pipe(
      Effect.tapError((err) =>
        Effect.gen(function* () {
          yield* span.setAttribute('subagent.success', 'false');
          yield* span.setAttribute('subagent.duration_ms', String(Date.now() - start));
          yield* span.recordException(err);
        }).pipe(Effect.catchAll(() => Effect.void)),
      ),
      Effect.tap(() =>
        Effect.gen(function* () {
          yield* span.setAttribute('subagent.success', 'true');
          yield* span.setAttribute('subagent.duration_ms', String(Date.now() - start));
        }).pipe(Effect.catchAll(() => Effect.void)),
      ),
      Effect.ensuring(span.end().pipe(Effect.catchAll(() => Effect.void))),
    );
  });
}

// ============================================================================
// ActiveTrackerLive — 对应 Python ActiveTracker + get_tracker
// ============================================================================

/** ActiveTrackerLive 配置（P0-B: 总数配额）。 */
export interface ActiveTrackerConfig {
  /** 同时活跃子代理上限，超出时 begin 返回 SubAgentError('quota_exceeded')。 */
  readonly maxTotalSubAgents?: number;
}

/**
 * ActiveTrackerService Live 工厂（P0-B: 支持总数配额检查）。
 * Ref<ReadonlyArray<RunInfo>> 替代 threading.Lock。
 * begin 在活跃数 ≥ maxTotalSubAgents 时 fail SubAgentError(code='quota_exceeded')。
 */
export function makeActiveTrackerLive(
  config: ActiveTrackerConfig = {},
): Layer.Layer<ActiveTrackerService> {
  const maxTotal = config.maxTotalSubAgents ?? DEFAULT_MAX_TOTAL_SUBAGENTS;
  return Layer.effect(
    ActiveTrackerService,
    Effect.gen(function* () {
      const runsRef = yield* Ref.make<ReadonlyArray<RunInfo>>([]);

      const begin = (
        name: string,
      ): Effect.Effect<Effect.Effect<void>, SubAgentError> =>
        Effect.gen(function* () {
          const current = yield* Ref.get(runsRef);
          if (current.length >= maxTotal) {
            return yield* Effect.fail(
              new SubAgentError({
                message:
                  `quota_exceeded: 活跃子代理数 ${current.length} 已达上限 ${maxTotal}` +
                  `，无法启动新子代理 "${name}"`,
                code: 'quota_exceeded',
              }),
            );
          }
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
}

/**
 * 默认 ActiveTrackerLive（maxTotalSubAgents=16）。
 * 保留向后兼容：现有 `Effect.provide(program, ActiveTrackerLive)` 调用零改动。
 */
export const ActiveTrackerLive = makeActiveTrackerLive();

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
  /** P0-B: 单次 spawnParallel / coordinate 内最大并行子代理数（默认 4）。 */
  readonly maxConcurrency?: number;
  /** P0-B: ActiveTracker 同时追踪的活跃子代理总数上限（默认 16）。 */
  readonly maxTotalSubAgents?: number;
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
          // P3-A-4: 包裹 telemetry span, 记录子代理属性 + parent/child trace 关联
          const result = yield* withSubagentSpan(
            name,
            taskDef.task,
            runIsolatedAgentLoop(config, taskDef),
          ).pipe(Effect.either);
          yield* done; // 对应 Python finally: done()
          return toSubAgentResult(taskDef.task, result);
        });

      // Coordinator 用 SubTaskExecutor：不经过 ActiveTrackerService（coordinator 内部不追踪状态）。
      const spawnWithoutTracker = (
        taskDef: SubAgentTask,
      ): Effect.Effect<SubAgentResult, SubAgentError, ToolRequirements | Scope.Scope> =>
        Effect.gen(function* () {
          // P3-A-4: 包裹 telemetry span, 记录子代理属性 + parent/child trace 关联
          const result = yield* withSubagentSpan(
            'subagent.coordinated',
            taskDef.task,
            runIsolatedAgentLoop(config, taskDef),
          ).pipe(Effect.either);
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

      const coordinator = makeCoordinator({
        executor,
        maxConcurrency: config.maxConcurrency,
      });
      const coordinatorDelegate = coordinator.coordinate;
      const teamMessageMethods = makeTeamMessageMethods(teamsRef, messagesRef, coordinatorDelegate);

      // P0-3: 信号量在实例创建时创建一次，所有 spawnParallel 调用共享。
      // 修复 per-call 缺陷：原实现在 spawnParallelImpl 函数体内创建信号量，
      // 导致两次并发调用 spawnParallel 会创建两个独立信号量，
      // 实际并发度为 2×maxConcurrency 而非 maxConcurrency。
      // 通过将信号量提升到 makeSubAgentOrchestratorLive 的 Effect.gen 作用域，
      // 通过闭包共享给所有 spawnParallel 调用，保证全局并发度 ≤ maxConcurrency。
      const maxConcurrency = config.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY;
      const sem = yield* Effect.makeSemaphore(maxConcurrency);

      // P0-B: spawnParallel 用 Effect.makeSemaphore 限制实际并行度。
      // 外层 concurrency:'unbounded' 让所有任务并发启动（立即占用 fiber），
      // 但 sem.withPermits(1) 使每个 spawnImpl 在获得许可前阻塞，
      // 实际同时执行的子代理数 ≤ maxConcurrency。
      // withPermits 在 success/failure/interruption 时均释放许可（Effect 资源管理保证）。
      const spawnParallelImpl = (
        tasks: ReadonlyArray<SubAgentTask>,
      ): Effect.Effect<
        ReadonlyArray<SubAgentResult>,
        SubAgentError,
        ActiveTrackerService | ToolRequirements | Scope.Scope
      > =>
        Effect.gen(function* () {
          if (tasks.length === 0) return [] as const;
          return yield* Effect.forEach(
            tasks,
            (task) => sem.withPermits(1)(spawnImpl(task)),
            { concurrency: 'unbounded' },
          );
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
      // P3-A-4: 包裹 telemetry span, 记录研究子代理属性 + parent/child trace 关联
      withSubagentSpan('research', task, runIsolatedAgentLoop(config, {
        task,
        systemPrompt,
        toolNames: DEFAULT_READONLY_TOOLS,
        maxToolCalls,
        maxIterations,
      })).pipe(Effect.mapError(toSubAgentError)),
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
  // P0-B: 透传 maxTotalSubAgents 到 ActiveTrackerLive，启用配额检查。
  const trackerLive = makeActiveTrackerLive({
    maxTotalSubAgents: config.maxTotalSubAgents,
  });
  return Layer.mergeAll(orchestratorLive, trackerLive, SubagentRegistryLive);
}

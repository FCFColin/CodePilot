// SubAgentService — 子代理编排核心服务（全盘 Effect-TS / ADR-024）。
//
// 对应 Python: codepilot/subagent/orchestrator.py(SubAgentOrchestrator)
//           + codepilot/subagent/tracker.py(ActiveTracker)
//           + codepilot/subagent/registry.py(SubagentRegistry)
//
// 设计要点：
// - SubAgentService: 主编排服务，提供 spawn / spawnParallel（对应 Python SubAgentOrchestrator）
// - ActiveTrackerService: 追踪运行中子代理（对应 Python ActiveTracker，threading.Lock → Ref）
// - SubagentRegistryService: 注册表（对应 Python SubagentRegistry + get_default/set_default）
//
// 并行执行：Python asyncio.gather → Effect.forEach(tasks, fn, { concurrency: "unbounded" })
// （来源：T4.1-asyncio-to-effect.md 第一节 + 第四节 4.2「典型重构模式」）
//
// 状态管理：Python threading.Lock → Effect Ref（Fiber 安全的原子引用）
// （来源：T4.1-asyncio-to-effect.md 第一节「asyncio.Lock → Semaphore.make(1) / Ref」）
import { Context, Effect } from "effect"
import type {
  RunInfo,
  SubAgentError,
  SubAgentProtocol,
  SubAgentResult,
  SubAgentTask,
} from "./types"

// ============================================================================
// SubAgentService — 子代理编排服务（对应 Python SubAgentOrchestrator）
// ============================================================================

/**
 * SubAgentService — 子代理编排核心服务。
 *
 * 管理子代理的创建、配置和并行执行。
 * 子 Agent 复用 AgentLoopService 但使用独立的配置（工具池、system prompt、限额）。
 *
 * 用法：
 * ```ts
 * const svc = yield* SubAgentService
 * // 单任务
 * const result = yield* svc.spawn({ task: "查找所有 TODO 注释" })
 * // 并行多任务
 * const results = yield* svc.spawnParallel([
 *   { task: "分析模块A" },
 *   { task: "分析模块B" },
 * ])
 * ```
 *
 * spawnParallel 内部使用 Effect.forEach 并行执行（等价 Python asyncio.gather），
 * 结果按输入顺序返回。
 *
 * 设计模式：spawn/spawnParallel 的 R 包含 ActiveTrackerService，在调用时解析
 * （与 AgentLoopService.run 的 R=SessionStore 模式一致）。
 * Layer 本身无构建时依赖，Layer.merge(SubAgentLive, ActiveTrackerLive) 即可装配。
 */
export class SubAgentService extends Context.Tag("SubAgentService")<
  SubAgentService,
  {
    /**
     * 执行单个子代理任务（对应 Python SubAgentOrchestrator.spawn）。
     *
     * 内部捕获 agent loop 错误并转为 SubAgentResult(success=false)，
     * 与 Python 版语义一致。SubAgentError 仅用于配置错误等不可恢复场景。
     *
     * 依赖 ActiveTrackerService（运行时追踪子代理状态）。
     */
    readonly spawn: (
      task: SubAgentTask,
    ) => Effect.Effect<SubAgentResult, SubAgentError, ActiveTrackerService>

    /**
     * 并行执行多个子代理任务（对应 Python SubAgentOrchestrator.spawn_parallel）。
     *
     * 使用 Effect.forEach + concurrency:"unbounded" 实现并行（等价 asyncio.gather）。
     * 所有子代理同时启动，结果按输入顺序返回。
     * 空数组返回空数组。
     *
     * 依赖 ActiveTrackerService（运行时追踪子代理状态）。
     */
    readonly spawnParallel: (
      tasks: ReadonlyArray<SubAgentTask>,
    ) => Effect.Effect<
      ReadonlyArray<SubAgentResult>,
      SubAgentError,
      ActiveTrackerService
    >
  }
>() {}

// ============================================================================
// ActiveTrackerService — 运行中子代理追踪器（对应 Python ActiveTracker）
// ============================================================================

/**
 * ActiveTrackerService — 追踪正在运行的子代理。
 *
 * 对应 Python ActiveTracker（threading.Lock 保护 _runs 列表）。
 * TS 版用 Ref<ReadonlyArray<RunInfo>> 替代（Effect Fiber 安全的原子引用）。
 *
 * begin 返回一个结束回调 Effect，调用后从活跃列表中移除该子代理。
 * 用法：
 * ```ts
 * const tracker = yield* ActiveTrackerService
 * const done = yield* tracker.begin("subagent-42")
 * try {
 *   // ... 执行子代理任务 ...
 * } finally {
 *   yield* done  // 标记结束
 * }
 * ```
 */
export class ActiveTrackerService extends Context.Tag("ActiveTrackerService")<
  ActiveTrackerService,
  {
    /** 标记子代理开始执行，返回结束回调 Effect。 */
    readonly begin: (
      name: string,
    ) => Effect.Effect<Effect.Effect<void>>
    /** 返回当前运行中的子代理列表（快照）。 */
    readonly active: Effect.Effect<ReadonlyArray<RunInfo>>
    /** 返回当前运行中的子代理数量。 */
    readonly activeCount: Effect.Effect<number>
    /** 返回当前运行中的子代理名称（去重排序）。 */
    readonly activeNames: Effect.Effect<ReadonlyArray<string>>
  }
>() {}

// ============================================================================
// SubagentRegistryService — 子代理注册表（对应 Python SubagentRegistry）
// ============================================================================

/**
 * SubagentRegistryService — 子代理注册表。
 *
 * 对应 Python SubagentRegistry（register/get/list/names）+ get_default/set_default。
 * TS 版用 Context.Tag 服务 + Ref<Map> 实现，get_default 由 Layer 装配承担。
 *
 * 管理已注册的 SubAgentProtocol 实例（如 ResearchSubagent），
 * 供主 Agent 通过名称查找并调用。
 */
export class SubagentRegistryService extends Context.Tag("SubagentRegistryService")<
  SubagentRegistryService,
  {
    /** 注册子代理。同名覆盖。 */
    readonly register: (
      agent: SubAgentProtocol,
    ) => Effect.Effect<void>
    /** 按名称查找子代理，未找到返回 null。 */
    readonly get: (
      name: string,
    ) => Effect.Effect<SubAgentProtocol | null>
    /** 列出所有已注册子代理。 */
    readonly list: Effect.Effect<ReadonlyArray<SubAgentProtocol>>
    /** 返回所有子代理名称（排序后）。 */
    readonly names: Effect.Effect<ReadonlyArray<string>>
  }
>() {}

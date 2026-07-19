// Coordinator + Orchestrator — 多智能体任务协调器 + SubAgent Live Layer 实现。
//
// 本文件由 codebase-deep-slim-v2 Task 3.2 合并 `coordinator.ts` + `orchestrator.ts` 而来，
// 保留两个模块的全部公开 API 与语义。两部分通过内部函数直接复用（无需跨文件 import）。
//
// === 第一部分：Coordinator（Task 23） ===
// 提供三大能力：
// 1. 任务分解（decompose）：基于规则将复杂任务拆分为子任务，按 agent 能力匹配
// 2. 并行调度（schedule）：拓扑分层 + Effect.all 并行执行无依赖子任务，串行执行有依赖子任务
// 3. 结果汇总（aggregate）：统计 success/failure/skipped 计数，生成 summary
//
// 设计要点：
// - 采用 Effect-TS Context.Tag + Service 模式（与 SubAgentService / AgentRegistry 一致）
// - 通过 SubTaskExecutor 抽象执行子任务，避免与 SubAgentService 循环依赖
// - makeCoordinatorLive 为 Layer.effect 工厂，makeCoordinator 为实例工厂（供闭包注入）
// - 所有错误用现有 SubAgentError（Schema.TaggedError）
//
// 集成路径：
// - service.ts: makeTeamMessageMethods 接收可选 coordinatorDelegate，coordinate 委托给它
// - 本文件第二部分（Orchestrator）构建 executor（封装 spawnImpl）+ CoordinatorLive，
//   将 coordinatorDelegate 传入 makeTeamMessageMethods
//
// === 第二部分：SubAgent Orchestrator — Live Layer 实现（全盘 Effect-TS / ADR-024） ===
//
//           + codepilot/subagent/tracker.py(ActiveTracker)
//           + codepilot/subagent/registry.py(SubagentRegistry + get_default)
//           + codepilot/subagent/research.py(ResearchSubagent)
//
// 关键迁移决策（来源：T4.1-asyncio-to-effect.md）：
// 1. asyncio.gather → Effect.forEach(tasks, fn, { concurrency: "unbounded" })
//    （第一节 + 第四节 4.2「ToolExecutor 并行/串行分组」）
// 2. threading.Lock → Ref（Fiber 安全的原子引用，Effect 单线程 + Fiber 调度）
// 3. 独立 ContextManager → 每个 spawn 创建独立的 AgentLoop Layer + SessionStore
//    （Python _create_agent_loop 构造独立 ContextManager + AgentLoop）
// 4. 子代理默认只读工具集 → filterToolRegistry 过滤（对应 Python tool_registry.subset）
import { Context, Effect, Layer, Ref, Stream, Scope } from "effect"
import type { ToolRequirements } from "@codepilot/tool"
import type { CacheSafeParams } from "@codepilot/llm"
import {
  AgentLoopService,
  makeAgentLoopLive,
  SessionStore,
  type Provider,
  type ToolRegistry,
  type ToolDefinition,
  type AgentEvent,
} from "../agent"
import type { AgentDefinition } from "../agent/agent-registry"
import { SessionStoreTestLive } from "../session/store"
import { AgentEventBusTestLive } from "../agent/event-bus"
import { makeDrizzleDbLive } from "@codepilot/db"
import {
  DEFAULT_MAX_CONTEXT_TOKENS,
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
} from "./types"
import {
  ActiveTrackerService,
  SubAgentService,
  SubagentRegistryService,
  makeTeamMessageMethods,
  type AgentMessage,
  type Team,
} from "./service"

// ============================================================================
// 第一部分：Coordinator 类型定义
// ============================================================================

/**
 * 任务分解输入。
 *
 * - task：复杂任务描述（可含多个子目标，按句号/换行/分号分割）
 * - availableAgents：可用 agent 列表（按 capabilities 匹配分配子任务）
 * - parentCacheSafeParams：父 agent 的 prompt cache 安全参数（Task P1-5）。
 *   提供时由 decompose 复制到每个 SubTask，fork 出的子 agent 共享父 cache 前缀，
 *   命中 Anthropic 5min/1h ephemeral cache。未提供时子任务无 cache 共享。
 */
export interface TaskDecompositionInput {
  readonly task: string
  readonly availableAgents: ReadonlyArray<AgentDefinition>
  readonly parentCacheSafeParams?: CacheSafeParams
}

/**
 * 子任务定义（decompose 输出 / schedule 输入）。
 *
 * - id：子任务唯一标识（"subtask-1" / "subtask-2" ...）
 * - goal：子任务目标文本
 * - assignedAgentId：指派的 agent ID（按 capabilities 匹配）
 * - dependsOn：依赖的前置子任务 ID 列表（空=无依赖，可并行）
 * - cacheSafeParams：父 agent 的 prompt cache 安全参数（Task P1-5）。
 *   由 decompose 从 TaskDecompositionInput.parentCacheSafeParams 复制，
 *   SubTaskExecutor 透传到 SubAgentTask，最终注入子 agent 的 LLMRequest。
 */
export interface SubTask {
  readonly id: string
  readonly goal: string
  readonly assignedAgentId: string
  readonly dependsOn: ReadonlyArray<string>
  readonly cacheSafeParams?: CacheSafeParams
}

/**
 * 子任务执行结果（schedule 输出 / aggregate 输入）。
 *
 * - status="success"：执行成功，output 为结果文本
 * - status="failure"：执行失败，error 为错误信息
 * - status="skipped"：因上游依赖失败而跳过，error 说明跳过原因
 */
export interface SubTaskResult {
  readonly subTaskId: string
  readonly status: "success" | "failure" | "skipped"
  readonly output?: string
  readonly error?: string
}

/**
 * 协调汇总报告（aggregate 输出 / coordinate 输出）。
 *
 * 包含子任务列表 + 结果列表 + 统计计数 + summary 字符串。
 * subtasks 字段供 SubAgentService.coordinate 适配为 CoordinateResult。
 */
export interface CoordinationReport {
  /** 子任务总数（= results.length）。 */
  readonly totalSubTasks: number
  /** 成功数。 */
  readonly successCount: number
  /** 失败数。 */
  readonly failureCount: number
  /** 跳过数（因上游失败而跳过）。 */
  readonly skippedCount: number
  /** 子任务列表（含分配信息，供调用方构造 CoordinateResult）。 */
  readonly subtasks: ReadonlyArray<SubTask>
  /** 子任务执行结果。 */
  readonly results: ReadonlyArray<SubTaskResult>
  /** 汇总摘要字符串。 */
  readonly summary: string
}

/**
 * 子任务执行器抽象（避免 Coordinator 与 SubAgentService 循环依赖）。
 *
 * 由调用方（本文件第二部分 Orchestrator）实现并注入到 makeCoordinatorLive / makeCoordinator。
 * 典型实现：封装 spawn 逻辑（不经过 ActiveTrackerService，coordinator 内部不追踪子代理状态），
 * 将 SubTask 转为 SubAgentTask 执行。
 *
 * R 通道包含 ToolRequirements | Scope.Scope（执行子任务时需要的工具依赖和资源作用域）。
 */
export interface SubTaskExecutor {
  readonly execute: (
    subTask: SubTask,
  ) => Effect.Effect<SubTaskResult, SubAgentError, ToolRequirements | Scope.Scope>
}

/**
 * Coordinator 构造配置。
 */
export interface CoordinatorConfig {
  /** 子任务执行器（由调用方注入，封装 spawn 逻辑）。 */
  readonly executor: SubTaskExecutor
}

// ============================================================================
// Coordinator Service — Context.Tag（SubTask 23.1 + 23.2 + 23.3）
// ============================================================================

/**
 * Coordinator Service — 多智能体任务协调器。
 *
 * 四个方法：
 * - decompose：任务分解（SubTask 23.1）
 * - schedule：并行调度（SubTask 23.2）
 * - aggregate：结果汇总（SubTask 23.3）
 * - coordinate：组合三步（decompose → schedule → aggregate）
 *
 * 用法：
 * ```ts
 * const coordinator = yield* Coordinator
 * const report = yield* coordinator.coordinate({ task, availableAgents })
 * ```
 */
export interface CoordinatorService {
  /** 任务分解：复杂任务 → 子任务列表（按能力匹配 + 拓扑排序）。纯函数，无 R 依赖。 */
  readonly decompose: (
    input: TaskDecompositionInput,
  ) => Effect.Effect<ReadonlyArray<SubTask>, SubAgentError>

  /**
   * 并行调度：子任务列表 → 执行结果（无依赖并行 + 有依赖串行）。
   * R 通道包含 ToolRequirements | Scope.Scope（执行子任务时需要的依赖）。
   */
  readonly schedule: (
    subTasks: ReadonlyArray<SubTask>,
  ) => Effect.Effect<ReadonlyArray<SubTaskResult>, SubAgentError, ToolRequirements | Scope.Scope>

  /** 结果汇总：执行结果 → 汇总报告（统计 + summary）。纯函数，无 R 依赖。 */
  readonly aggregate: (
    results: ReadonlyArray<SubTaskResult>,
    subtasks: ReadonlyArray<SubTask>,
  ) => Effect.Effect<CoordinationReport, never>

  /**
   * 组合协调：decompose → schedule → aggregate。
   * R 通道包含 ToolRequirements | Scope.Scope（schedule 步骤需要的依赖）。
   */
  readonly coordinate: (
    input: TaskDecompositionInput,
  ) => Effect.Effect<CoordinationReport, SubAgentError, ToolRequirements | Scope.Scope>
}

export class Coordinator extends Context.Tag("Coordinator")<
  Coordinator,
  CoordinatorService
>() {}

// ============================================================================
// SubTask 23.1: 任务分解逻辑
// ============================================================================

/**
 * 关键词 → capability 映射表（用于按任务描述关键词匹配 agent 能力）。
 *
 * 每条规则：包含任一关键词 → 匹配对应 capability。
 * 用于 decompose 中将子目标分配给具备对应能力的 agent。
 */
const KEYWORD_CAPABILITY_MAP: ReadonlyArray<{
  readonly keywords: ReadonlyArray<string>
  readonly capability: string
}> = [
  { keywords: ["test", "测试", "spec", "单元测试"], capability: "test-generation" },
  { keywords: ["review", "审查", "评审", "code review"], capability: "code-review" },
  { keywords: ["doc", "文档", "readme", "注释"], capability: "documentation" },
  { keywords: ["refactor", "重构", "重写", "优化"], capability: "refactoring" },
  { keywords: ["research", "调研", "调查", "分析"], capability: "research" },
  { keywords: ["fix", "bug", "修复", "缺陷"], capability: "debugging" },
  { keywords: ["build", "构建", "编译", "打包"], capability: "build" },
  { keywords: ["deploy", "部署", "发布", "上线"], capability: "deployment" },
  { keywords: ["security", "安全", "漏洞", "审计"], capability: "security" },
]

/** 依赖指示关键词（出现则当前子任务依赖前一个子任务）。 */
const DEPENDENCY_KEYWORDS: ReadonlyArray<string> = [
  "然后",
  "接着",
  "之后",
  "随后",
  "再",
  "最后",
  "then",
  "after",
  "next",
  "finally",
]

/**
 * 从任务描述提取子目标（按句号/换行/分号分割）。
 *
 * 分割后过滤空串；若全为空（如单句无标点的任务），返回 [task] 单元素。
 */
function extractSubGoals(task: string): string[] {
  const parts = task
    .split(/[。.\n;；!！?？]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
  return parts.length > 0 ? parts : [task.trim()].filter((s) => s.length > 0)
}

/**
 * 按 capability 关键词匹配 agent。
 *
 * 遍历 KEYWORD_CAPABILITY_MAP，找到第一个关键词命中且存在对应能力 agent 的规则。
 * 返回匹配的 agent；若无任何匹配，返回 undefined。
 */
function matchAgentByCapability(
  agents: ReadonlyArray<AgentDefinition>,
  goal: string,
): AgentDefinition | undefined {
  const lowerGoal = goal.toLowerCase()
  for (const { keywords, capability } of KEYWORD_CAPABILITY_MAP) {
    if (keywords.some((kw) => lowerGoal.includes(kw.toLowerCase()))) {
      const matched = agents.find((a) => a.capabilities?.includes(capability))
      if (matched !== undefined) return matched
    }
  }
  return undefined
}

/**
 * 检测子任务的依赖关系。
 *
 * 简化规则：若 goal 包含依赖关键词（"然后"/"接着"/"then" 等），
 * 则依赖前一个子任务（prevIds 最后一个）。否则无依赖。
 */
function detectDependency(
  goal: string,
  prevSubTaskIds: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const lowerGoal = goal.toLowerCase()
  if (DEPENDENCY_KEYWORDS.some((kw) => lowerGoal.includes(kw.toLowerCase()))) {
    return prevSubTaskIds.length > 0 ? [prevSubTaskIds[prevSubTaskIds.length - 1]] : []
  }
  return []
}

/**
 * 任务分解核心逻辑（纯函数）。
 *
 * 步骤：
 * 1. 从 task 提取子目标（按标点分割）
 * 2. 对每个子目标，按 KEYWORD_CAPABILITY_MAP 匹配 agent capabilities
 * 3. 无匹配时 fallback 到第一个非 coordinator agent（worker 优先）
 * 4. 检测依赖关键词，建立 dependsOn 关系
 * 5. 返回子任务列表（已按拓扑顺序，因为按文本顺序生成）
 *
 * Task P1-5 扩展：若 input.parentCacheSafeParams 提供，复制到每个 SubTask，
 * 使 fork 出的子 agent 共享父 prompt cache 前缀。
 *
 * availableAgents 为空时抛出 SubAgentError（无法分配）。
 */
function decomposeTask(
  input: TaskDecompositionInput,
): ReadonlyArray<SubTask> {
  const { task, availableAgents, parentCacheSafeParams } = input

  if (availableAgents.length === 0) {
    // 空数组无法分配，返回空（coordinate 上层会处理）
    return []
  }

  const subGoals = extractSubGoals(task)
  const subTasks: SubTask[] = []
  const prevIds: string[] = []

  for (let i = 0; i < subGoals.length; i++) {
    const goal = subGoals[i]

    // 按能力匹配
    let assigned = matchAgentByCapability(availableAgents, goal)

    // fallback：优先选 worker，其次选第一个非 coordinator agent
    if (assigned === undefined) {
      assigned =
        availableAgents.find((a) => a.teamRole === "worker") ??
        availableAgents.find((a) => !a.canCoordinate) ??
        availableAgents[0]
    }

    const id = `subtask-${i + 1}`
    const dependsOn = detectDependency(goal, prevIds)
    subTasks.push({
      id,
      goal,
      assignedAgentId: assigned.id,
      dependsOn,
      // Task P1-5: 复制父 cache-safe params 到子任务，fork agent 共享父 cache 前缀
      cacheSafeParams: parentCacheSafeParams,
    })
    prevIds.push(id)
  }

  return subTasks
}

// ============================================================================
// SubTask 23.2: 并行调度逻辑
// ============================================================================

/**
 * 拓扑分层：按 dependsOn 将子任务分成可并行的层。
 *
 * - 第 0 层：dependsOn 为空或依赖不存在的子任务
 * - 第 N 层：所有依赖都在前 N-1 层中的子任务
 *
 * 检测到循环依赖时，将剩余任务强制作为最后一层（避免死锁）。
 */
function topologicalLayers(
  subTasks: ReadonlyArray<SubTask>,
): ReadonlyArray<ReadonlyArray<SubTask>> {
  const taskIds = new Set(subTasks.map((t) => t.id))
  const resolved = new Set<string>()
  const layers: SubTask[][] = []

  let remaining = [...subTasks]
  let safetyCounter = 0
  const maxIterations = subTasks.length + 1

  while (remaining.length > 0 && safetyCounter < maxIterations) {
    safetyCounter++
    // 当前层：所有依赖都已 resolved，或依赖不在任务列表中（外部依赖视为已满足）
    const currentLayer = remaining.filter((t) =>
      t.dependsOn.every((dep) => resolved.has(dep) || !taskIds.has(dep)),
    )

    if (currentLayer.length === 0) {
      // 循环依赖：剩余任务互相依赖，强制全部作为最后一层
      layers.push(remaining)
      break
    }

    layers.push(currentLayer)
    for (const t of currentLayer) {
      resolved.add(t.id)
    }
    remaining = remaining.filter((t) => !resolved.has(t.id))
  }

  return layers
}

/**
 * 并行调度核心逻辑。
 *
 * 策略：
 * 1. 拓扑分层（topologicalLayers）
 * 2. 逐层执行：同层用 Effect.all + concurrency:"unbounded" 并行
 * 3. 层间串行：等当前层全部完成后再执行下一层
 * 4. 失败传播：若某子任务 failure，其下游依赖子任务标记为 skipped（不执行）
 *
 * 返回结果按原始 subTasks 顺序排序（与输入顺序一致）。
 *
 * R 通道包含 ToolRequirements | Scope.Scope（executor.execute 的依赖传播）。
 */
function scheduleSubTasks(
  subTasks: ReadonlyArray<SubTask>,
  executor: SubTaskExecutor,
): Effect.Effect<ReadonlyArray<SubTaskResult>, SubAgentError, ToolRequirements | Scope.Scope> {
  return Effect.gen(function* () {
    if (subTasks.length === 0) return [] as const

    const layers = topologicalLayers(subTasks)
    const collected: SubTaskResult[] = []
    const failedIds = new Set<string>()

    for (const layer of layers) {
      // 分离：依赖失败的任务标记 skipped，其余待执行
      const toExecute: SubTask[] = []
      const skippedResults: SubTaskResult[] = []

      for (const st of layer) {
        const failedDeps = st.dependsOn.filter((dep) => failedIds.has(dep))
        if (failedDeps.length > 0) {
          skippedResults.push({
            subTaskId: st.id,
            status: "skipped",
            error: `上游子任务失败: ${failedDeps.join(", ")}`,
          })
        } else {
          toExecute.push(st)
        }
      }

      // 并行执行当前层（Effect.all + concurrency:"unbounded"）
      const executed: ReadonlyArray<SubTaskResult> =
        toExecute.length > 0
          ? yield* Effect.all(
              toExecute.map((st) => executor.execute(st)),
              { concurrency: "unbounded" },
            )
          : []

      // 收集结果 + 记录失败 ID
      collected.push(...skippedResults, ...executed)
      for (const r of executed) {
        if (r.status === "failure") {
          failedIds.add(r.subTaskId)
        }
      }
    }

    // 按原始输入顺序排序（确保结果可预测）
    const orderMap = new Map(subTasks.map((t, i) => [t.id, i]))
    return collected.sort(
      (a, b) => (orderMap.get(a.subTaskId) ?? 0) - (orderMap.get(b.subTaskId) ?? 0),
    )
  })
}

// ============================================================================
// SubTask 23.3: 结果汇总逻辑
// ============================================================================

/**
 * 结果汇总核心逻辑（纯函数）。
 *
 * 统计 success/failure/skipped 计数，生成 summary 字符串：
 * - 全部成功：「全部成功：N/N 子任务完成」
 * - 部分失败：「协调完成：共 N 子任务，成功 X，失败 Y，跳过 Z」
 * - 无子任务：「无子任务执行」
 */
function aggregateResults(
  results: ReadonlyArray<SubTaskResult>,
  subtasks: ReadonlyArray<SubTask>,
): CoordinationReport {
  const totalSubTasks = results.length
  const successCount = results.filter((r) => r.status === "success").length
  const failureCount = results.filter((r) => r.status === "failure").length
  const skippedCount = results.filter((r) => r.status === "skipped").length

  let summary: string
  if (totalSubTasks === 0) {
    summary = "无子任务执行"
  } else if (failureCount === 0 && skippedCount === 0) {
    summary = `全部成功：${successCount}/${totalSubTasks} 子任务完成`
  } else {
    const parts: string[] = []
    if (successCount > 0) parts.push(`成功 ${successCount}`)
    if (failureCount > 0) parts.push(`失败 ${failureCount}`)
    if (skippedCount > 0) parts.push(`跳过 ${skippedCount}`)
    summary = `协调完成：共 ${totalSubTasks} 子任务，${parts.join("，")}`
  }

  return {
    totalSubTasks,
    successCount,
    failureCount,
    skippedCount,
    subtasks,
    results,
    summary,
  }
}

// ============================================================================
// Coordinator 实例工厂（内部复用，供 makeCoordinatorLive 和 makeCoordinator 共用）
// ============================================================================

/**
 * 构建 CoordinatorService 实例（内部工厂）。
 *
 * decompose/schedule/aggregate/coordinate 四个方法通过闭包捕获 executor。
 * coordinate 组合三步：decompose → schedule → aggregate。
 */
function buildCoordinatorService(
  config: CoordinatorConfig,
): CoordinatorService {
  const { executor } = config

  const decompose = (
    input: TaskDecompositionInput,
  ): Effect.Effect<ReadonlyArray<SubTask>, SubAgentError> =>
    Effect.sync(() => decomposeTask(input))

  const schedule = (
    subTasks: ReadonlyArray<SubTask>,
  ): Effect.Effect<ReadonlyArray<SubTaskResult>, SubAgentError, ToolRequirements | Scope.Scope> =>
    scheduleSubTasks(subTasks, executor)

  const aggregate = (
    results: ReadonlyArray<SubTaskResult>,
    subtasks: ReadonlyArray<SubTask>,
  ): Effect.Effect<CoordinationReport, never> =>
    Effect.sync(() => aggregateResults(results, subtasks))

  const coordinate = (
    input: TaskDecompositionInput,
  ): Effect.Effect<CoordinationReport, SubAgentError, ToolRequirements | Scope.Scope> =>
    Effect.gen(function* () {
      const subtasks = yield* decompose(input)
      if (subtasks.length === 0) {
        // 无子任务（availableAgents 为空或 task 为空），直接返回空报告
        return aggregateResults([], [])
      }
      const results = yield* schedule(subtasks)
      return aggregateResults(results, subtasks)
    })

  // 返回 plain CoordinatorService 对象（不经过 Coordinator.of），
  // 便于 makeCoordinator 直接调用方法（coordinator.coordinate）。
  // makeCoordinatorLive 用 Coordinator.of 包装为 Tag 实例。
  return { decompose, schedule, aggregate, coordinate }
}

// ============================================================================
// Coordinator Live Layer 工厂（Layer.effect 模式）
// ============================================================================

/**
 * 构造 Coordinator Live Layer。
 *
 * 接收 CoordinatorConfig（含 executor），返回 Layer<Coordinator>。
 * 无外部服务依赖（executor 通过闭包注入）。
 *
 * 用法：
 * ```ts
 * const executor: SubTaskExecutor = { execute: (st) => ... }
 * const CoordinatorLive = makeCoordinatorLive({ executor })
 * await Effect.runPromise(Effect.provide(program, CoordinatorLive))
 * ```
 */
export function makeCoordinatorLive(
  config: CoordinatorConfig,
): Layer.Layer<Coordinator> {
  return Layer.effect(
    Coordinator,
    Effect.sync(() => Coordinator.of(buildCoordinatorService(config))),
  )
}

/**
 * 构造 Coordinator 实例（不通过 Layer，供闭包注入）。
 *
 * 用于 makeSubAgentOrchestratorLive 中直接获取实例并注入到
 * makeTeamMessageMethods 的 coordinatorDelegate，避免 Layer 装配开销。
 *
 * 返回的实例可直接调用方法，无需 Effect.provide。
 */
export function makeCoordinator(config: CoordinatorConfig): CoordinatorService {
  return buildCoordinatorService(config)
}

/**
 * coordinatorDelegate 类型 — 供 makeTeamMessageMethods 注入。
 *
 * 签名与 CoordinatorService.coordinate 一致，便于 service.ts 委托调用。
 * service.ts 通过此类型解耦，不直接依赖 Coordinator Tag。
 *
 * R 通道包含 ToolRequirements | Scope.Scope（执行子任务时需要的依赖）。
 */
export type CoordinatorDelegate = (
  input: TaskDecompositionInput,
) => Effect.Effect<CoordinationReport, SubAgentError, ToolRequirements | Scope.Scope>

// ============================================================================
// 第二部分：SubAgent Orchestrator — 工具过滤 + Live Layer + ResearchSubagent
// ============================================================================

/**
 * 创建工具注册表的过滤视图（对应 Python ToolRegistry.subset）。
 *
 * 返回一个 ToolRegistry 接口，仅暴露 allowedNames 中列出的工具。
 * 用于子代理限制工具池（默认只读工具集）。
 */
export function filterToolRegistry(
  registry: ToolRegistry,
  allowedNames: ReadonlyArray<string>,
): ToolRegistry {
  const allowed = new Set(allowedNames)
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
          input_schema: { type: "object", properties: {} },
        })),
  }
}

// ============================================================================
// 辅助：从 AgentEvent 流收集最终文本
// ============================================================================

/**
 * 收集 AgentEvent 流中的 text_delta 事件，拼接为最终文本。
 *
 * 对应 Python orchestrator.py 中 `result = await loop.run(task_def.task)` 的返回值
 * （Python AgentLoop.run 直接返回最终文本字符串）。
 *
 * 遇到 error 事件时抛出 SubAgentError（被 spawn 的 Effect.either 捕获）。
 */
function collectFinalText(
  stream: Stream.Stream<AgentEvent, never, ToolRequirements>,
): Effect.Effect<string, SubAgentError, ToolRequirements> {
  return Effect.gen(function* () {
    let text = ""
    let errorMsg: string | null = null
    yield* stream.pipe(
      Stream.runForEach((ev: AgentEvent) =>
        Effect.sync(() => {
          switch (ev.type) {
            case "text_delta":
              text += ev.text
              break
            case "error":
              errorMsg = ev.error
              break
            default:
              // 忽略 tool_call / tool_result / usage / thinking_delta / turn_end / goal_achieved
              break
          }
        }),
      ),
    )
    if (errorMsg !== null && text === "") {
      // 仅有 error 事件无 text → 视为失败
      return yield* Effect.fail(new SubAgentError({ message: errorMsg }))
    }
    return text
  })
}

// ============================================================================
// 辅助：生成子代理名称（对应 Python f"subagent-{id(task_def) % 10000}"）
// ============================================================================

const subagentIdCounterRef = Effect.runSync(Ref.make(0))

const generateSubagentName = Ref.modify(subagentIdCounterRef, (n) => {
  const next = (n + 1) % 10000
  return [`subagent-${next}`, next] as const
})

// ============================================================================
// ActiveTrackerService Live Layer（对应 Python ActiveTracker + get_tracker）
// ============================================================================

/**
 * ActiveTrackerService Live 实现。
 *
 * 对应 Python ActiveTracker：
 * - threading.Lock → Ref（Effect Fiber 安全的原子引用）
 * - _runs: list[RunInfo] → Ref<ReadonlyArray<RunInfo>>
 * - begin(name) 返回结束回调 → 返回 Effect<void>（调用后从列表移除）
 */
export const ActiveTrackerLive = Layer.effect(
  ActiveTrackerService,
  Effect.gen(function* () {
    const runsRef = yield* Ref.make<ReadonlyArray<RunInfo>>([])

    const begin = (name: string): Effect.Effect<Effect.Effect<void>> =>
      Effect.gen(function* () {
        const info: RunInfo = { name, startedAt: Date.now() }
        yield* Ref.update(runsRef, (runs) => [...runs, info])
        // 返回结束回调 Effect
        return Effect.gen(function* () {
          yield* Ref.update(runsRef, (runs) =>
            runs.filter((r) => r !== info),
          )
        })
      })

    const active = Ref.get(runsRef)
    const activeCount = Effect.gen(function* () {
      const runs = yield* Ref.get(runsRef)
      return runs.length
    })
    const activeNames = Effect.gen(function* () {
      const runs = yield* Ref.get(runsRef)
      const names = new Set(runs.map((r) => r.name))
      return Array.from(names).sort()
    })

    return ActiveTrackerService.of({ begin, active, activeCount, activeNames })
  }),
)

// ============================================================================
// SubagentRegistryService Live Layer（对应 Python SubagentRegistry + get_default）
// ============================================================================

/**
 * SubagentRegistryService Live 实现。
 *
 * 对应 Python SubagentRegistry：
 * - _agents: dict[str, Subagent] → Ref<Map<string, SubAgentProtocol>>
 * - get_default() 单例 → Layer 装配（全局唯一实例）
 */
export const SubagentRegistryLive = Layer.effect(
  SubagentRegistryService,
  Effect.gen(function* () {
    const agentsRef = yield* Ref.make<Map<string, SubAgentProtocol>>(new Map())

    const register = (agent: SubAgentProtocol): Effect.Effect<void> =>
      Ref.update(agentsRef, (map) => {
        const next = new Map(map)
        next.set(agent.name, agent)
        return next
      })

    const get = (name: string): Effect.Effect<SubAgentProtocol | null> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(agentsRef)
        return map.get(name) ?? null
      })

    const list = Effect.gen(function* () {
      const map = yield* Ref.get(agentsRef)
      return Array.from(map.values())
    })

    const names = Effect.gen(function* () {
      const map = yield* Ref.get(agentsRef)
      return Array.from(map.keys()).sort()
    })

    return SubagentRegistryService.of({ register, get, list, names })
  }),
)

// ============================================================================
// SubAgentService Live Layer 构造器（对应 Python SubAgentOrchestrator.__init__）
// ============================================================================

/**
 * SubAgent 编排器配置（对应 Python SubAgentOrchestrator 构造参数）。
 *
 * 由 makeSubAgentOrchestratorLive 接收，构造 SubAgentService Layer。
 */
export interface SubAgentOrchestratorConfig {
  /** LLM 提供方（对应 Python provider: BaseProvider）。 */
  readonly provider: Provider
  /** 工具注册表（对应 Python tool_registry: ToolRegistry）。 */
  readonly toolRegistry: ToolRegistry
  /**
   * 默认模型 ID（P1-18: 透传到 makeAgentLoopLive 的 modelId，
   * 避免 SessionRunner "No model is selected" 错误）。
   * 缺省时回退到 "deepseek-chat"（BUILTIN_MODELS 内置条目）。
   */
  readonly modelId?: string
}

/**
 * 构造 SubAgentService Live Layer（对应 Python SubAgentOrchestrator 实例化）。
 *
 * 此 Layer 不在构造时捕获 ActiveTrackerService，而是在 spawn/spawnParallel
 * 被调用时再解析依赖（参考 AgentLoopService.run 的 R=SessionStore 模式）。
 * spawn/spawnParallel 的 R 参数暴露 ActiveTrackerService，由调用方提供。
 *
 * 这样设计的原因：Layer.merge(SubAgentLive, ActiveTrackerLive) 不会自动将
 * ActiveTrackerLive 的服务提供给 SubAgentLive 的构建过程（构建顺序问题），
 * 改为调用时解析可正确处理该场景。
 *
 * 用法：
 * ```ts
 * // 单独使用（需自行提供 ActiveTrackerService）
 * const SubAgentLive = makeSubAgentOrchestratorLive({ provider, toolRegistry })
 * const fullLayer = Layer.merge(SubAgentLive, ActiveTrackerLive)
 * await Effect.runPromise(Effect.provide(program, fullLayer))
 *
 * // 或使用完整装配（推荐）
 * const fullLayer = makeSubAgentFullLayer({ provider, toolRegistry })
 * ```
 */
export function makeSubAgentOrchestratorLive(
  config: SubAgentOrchestratorConfig,
): Layer.Layer<SubAgentService> {
  return Layer.effect(
    SubAgentService,
    Effect.gen(function* () {
      // Task 22: 团队 + 消息状态（Ref<Map<teamId, Team>> + Ref<Map<agentId, AgentMessage[]>>）
      const teamsRef = yield* Ref.make<Map<string, Team>>(new Map())
      const messagesRef = yield* Ref.make<Map<string, AgentMessage[]>>(new Map())
      // Task 23: teamMessageMethods 在 spawnImpl 之后构建（需注入 coordinatorDelegate）

      // 内部 spawn 实现（对应 Python SubAgentOrchestrator.spawn）
      // ActiveTrackerService 在调用时解析（R 参数），而非 Layer 构造时捕获
      const spawnImpl = (
        taskDef: SubAgentTask,
      ): Effect.Effect<SubAgentResult, SubAgentError, ActiveTrackerService | ToolRequirements | Scope.Scope> => {
        return Effect.gen(function* () {
          const tracker = yield* ActiveTrackerService
          const name = yield* generateSubagentName
          const done = yield* tracker.begin(name)

          // 构造子 AgentLoop 配置（对应 Python _create_agent_loop）
          const toolNames = taskDef.toolNames ?? DEFAULT_READONLY_TOOLS
          const filteredTools = filterToolRegistry(config.toolRegistry, toolNames)
          const subConfig = {
            provider: config.provider,
            toolRegistry: filteredTools,
            maxToolCallsPerTurn: taskDef.maxToolCalls ?? DEFAULT_MAX_TOOL_CALLS,
            maxIterations: taskDef.maxIterations ?? DEFAULT_MAX_ITERATIONS,
            systemPrompt: taskDef.systemPrompt ?? DEFAULT_SUBAGENT_SYSTEM_PROMPT,
            // P1-18: 透传 modelId，避免 SessionRunner "No model is selected"
            modelId: config.modelId ?? "deepseek-chat",
          }

          // 构造独立的 AgentLoop Layer（每个 spawn 独立实例，对应 Python 独立 ContextManager）
          // 注: AgentEventBusTestLive 提供 AgentEventBus（svc.run 的 R 包含 AgentEventBus，
          //     此处用 in-memory 实现满足类型依赖，子代理事件不发布到主 bus）
          const SubAgentLoopLive = makeAgentLoopLive(subConfig)
          // P1-19: Layer.provide（非 mergeAll）以将 SessionStore/AgentEventBus/DrizzleDbService
          // 注入 SubAgentLoopLive 构建期；mergeAll 不解析层间依赖，会导致 Service not found。
          // subProgram 直接访问 SessionStore，故需同时暴露 deps（参考 agent-loop.test.ts 模式）。
          const subDeps = Layer.mergeAll(
            SessionStoreTestLive,
            AgentEventBusTestLive,
            makeDrizzleDbLive({ url: "file::memory:" }),
          )
          const subLayer = Layer.mergeAll(Layer.provide(SubAgentLoopLive, subDeps), subDeps)

          // 子程序：在独立 Layer 中运行 agent loop
          const subProgram = Effect.gen(function* () {
            const store = yield* SessionStore
            const sid = yield* store.create()
            const svc = yield* AgentLoopService
            const stream = yield* svc.run({
              userInput: taskDef.task,
              sessionId: sid,
            })
            return yield* collectFinalText(stream)
          })

          // 运行子程序（捕获错误，对应 Python try/except）
          // Effect.either 将失败转为 Either，保证 spawn 不会抛出（与 Python 一致）
          const result = yield* subProgram.pipe(
            Effect.provide(subLayer),
            Effect.either,
          )

          // 标记结束（无论成功失败，对应 Python finally: done()）
          yield* done

          return result._tag === "Left"
            ? {
                task: taskDef.task,
                success: false,
                output: "",
                error: (result.left as { message?: string }).message ?? String(result.left),
              }
            : {
                task: taskDef.task,
                success: true,
                output: result.right,
              }
        })
      }

      // Task 23: spawnWithoutTracker — 不经过 ActiveTrackerService 的 spawn 变体。
      //
      // 用于 Coordinator 的 SubTaskExecutor：coordinator 内部不追踪子代理状态
      // （追踪由 spawnImpl 负责，coordinator 只负责分解 + 调度 + 汇总）。
      // R 通道为 ToolRequirements | Scope.Scope（不包含 ActiveTrackerService）。
      const spawnWithoutTracker = (
        taskDef: SubAgentTask,
      ): Effect.Effect<SubAgentResult, SubAgentError, ToolRequirements | Scope.Scope> =>
        Effect.gen(function* () {
          // 构造子 AgentLoop 配置（与 spawnImpl 一致，但不调用 tracker.begin/done）
          const toolNames = taskDef.toolNames ?? DEFAULT_READONLY_TOOLS
          const filteredTools = filterToolRegistry(config.toolRegistry, toolNames)
          const subConfig = {
            provider: config.provider,
            toolRegistry: filteredTools,
            maxToolCallsPerTurn: taskDef.maxToolCalls ?? DEFAULT_MAX_TOOL_CALLS,
            maxIterations: taskDef.maxIterations ?? DEFAULT_MAX_ITERATIONS,
            systemPrompt: taskDef.systemPrompt ?? DEFAULT_SUBAGENT_SYSTEM_PROMPT,
            // P1-18: 透传 modelId，避免 SessionRunner "No model is selected"
            modelId: config.modelId ?? "deepseek-chat",
          }

          const SubAgentLoopLive = makeAgentLoopLive(subConfig)
          // P1-19: Layer.provide（非 mergeAll）以将 SessionStore/AgentEventBus/DrizzleDbService
          // 注入 SubAgentLoopLive 构建期；mergeAll 不解析层间依赖，会导致 Service not found。
          // subProgram 直接访问 SessionStore，故需同时暴露 deps（参考 agent-loop.test.ts 模式）。
          const subDeps = Layer.mergeAll(
            SessionStoreTestLive,
            AgentEventBusTestLive,
            makeDrizzleDbLive({ url: "file::memory:" }),
          )
          const subLayer = Layer.mergeAll(Layer.provide(SubAgentLoopLive, subDeps), subDeps)

          const subProgram = Effect.gen(function* () {
            const store = yield* SessionStore
            const sid = yield* store.create()
            const svc = yield* AgentLoopService
            const stream = yield* svc.run({
              userInput: taskDef.task,
              sessionId: sid,
            })
            return yield* collectFinalText(stream)
          })

          // 捕获错误（与 spawnImpl 一致，Effect.either 保证不抛出）
          const result = yield* subProgram.pipe(
            Effect.provide(subLayer),
            Effect.either,
          )

          return result._tag === "Left"
            ? {
                task: taskDef.task,
                success: false,
                output: "",
                error: (result.left as { message?: string }).message ?? String(result.left),
              }
            : {
                task: taskDef.task,
                success: true,
                output: result.right,
              }
        })

      // Task 23: 构建 SubTaskExecutor — 封装 spawnWithoutTracker。
      //
      // 将 SubTask 转为 SubAgentTask 执行，再将 SubAgentResult 适配为 SubTaskResult。
      // - success → success（携带 output）
      // - failure → failure（携带 error）
      //
      // Task P1-5: 透传 subTask.cacheSafeParams 到 SubAgentTask，
      // 使 fork 出的子 agent 共享父 prompt cache 前缀。
      const executor: SubTaskExecutor = {
        execute: (subTask: SubTask) =>
          spawnWithoutTracker({
            task: subTask.goal,
            cacheSafeParams: subTask.cacheSafeParams,
          }).pipe(
            Effect.map(
              (result): SubTaskResult => ({
                subTaskId: subTask.id,
                status: result.success ? "success" : "failure",
                output: result.success ? result.output : undefined,
                error: result.success ? undefined : result.error,
              }),
            ),
          ),
      }

      // Task 23: 构建 Coordinator 实例 + coordinatorDelegate。
      //
      // makeCoordinator 返回 CoordinatorService 实例（不通过 Layer，闭包注入 executor）。
      // coordinatorDelegate 是 CoordinatorService.coordinate 方法的引用，
      // 传入 makeTeamMessageMethods 供 SubAgentService.coordinate 委托调用。
      const coordinator = makeCoordinator({ executor })
      const coordinatorDelegate = coordinator.coordinate

      // Task 23: makeTeamMessageMethods 注入 coordinatorDelegate
      // （此处 makeSubAgentOrchestratorLive 始终注入 delegate，走真实分支）
      const teamMessageMethods = makeTeamMessageMethods(
        teamsRef,
        messagesRef,
        coordinatorDelegate,
      )

      // spawnParallel 实现（对应 Python spawn_parallel + asyncio.gather）
      const spawnParallelImpl = (
        tasks: ReadonlyArray<SubAgentTask>,
      ): Effect.Effect<
        ReadonlyArray<SubAgentResult>,
        SubAgentError,
        ActiveTrackerService | ToolRequirements | Scope.Scope
      > =>
        Effect.gen(function* () {
          if (tasks.length === 0) return [] as const
          // Effect.forEach + concurrency:"unbounded" 等价 asyncio.gather
          // 结果按输入顺序返回（与 Python asyncio.gather 语义一致）
          // 来源：T4.1-asyncio-to-effect.md 第四节 4.2「ToolExecutor 并行/串行分组」
          return yield* Effect.forEach(
            tasks,
            (task) => spawnImpl(task),
            { concurrency: "unbounded" },
          )
        })

      return SubAgentService.of({
        spawn: spawnImpl,
        spawnParallel: spawnParallelImpl,
        ...teamMessageMethods,
      })
    }),
  )
}

// ============================================================================
// ResearchSubagent 工厂（对应 Python research.py ResearchSubagent）
// ============================================================================

/**
 * ResearchSubagent 配置（对应 Python ResearchSubagent.__init__ 参数）。
 */
export interface ResearchSubagentConfig {
  readonly provider: Provider
  readonly toolRegistry: ToolRegistry
  readonly systemPrompt?: string
  readonly maxToolCalls?: number
  readonly maxIterations?: number
  /** P1-18: 默认模型 ID（缺省回退 "deepseek-chat"） */
  readonly modelId?: string
}

/**
 * 构造研究子代理（对应 Python ResearchSubagent 实例）。
 *
 * 实现 SubAgentProtocol 接口，name="research"，
 * 拥有独立的上下文窗口和只读工具子集。
 *
 * 与 Python 版一致：
 * - 默认 max_tool_calls=8（注意：比 SubAgentTask 默认值 10 更小）
 * - 默认 max_iterations=15
 * - max_context_tokens=32000
 * - 工具集：read_file / list_files / search_code / web_fetch / get_context
 */
export function makeResearchSubagent(
  config: ResearchSubagentConfig,
): SubAgentProtocol {
  const systemPrompt = config.systemPrompt ?? RESEARCH_SYSTEM_PROMPT
  const maxToolCalls = config.maxToolCalls ?? 8
  const maxIterations = config.maxIterations ?? 15

  return {
    name: "research",
    description:
      "Investigate the codebase or filesystem and return a focused answer. " +
      "Use this for research questions instead of reading files yourself.",

    run: (task: string): Effect.Effect<string, SubAgentError, ToolRequirements | Scope.Scope> =>
      Effect.gen(function* () {
        // 构造只读工具子集（对应 Python self._tool_registry.subset(...)）
        const filteredTools = filterToolRegistry(
          config.toolRegistry,
          DEFAULT_READONLY_TOOLS,
        )

        const subConfig = {
          provider: config.provider,
          toolRegistry: filteredTools,
          maxToolCallsPerTurn: maxToolCalls,
          maxIterations,
          systemPrompt,
          // P1-18: 透传 modelId，避免 SessionRunner "No model is selected"
          modelId: config.modelId ?? "deepseek-chat",
        }

        const SubAgentLoopLive = makeAgentLoopLive(subConfig)
        // P1-19: Layer.provide（非 mergeAll）以将 SessionStore/AgentEventBus/DrizzleDbService
        // 注入 SubAgentLoopLive 构建期；mergeAll 不解析层间依赖，会导致 Service not found。
        // subProgram 直接访问 SessionStore，故需同时暴露 deps（参考 agent-loop.test.ts 模式）。
        const subDeps = Layer.mergeAll(
          SessionStoreTestLive,
          AgentEventBusTestLive,
          makeDrizzleDbLive({ url: "file::memory:" }),
        )
        const subLayer = Layer.mergeAll(Layer.provide(SubAgentLoopLive, subDeps), subDeps)

        const subProgram = Effect.gen(function* () {
          const store = yield* SessionStore
          const sid = yield* store.create()
          const svc = yield* AgentLoopService
          const stream = yield* svc.run({ userInput: task, sessionId: sid })
          return yield* collectFinalText(stream)
        })

        // P1-19: mapError 必须在 provide 之后，以捕获 makeDrizzleDbLive 引入的
        // DrizzleDbError 并统一转换为 SubAgentError（匹配声明的返回类型）。
        return yield* subProgram.pipe(
          Effect.provide(subLayer),
          Effect.mapError((e): SubAgentError =>
            e instanceof SubAgentError
              ? e
              : new SubAgentError({
                  message: e instanceof Error ? e.message : String(e),
                  cause: e,
                }),
          ),
        )
      }),
  }
}

// ============================================================================
// 完整装配 Layer（SubAgentService + ActiveTrackerService + SubagentRegistryService）
// ============================================================================

/**
 * 完整 SubAgent Layer 装配。
 *
 * 合并 SubAgentService + ActiveTrackerService + SubagentRegistryService，
 * 用于一次提供所有子代理相关服务。
 *
 * 用法：
 * ```ts
 * const fullLayer = makeSubAgentFullLayer({ provider, toolRegistry })
 * await Effect.runPromise(Effect.provide(program, fullLayer))
 * ```
 */
export function makeSubAgentFullLayer(
  config: SubAgentOrchestratorConfig,
): Layer.Layer<SubAgentService | ActiveTrackerService | SubagentRegistryService> {
  const orchestratorLive = makeSubAgentOrchestratorLive(config)
  return Layer.mergeAll(
    orchestratorLive,
    ActiveTrackerLive,
    SubagentRegistryLive,
  )
}

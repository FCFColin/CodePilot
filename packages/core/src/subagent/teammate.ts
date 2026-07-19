// ActiveTrackerService + SubagentRegistryService + TaskStopRegistryService。
//
// 本文件由 codebase-deep-slim-v2 Task 3.2 合并 4 个文件而来：
//   active-tracker.ts + subagent-registry.ts + task-stop-registry.ts
// 原 TeammateService 已删除（P5-8 确认无生产消费者，Task 1.6）。
import { Context, Effect, Fiber, Layer, Ref } from "effect"
import { SubAgentError, type RunInfo, type SubAgentProtocol } from "./types"

// ============================================================================
// 第二部分：ActiveTrackerService — Context.Tag Service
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
// 第三部分：SubagentRegistryService — Context.Tag Service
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

// ============================================================================
// 第四部分：TaskStopRegistryService 类型定义
// ============================================================================

/** Agent 停止状态。 */
export type AgentStopStatus =
  | "running" // 正在运行（已注册 Fiber 或 markRunning）
  | "stopped" // 已停止（interrupt 或 markStopped 调用过）
  | "not-running" // 未注册（从未运行或已清理）

/** registry 中每个 agent 的条目。 */
interface RegistryEntry {
  /** 可选的 Fiber 句柄（用于真实中断）。 */
  readonly fiber?: Fiber.RuntimeFiber<unknown, unknown>
  /** 标记为 stopped 的时间戳（undefined 表示未停止）。 */
  readonly stoppedAt?: number
  /** 注册时间戳。 */
  readonly registeredAt: number
}

/** stopAgent 操作的结果。 */
export interface StopAgentResult {
  /** 团队 ID。 */
  readonly teamId: string
  /** Agent ID。 */
  readonly agentId: string
  /** 停止状态：stopped / already-stopped / not-running。 */
  readonly status: "stopped" | "already-stopped" | "not-running"
  /** 实际是否触发了 Fiber 中断（true=中断了 Fiber / false=仅状态标记）。 */
  readonly interrupted: boolean
}

// ============================================================================
// 第四部分：复合键工具
// ============================================================================

function makeKey(teamId: string, agentId: string): string {
  return `${teamId}::${agentId}`
}

// ============================================================================
// TaskStopRegistryService — Context.Tag Service
// ============================================================================

/**
 * TaskStopRegistryService — 运行中 agent 的停止注册表。
 *
 * 提供 agent 运行状态追踪 + Fiber 中断能力，供 task_stop 工具使用。
 *
 * 用法：
 * ```ts
 * const registry = yield* TaskStopRegistryService
 * // 标记 agent 为运行中（无 Fiber，仅状态）
 * yield* registry.markRunning("team-1", "agent-1")
 * // 注册 Fiber（用于真实中断）
 * yield* registry.registerFiber("team-1", "agent-1", fiber)
 * // 停止 agent
 * const result = yield* registry.interrupt("team-1", "agent-1")
 * // 查询状态
 * const status = yield* registry.getStatus("team-1", "agent-1")
 * ```
 *
 * 与 ActiveTrackerService 的关系：
 * - ActiveTrackerService 追踪 spawn 出的 subagent（subagent-XXXX）
 * - 本服务追踪 team 中的 agentId（用户提供的标识）
 * - 两者独立，task_stop 工具按 teamId+agentId 查询本服务
 */
export class TaskStopRegistryService extends Context.Tag("TaskStopRegistryService")<
  TaskStopRegistryService,
  {
    /**
     * 标记 agent 为运行中（不持有 Fiber，仅状态）。
     *
     * 用于未接入 Fiber 注册的场景（如测试 mock）。
     * 已存在条目时覆盖（保留 stoppedAt 若已停止则不变）。
     */
    readonly markRunning: (
      teamId: string,
      agentId: string,
    ) => Effect.Effect<void, SubAgentError>

    /**
     * 注册 Fiber 句柄（用于真实中断）。
     *
     * 若条目已存在，更新 fiber 字段；保留 stoppedAt（若已停止则保持停止状态）。
     */
    readonly registerFiber: (
      teamId: string,
      agentId: string,
      fiber: Fiber.RuntimeFiber<unknown, unknown>,
    ) => Effect.Effect<void, SubAgentError>

    /**
     * 停止 agent。
     *
     * 行为：
     * - status="running"：若有 Fiber 则 Fiber.interrupt，标记 stoppedAt，返回 "stopped"
     * - status="stopped"：返回 "already-stopped"（幂等）
     * - status="not-running"：返回 "not-running"
     *
     * 返回 StopAgentResult 包含 interrupted 标志（是否真实中断了 Fiber）。
     */
    readonly interrupt: (
      teamId: string,
      agentId: string,
    ) => Effect.Effect<StopAgentResult, SubAgentError>

    /**
     * 查询 agent 当前状态。
     */
    readonly getStatus: (
      teamId: string,
      agentId: string,
    ) => Effect.Effect<AgentStopStatus, SubAgentError>

    /**
     * 注销 agent（从 registry 移除）。
     *
     * 用于 agent 完成执行后的清理（spawnImpl finally 块）。
     * 不调用 Fiber.interrupt（仅移除条目）。
     */
    readonly unregister: (
      teamId: string,
      agentId: string,
    ) => Effect.Effect<void, SubAgentError>

    /**
     * 调试用：返回所有条目快照（复合键 → 状态描述）。
     */
    readonly snapshot: Effect.Effect<ReadonlyArray<{
      readonly teamId: string
      readonly agentId: string
      readonly status: AgentStopStatus
      readonly hasFiber: boolean
    }>>
  }
>() {}

// ============================================================================
// TaskStopRegistryLive — 默认 Live Layer
// ============================================================================

/**
 * TaskStopRegistryService 默认 Live 实现。
 *
 * 状态：Ref<Map<compositeKey, RegistryEntry>>
 * - markRunning / registerFiber: Ref.update 设置条目
 * - interrupt: 读取条目，按状态分支处理，Fiber.interrupt（若有）
 * - unregister: Ref.update 删除条目
 *
 * Layer 类型：Layer.Layer<TaskStopRegistryService, never, never>
 * - 提供服务：TaskStopRegistryService
 * - 错误通道：never（Ref.make 不失败）
 * - 依赖：never（无外部服务依赖）
 *
 * 用法：
 * ```ts
 * const program = Effect.gen(function* () {
 *   const reg = yield* TaskStopRegistryService
 *   yield* reg.markRunning("team-1", "agent-1")
 *   const result = yield* reg.interrupt("team-1", "agent-1")
 * })
 * await Effect.runPromise(Effect.provide(program, TaskStopRegistryLive))
 * ```
 */
export const TaskStopRegistryLive: Layer.Layer<TaskStopRegistryService, never, never> = Layer.effect(
  TaskStopRegistryService,
  Effect.gen(function* () {
    const ref = yield* Ref.make<Map<string, RegistryEntry>>(new Map())

    const markRunning = (
      teamId: string,
      agentId: string,
    ): Effect.Effect<void, SubAgentError> =>
      Ref.update(ref, (map) => {
        const key = makeKey(teamId, agentId)
        const existing = map.get(key)
        const entry: RegistryEntry = {
          fiber: existing?.fiber,
          stoppedAt: existing?.stoppedAt,
          registeredAt: existing?.registeredAt ?? Date.now(),
        }
        const next = new Map(map)
        next.set(key, entry)
        return next
      })

    const registerFiber = (
      teamId: string,
      agentId: string,
      fiber: Fiber.RuntimeFiber<unknown, unknown>,
    ): Effect.Effect<void, SubAgentError> =>
      Ref.update(ref, (map) => {
        const key = makeKey(teamId, agentId)
        const existing = map.get(key)
        const entry: RegistryEntry = {
          fiber,
          stoppedAt: existing?.stoppedAt,
          registeredAt: existing?.registeredAt ?? Date.now(),
        }
        const next = new Map(map)
        next.set(key, entry)
        return next
      })

    const interrupt = (
      teamId: string,
      agentId: string,
    ): Effect.Effect<StopAgentResult, SubAgentError> =>
      Effect.gen(function* () {
        const key = makeKey(teamId, agentId)
        const map = yield* Ref.get(ref)
        const entry = map.get(key)

        // 未注册：从未运行或已清理
        if (entry === undefined) {
          return {
            teamId,
            agentId,
            status: "not-running",
            interrupted: false,
          }
        }

        // 已停止：幂等返回
        if (entry.stoppedAt !== undefined) {
          return {
            teamId,
            agentId,
            status: "already-stopped",
            interrupted: false,
          }
        }

        // 运行中：若有 Fiber 则中断
        let interrupted = false
        if (entry.fiber !== undefined) {
          yield* Fiber.interrupt(entry.fiber).pipe(
            Effect.catchAllCause(() => Effect.void),
          )
          interrupted = true
        }

        // 标记为已停止
        yield* Ref.update(ref, (m) => {
          const next = new Map(m)
          const updated: RegistryEntry = {
            ...entry,
            stoppedAt: Date.now(),
          }
          next.set(key, updated)
          return next
        })

        return {
          teamId,
          agentId,
          status: "stopped",
          interrupted,
        }
      })

    const getStatus = (
      teamId: string,
      agentId: string,
    ): Effect.Effect<AgentStopStatus, SubAgentError> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(ref)
        const entry = map.get(makeKey(teamId, agentId))
        if (entry === undefined) return "not-running"
        if (entry.stoppedAt !== undefined) return "stopped"
        return "running"
      })

    const unregister = (
      teamId: string,
      agentId: string,
    ): Effect.Effect<void, SubAgentError> =>
      Ref.update(ref, (map) => {
        const key = makeKey(teamId, agentId)
        if (!map.has(key)) return map
        const next = new Map(map)
        next.delete(key)
        return next
      })

    const snapshot = Effect.gen(function* () {
      const map = yield* Ref.get(ref)
      return Array.from(map.entries()).map(([key, entry]) => {
        const [teamId, agentId] = key.split("::")
        const status: AgentStopStatus =
          entry.stoppedAt !== undefined ? "stopped" : "running"
        return {
          teamId,
          agentId,
          status,
          hasFiber: entry.fiber !== undefined,
        }
      })
    })

    return TaskStopRegistryService.of({
      markRunning,
      registerFiber,
      interrupt,
      getStatus,
      unregister,
      snapshot,
    })
  }),
)

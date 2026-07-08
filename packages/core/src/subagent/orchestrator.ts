// SubAgent Orchestrator — Live Layer 实现（全盘 Effect-TS / ADR-024）。
//
// 对应 Python: codepilot/subagent/orchestrator.py(SubAgentOrchestrator)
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
import { Effect, Layer, Ref, Stream } from "effect"
import {
  AgentLoopService,
  makeAgentLoopLive,
  type Provider,
  type ToolRegistry,
  type ToolDefinition,
} from "../agent/loop"
import { SessionStore, SessionStoreTestLive } from "../agent/session"
import { AgentEventBusTestLive } from "../agent/event-bus"
import type { AgentEvent } from "../agent/types"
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
import { ActiveTrackerService, SubAgentService, SubagentRegistryService } from "./service"

// ============================================================================
// 工具过滤（对应 Python tool_registry.subset(*tool_names)）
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
  stream: Stream.Stream<AgentEvent>,
): Effect.Effect<string, SubAgentError> {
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
      // 内部 spawn 实现（对应 Python SubAgentOrchestrator.spawn）
      // ActiveTrackerService 在调用时解析（R 参数），而非 Layer 构造时捕获
      const spawnImpl = (
        taskDef: SubAgentTask,
      ): Effect.Effect<SubAgentResult, SubAgentError, ActiveTrackerService> => {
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
          }

          // 构造独立的 AgentLoop Layer（每个 spawn 独立实例，对应 Python 独立 ContextManager）
          // 注: AgentEventBusTestLive 提供 AgentEventBus（svc.run 的 R 包含 AgentEventBus，
          //     此处用 in-memory 实现满足类型依赖，子代理事件不发布到主 bus）
          const SubAgentLoopLive = makeAgentLoopLive(subConfig)
          const subLayer = Layer.merge(
            Layer.merge(SubAgentLoopLive, SessionStoreTestLive),
            AgentEventBusTestLive,
          )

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
                error: result.left.message,
              }
            : {
                task: taskDef.task,
                success: true,
                output: result.right,
              }
        })
      }

      // spawnParallel 实现（对应 Python spawn_parallel + asyncio.gather）
      const spawnParallelImpl = (
        tasks: ReadonlyArray<SubAgentTask>,
      ): Effect.Effect<
        ReadonlyArray<SubAgentResult>,
        SubAgentError,
        ActiveTrackerService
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

    run: (task: string): Effect.Effect<string, SubAgentError> =>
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
        }

        const SubAgentLoopLive = makeAgentLoopLive(subConfig)
        const subLayer = Layer.merge(
          Layer.merge(SubAgentLoopLive, SessionStoreTestLive),
          AgentEventBusTestLive,
        )

        const subProgram = Effect.gen(function* () {
          const store = yield* SessionStore
          const sid = yield* store.create()
          const svc = yield* AgentLoopService
          const stream = yield* svc.run({ userInput: task, sessionId: sid })
          return yield* collectFinalText(stream)
        })

        return yield* subProgram.pipe(Effect.provide(subLayer))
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
  return Layer.merge(
    Layer.merge(orchestratorLive, ActiveTrackerLive),
    SubagentRegistryLive,
  )
}

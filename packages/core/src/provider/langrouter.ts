// @codepilot/core — LangRouter 运行时模型切换 (Task P7-1)
//
// 设计要点:
// - LangRouterService (Context.Tag) 统一管理模型路由, 支持运行时切换
// - 4 种路由策略: auto / cost / latency / capability
// - setActiveModel() 供 /model <name> slash 命令调用, 会话内立即生效 (不中断当前流)
//   语义: route() 在下一次调用时读取最新 active model, 当前正在进行的流不受影响
// - 依赖 ModelRegistryService (模型元信息 / 定价 / 能力) + LLMProviderRegistry (provider 可用性)
//
// 路由策略:
//   - auto:       返回当前 active model; 若未设置则按优先级 (listAvailable 顺序) 选第一个可用
//   - cost:       选 (input+output) 定价最低的模型; 可结合 tokenEstimate 估算实际成本
//   - latency:    选已记录 avgLatencyMs 最低的模型; 无记录时回退到 active / 第一个可用
//   - capability: 按 requiredCapabilities 过滤, 选第一个匹配 (优先级序), 无匹配回退
//
// AGENTS.md 规范:
// - Schema.TaggedError (非 Data.TaggedError)
// - Context.Tag("LangRouterService")<Self, Interface>() 模式
// - Layer.effect (非 Layer.succeed, 因含 Ref 副作用)
// - 所有 Effect 调用声明 error channel 类型

import { Context, Effect, Layer, Ref, Schema } from "effect"
import { ModelRegistryService } from "../models/registry"
import type {
  ModelCapabilitiesSnapshot,
  ModelPricingSnapshot,
} from "../models/types"
import { LLMProviderRegistry } from "./service"

// ============================================================================
// 错误类型
// ============================================================================

/** LangRouter 错误 (模型未找到 / 无可用模型 / 策略切换失败) */
export class LangRouterError extends Schema.TaggedError<LangRouterError>()(
  "LangRouterError",
  {
    message: Schema.String,
    modelName: Schema.optional(Schema.String),
  },
) {}

// ============================================================================
// 类型定义
// ============================================================================

/** 路由策略 */
export type RouteStrategy = "auto" | "cost" | "latency" | "capability"

/**
 * ProviderInfo — 路由决策使用的模型快照。
 * 结合 ModelRegistryService 的模型元信息与 LLMProviderRegistry 的可用性。
 */
export interface ProviderInfo {
  /** 模型规范名 (如 deepseek-chat) */
  readonly name: string
  /** 人类可读名称 (如 DeepSeek Chat) */
  readonly displayName: string
  /** 提供商名 (deepseek / openai / anthropic 等, 对应 LLMProviderRegistry key) */
  readonly provider: string
  /** 定价 ($/1M tokens) */
  readonly pricing: ModelPricingSnapshot
  /** 能力位 */
  readonly capabilities: ModelCapabilitiesSnapshot
  /** 已记录的平均延迟 (ms), 用于 latency 策略; undefined 表示未测量 */
  readonly avgLatencyMs?: number
  /** 优先级 (数字越小优先级越高, 0 = 最高); auto 策略按此排序 */
  readonly priority: number
}

/** 路由请求参数 */
export interface RouteRequest {
  /** 用户 prompt (供未来扩展, 如基于 prompt 长度选择上下文窗口更大的模型) */
  readonly prompt?: string
  /** 估算 token 数 (cost 策略用于计算实际成本) */
  readonly tokenEstimate?: number
  /** 要求的能力 (capability 策略过滤条件; 只检查 true 的字段) */
  readonly requiredCapabilities?: ReadonlyArray<keyof ModelCapabilitiesSnapshot>
}

// ============================================================================
// LangRouterService — Context.Tag
// ============================================================================

export interface LangRouterServiceInterface {
  /**
   * 按当前策略路由并选择模型。
   * - auto: 返回 active model (若已设置且可用), 否则按优先级选第一个可用
   * - cost / latency / capability: 计算最优并更新 active model
   * 调用后 getActiveModel() 反映本次路由结果。
   */
  readonly route: (
    request?: RouteRequest,
  ) => Effect.Effect<ProviderInfo, LangRouterError>
  /**
   * 显式设置当前模型 (供 /model <name> slash 命令)。
   * 会话内立即生效: 下一次 route() 读取最新值, 当前正在进行的流不中断。
   * 不改变当前策略; 在 auto 策略下 active model 会被 route() 返回。
   * @param name 模型名或别名 (如 deepseek-v4 → deepseek-chat)
   */
  readonly setActiveModel: (
    name: string,
  ) => Effect.Effect<void, LangRouterError>
  /** 获取当前激活模型 (最后一次 setActiveModel 或 route 的结果) */
  readonly getActiveModel: () => Effect.Effect<ProviderInfo, LangRouterError>
  /** 列出所有可用模型 (provider 已注册的模型), 按优先级排序 */
  readonly listAvailable: () => Effect.Effect<ReadonlyArray<ProviderInfo>, LangRouterError>
  /** 设置路由策略 */
  readonly setStrategy: (
    strategy: RouteStrategy,
  ) => Effect.Effect<void, LangRouterError>
  /** 获取当前路由策略 */
  readonly getStrategy: () => Effect.Effect<RouteStrategy, LangRouterError>
  /** 记录模型延迟样本 (供 latency 策略; 滑动平均) */
  readonly recordLatency: (
    name: string,
    latencyMs: number,
  ) => Effect.Effect<void, LangRouterError>
}

export class LangRouterService extends Context.Tag("LangRouterService")<
  LangRouterService,
  LangRouterServiceInterface
>() {}

// ============================================================================
// 内部辅助: ModelInfo → ProviderInfo 转换 + 路由决策
// ============================================================================

interface ModelLike {
  readonly name: string
  readonly display_name: string
  readonly provider: string
  readonly pricing: { readonly input: number; readonly output: number; readonly cache_read: number; readonly cache_write: number }
  readonly capabilities: { readonly tool_call: boolean; readonly vision: boolean; readonly reasoning: boolean; readonly streaming: boolean; readonly prompt_cache: boolean }
  readonly aliases: ReadonlyArray<string>
}

/** 将 ModelInfo (Schema.Class 实例) 转为 ProviderInfo, 附带 priority 与可选 latency */
function toProviderInfo(
  model: ModelLike,
  priority: number,
  latencyMap: ReadonlyMap<string, number>,
): ProviderInfo {
  return {
    name: model.name,
    displayName: model.display_name,
    provider: model.provider,
    pricing: {
      input: model.pricing.input,
      output: model.pricing.output,
      cacheRead: model.pricing.cache_read,
      cacheWrite: model.pricing.cache_write,
    },
    capabilities: {
      toolCall: model.capabilities.tool_call,
      vision: model.capabilities.vision,
      reasoning: model.capabilities.reasoning,
      streaming: model.capabilities.streaming,
      promptCache: model.capabilities.prompt_cache,
    },
    avgLatencyMs: latencyMap.get(model.name),
    priority,
  }
}

/** cost 策略: 估算单次调用成本 ($); 无 tokenEstimate 时用 (input+output) 简化排序 */
function estimateCost(info: ProviderInfo, tokenEstimate?: number): number {
  if (tokenEstimate !== undefined && tokenEstimate > 0) {
    // 假设输出约为输入的 1/4 (保守估计)
    const outTokens = tokenEstimate / 4
    return (tokenEstimate * info.pricing.input + outTokens * info.pricing.output) / 1_000_000
  }
  return info.pricing.input + info.pricing.output
}

/** capability 策略: 检查模型是否满足所有要求的能力 (只检查 req 中为 true 的字段) */
function matchesCapabilities(
  info: ProviderInfo,
  required: ReadonlyArray<keyof ModelCapabilitiesSnapshot>,
): boolean {
  return required.every((cap) => info.capabilities[cap] === true)
}

// ============================================================================
// LangRouterLive — 生产 Layer
// 依赖: ModelRegistryService (模型元信息) + LLMProviderRegistry (provider 可用性)
// ============================================================================

/**
 * LangRouterLive — 生产实现。
 *
 * 从 ModelRegistryService 加载所有模型, 按 LLMProviderRegistry 已注册的 provider 过滤,
 * 构建可用 ProviderInfo 列表。active model / strategy / latency 均通过 Ref 管理。
 *
 * 初始化时 active model 为空 (route auto 策略将选第一个可用); strategy 默认 "auto"。
 */
export const LangRouterLive = Layer.effect(
  LangRouterService,
  Effect.gen(function* () {
    const modelRegistry = yield* ModelRegistryService
    const providerRegistry = yield* LLMProviderRegistry

    const activeModelRef = yield* Ref.make<string>("")
    const strategyRef = yield* Ref.make<RouteStrategy>("auto")
    // 滑动平均延迟: name → { avg, count }
    const latencyStatsRef = yield* Ref.make<
      ReadonlyMap<string, { avg: number; count: number }>
    >(new Map())

    /** 构建可用 ProviderInfo 列表 (provider 已注册的模型), 按 priority 排序 */
    const buildAvailable = Effect.gen(function* () {
      const registeredProviders = yield* providerRegistry.list()
      const providerSet = new Set(registeredProviders)
      const allModels = yield* modelRegistry.listModels().pipe(
        Effect.mapError((err) => new LangRouterError({ message: `模型列表获取失败: ${String(err)}` })),
      )
      const latencyStats = yield* Ref.get(latencyStatsRef)
      const latencyMap = new Map<string, number>()
      for (const [name, stat] of latencyStats.entries()) {
        latencyMap.set(name, stat.avg)
      }
      // 过滤: 模型的 provider 必须在 LLMProviderRegistry 中已注册
      const filtered = allModels.filter((m) => providerSet.has(m.provider))
      // priority = 在过滤后列表中的索引 (原 ModelRegistryService 顺序 = BUILTIN_MODELS 顺序)
      return filtered.map((m, idx) => toProviderInfo(m as unknown as ModelLike, idx, latencyMap))
    })

    return LangRouterService.of({
      route: (request) =>
        Effect.gen(function* () {
          const available = yield* buildAvailable
          if (available.length === 0) {
            return yield* Effect.fail<LangRouterError>(
              new LangRouterError({
                message: "无可用模型 (未注册任何 provider 或模型目录为空)",
              }),
            )
          }
          const strategy = yield* Ref.get(strategyRef)
          const activeName = yield* Ref.get(activeModelRef)
          const req = request ?? {}

          // 查找 active model (若已设置且在可用列表中)
          const activeInfo = activeName
            ? available.find((i) => i.name === activeName)
            : undefined

          let selected: ProviderInfo

          if (strategy === "auto") {
            // auto: active model 优先, 否则按 priority 选第一个
            selected = activeInfo ?? available[0]!
          } else if (strategy === "cost") {
            // cost: 选成本最低 (tokenEstimate 可选)
            selected = available.reduce((best, cur) =>
              estimateCost(cur, req.tokenEstimate) < estimateCost(best, req.tokenEstimate)
                ? cur
                : best,
            )
          } else if (strategy === "latency") {
            // latency: 选已记录延迟最低的; 无记录时回退 active / 第一个
            const withLatency = available.filter((i) => i.avgLatencyMs !== undefined)
            if (withLatency.length > 0) {
              selected = withLatency.reduce((best, cur) =>
                (cur.avgLatencyMs ?? Infinity) < (best.avgLatencyMs ?? Infinity) ? cur : best,
              )
            } else {
              selected = activeInfo ?? available[0]!
            }
          } else {
            // capability: 按 requiredCapabilities 过滤, 选第一个匹配 (priority 序)
            const required = req.requiredCapabilities ?? []
            if (required.length === 0) {
              selected = activeInfo ?? available[0]!
            } else {
              const matched = available.filter((i) => matchesCapabilities(i, required))
              selected = matched[0] ?? activeInfo ?? available[0]!
            }
          }

          // 更新 active model (反映本次路由结果)
          yield* Ref.set(activeModelRef, selected.name)
          return selected
        }),

      setActiveModel: (name) =>
        Effect.gen(function* () {
          const available = yield* buildAvailable
          // 通过 ModelRegistryService 解析别名
          const canonical = yield* modelRegistry.resolveAlias(name).pipe(
            Effect.mapError((err) => new LangRouterError({ message: `模型别名解析失败: ${String(err)}`, modelName: name })),
          )
          // 在可用列表中查找 (规范名或别名)
          const found = available.find(
            (i) => i.name === canonical || i.name === name,
          )
          if (!found) {
            return yield* Effect.fail<LangRouterError>(
              new LangRouterError({
                message: `模型 '${name}' 不可用 (未注册对应 provider 或模型不存在)`,
                modelName: name,
              }),
            )
          }
          yield* Ref.set(activeModelRef, found.name)
        }),

      getActiveModel: () =>
        Effect.gen(function* () {
          const available = yield* buildAvailable
          const activeName = yield* Ref.get(activeModelRef)
          if (!activeName) {
            return yield* Effect.fail<LangRouterError>(
              new LangRouterError({
                message: "未设置 active model (请先调用 setActiveModel 或 route)",
              }),
            )
          }
          const found = available.find((i) => i.name === activeName)
          if (!found) {
            return yield* Effect.fail<LangRouterError>(
              new LangRouterError({
                message: `active model '${activeName}' 当前不可用`,
                modelName: activeName,
              }),
            )
          }
          return found
        }),

      listAvailable: () => buildAvailable,

      setStrategy: (strategy) =>
        Ref.set(strategyRef, strategy),

      getStrategy: () => Ref.get(strategyRef),

      recordLatency: (name, latencyMs) =>
        Ref.update(latencyStatsRef, (map) => {
          const next = new Map(map)
          const cur = next.get(name)
          if (cur === undefined) {
            next.set(name, { avg: latencyMs, count: 1 })
          } else {
            // 滑动平均: 新 avg = (old_avg * count + sample) / (count + 1)
            const count = cur.count + 1
            const avg = (cur.avg * cur.count + latencyMs) / count
            next.set(name, { avg, count })
          }
          return next
        }),
    })
  }),
)

// ============================================================================
// LangRouterTestLive — 测试用 Layer (注入 ProviderInfo 列表, 无外部依赖)
// ============================================================================

/**
 * 创建测试用 LangRouterService Layer。
 * 直接注入 ProviderInfo 列表, 无需 ModelRegistryService / LLMProviderRegistry。
 * 供单元测试与兜底场景使用。
 */
export function makeLangRouterTestLayer(
  infos: ReadonlyArray<ProviderInfo>,
): Layer.Layer<LangRouterService> {
  return Layer.effect(
    LangRouterService,
    Effect.gen(function* () {
      const activeModelRef = yield* Ref.make<string>("")
      const strategyRef = yield* Ref.make<RouteStrategy>("auto")
      const latencyRef = yield* Ref.make<ReadonlyMap<string, number>>(new Map())

      // list: 合并静态 avgLatencyMs 与 recordLatency 记录, 保持与 Live 层一致
      const list: Effect.Effect<ReadonlyArray<ProviderInfo>> = Effect.gen(function* () {
        const latencyMap = yield* Ref.get(latencyRef)
        return [...infos]
          .map((i) => ({
            ...i,
            avgLatencyMs: latencyMap.get(i.name) ?? i.avgLatencyMs,
          }))
          .sort((a, b) => a.priority - b.priority)
      })

      return LangRouterService.of({
        route: (request) =>
          Effect.gen(function* () {
            const available = yield* list
            if (available.length === 0) {
              return yield* Effect.fail<LangRouterError>(
                new LangRouterError({ message: "无可用模型 (测试列表为空)" }),
              )
            }
            const strategy = yield* Ref.get(strategyRef)
            const activeName = yield* Ref.get(activeModelRef)
            const req = request ?? {}
            const activeInfo = activeName
              ? available.find((i) => i.name === activeName)
              : undefined

            let selected: ProviderInfo
            if (strategy === "auto") {
              selected = activeInfo ?? available[0]!
            } else if (strategy === "cost") {
              selected = available.reduce((best, cur) =>
                estimateCost(cur, req.tokenEstimate) < estimateCost(best, req.tokenEstimate)
                  ? cur
                  : best,
              )
            } else if (strategy === "latency") {
              // 与 Live 层一致: 检查 i.avgLatencyMs (已由 list 合并 recordLatency 记录)
              const withLatency = available.filter((i) => i.avgLatencyMs !== undefined)
              if (withLatency.length > 0) {
                selected = withLatency.reduce((best, cur) =>
                  (cur.avgLatencyMs ?? Infinity) < (best.avgLatencyMs ?? Infinity) ? cur : best,
                )
              } else {
                selected = activeInfo ?? available[0]!
              }
            } else {
              const required = req.requiredCapabilities ?? []
              if (required.length === 0) {
                selected = activeInfo ?? available[0]!
              } else {
                const matched = available.filter((i) => matchesCapabilities(i, required))
                selected = matched[0] ?? activeInfo ?? available[0]!
              }
            }
            yield* Ref.set(activeModelRef, selected.name)
            return selected
          }),

        setActiveModel: (name) =>
          Effect.gen(function* () {
            const available = yield* list
            const found = available.find((i) => i.name === name)
            if (!found) {
              return yield* Effect.fail<LangRouterError>(
                new LangRouterError({
                  message: `模型 '${name}' 不在测试列表中`,
                  modelName: name,
                }),
              )
            }
            yield* Ref.set(activeModelRef, found.name)
          }),

        getActiveModel: () =>
          Effect.gen(function* () {
            const available = yield* list
            const activeName = yield* Ref.get(activeModelRef)
            if (!activeName) {
              return yield* Effect.fail<LangRouterError>(
                new LangRouterError({ message: "未设置 active model" }),
              )
            }
            const found = available.find((i) => i.name === activeName)
            if (!found) {
              return yield* Effect.fail<LangRouterError>(
                new LangRouterError({
                  message: `active model '${activeName}' 不可用`,
                  modelName: activeName,
                }),
              )
            }
            return found
          }),

        listAvailable: () => list,

        setStrategy: (strategy) => Ref.set(strategyRef, strategy),

        getStrategy: () => Ref.get(strategyRef),

        recordLatency: (name, latencyMs) =>
          Ref.update(latencyRef, (map) => {
            const next = new Map(map)
            const cur = next.get(name)
            if (cur === undefined) {
              next.set(name, latencyMs)
            } else {
              next.set(name, (cur + latencyMs) / 2)
            }
            return next
          }),
      })
    }),
  )
}

/**
 * LangRouterTestLive — 空列表的测试 Layer (兜底, 无可用模型)。
 * 供需要 LangRouterService 存在但无模型注册的场景使用。
 */
export const LangRouterTestLive = makeLangRouterTestLayer([])

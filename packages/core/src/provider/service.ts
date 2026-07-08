import { Context, Schema, Effect, Either, Layer, Ref } from "effect"
import { ConfigManager } from "../config/service"
import { getSecretValue } from "../config/schema"
import type { LLMProviderService, LLMRequest, LLMEvent } from "@codepilot/llm"
import { createProvider } from "./registry"
import type { ProviderConfig as RuntimeProviderConfig, ProviderType } from "./types"

const DEFAULT_PROVIDER = "sensenova"
const DEFAULT_MODEL = "sensenova-6.7-flash-lite"

export interface ProviderState {
  readonly provider: string
  readonly model: string
}

/**
 * LLMProviderRegistry — LLM Provider 实例注册表（T1.D.9）。
 *
 * 管理 LLMProviderService 实例（每个 provider type 一个实例），
 * 供 ProviderService.complete() 调用。
 *
 * T1.D.1 已完成 12 Provider 真实逻辑实现（见 ./providers/*.ts）。
 * - LLMProviderRegistryLive: 生产实现，初始化时从 Config 装配 12 Provider
 *   并按需 register/get/getActive，本文件下方导出。
 * - LLMProviderRegistryFallbackLive: map-based 简单实现，初始化为空 map，
 *   供测试与兜底场景使用（不自动从 Config 装配）。
 */
export class LLMProviderRegistry extends Context.Tag("LLMProviderRegistry")<
  LLMProviderRegistry,
  {
    /** 按 provider name 获取 LLMProviderService 实例 */
    readonly get: (providerName: string) => Effect.Effect<LLMProviderService, ProviderUnavailableError>
    /** 注册 LLMProviderService 实例 */
    readonly register: (providerName: string, service: LLMProviderService) => Effect.Effect<void>
    /** 列出已注册的 provider name */
    readonly list: () => Effect.Effect<ReadonlyArray<string>>
    /** 当前激活的 provider 实例（由 ProviderService.setProvider 切换） */
    readonly getActive: () => Effect.Effect<LLMProviderService, ProviderUnavailableError>
  }
>() {}

/** Provider 不可用错误（provider 未注册或未激活时抛出） */
export class ProviderUnavailableError extends Schema.TaggedError<ProviderUnavailableError>()("ProviderUnavailableError", {
  providerName: Schema.String,
  reason: Schema.String,
}) {}

/**
 * LLMProviderRegistryFallbackLive — map-based 简单实现（测试与兜底用）。
 *
 * T1.D.1 已完成 12 Provider 真实逻辑实现；此 Fallback 仅维护空 map，
 * 不自动从 Config 装配，依赖外部 register()。供单元测试和兜底场景使用。
 * 生产装配请使用 LLMProviderRegistryLive（从 Config 自动装配 12 Provider）。
 */
export const LLMProviderRegistryFallbackLive = Layer.effect(
  LLMProviderRegistry,
  Effect.gen(function* () {
    const ref = yield* Ref.make<Map<string, LLMProviderService>>(new Map())
    let activeProvider = ""
    return LLMProviderRegistry.of({
      get: (providerName) =>
        Effect.gen(function* () {
          const map = yield* Ref.get(ref)
          const svc = map.get(providerName)
          if (!svc) {
            return yield* Effect.fail<ProviderUnavailableError>(
              new ProviderUnavailableError({ providerName, reason: `Provider '${providerName}' 未注册（FallbackLive，未自动装配）` }),
            )
          }
          return svc
        }),
      register: (providerName, service) =>
        Ref.update(ref, (map) => {
          const next = new Map(map)
          next.set(providerName, service)
          if (!activeProvider) activeProvider = providerName
          return next
        }),
      list: () =>
        Ref.get(ref).pipe(Effect.map((map) => Array.from(map.keys()))),
      getActive: () =>
        Effect.gen(function* () {
          const map = yield* Ref.get(ref)
          if (!activeProvider && map.size > 0) {
            activeProvider = Array.from(map.keys())[0]!
          }
          if (!activeProvider) {
            return yield* Effect.fail<ProviderUnavailableError>(
              new ProviderUnavailableError({ providerName: "", reason: "无激活 provider（FallbackLive，需先 register）" }),
            )
          }
          const svc = map.get(activeProvider)
          if (!svc) {
            return yield* Effect.fail<ProviderUnavailableError>(
              new ProviderUnavailableError({ providerName: activeProvider, reason: `激活 provider '${activeProvider}' 未注册（FallbackLive）` }),
            )
          }
          return svc
        }),
    })
  }),
)

// ============================================================================
// LLMProviderRegistryLive — 生产实现（T2.D.2: 完善 Service 骨架）
// ============================================================================

/**
 * LLMProviderRegistryLive — 生产实现（T2.D.2）。
 *
 * T1.D.1 已完成 12 Provider 真实逻辑实现。本 Layer 在初始化时从 ConfigManager
 * 加载 Config，遍历 `Config.providers`（key=provider name, value=ProviderConfig），
 * 调用 `createProvider()`（来自 ./registry.ts）创建 LLMProviderService 实例并注册。
 * 默认激活 provider 为 `Config.provider`。
 *
 * Config schema 的 ProviderConfig.type 当前限制为 "openai"|"anthropic"（Python
 * 版本继承），其他 10 种 provider（google/groq/mistral/azure/openrouter/together/
 * deepseek/ollama/lmstudio/mock）可通过 register() 在运行时注册。
 *
 * Config 未加载或 createProvider 失败时，map 保持空，Layer 仍可装配（get/getActive
 * 会返回 ProviderUnavailableError，调用方降级处理）。
 *
 * 依赖：ConfigManager（必须），T1.D.1 已完成的 12 Provider 工厂（./providers/*.ts）。
 */
export const LLMProviderRegistryLive = Layer.effect(
  LLMProviderRegistry,
  Effect.gen(function* () {
    const config = yield* ConfigManager
    const ref = yield* Ref.make<Map<string, LLMProviderService>>(new Map())
    let activeProvider = ""

    // 初始化：尝试从 Config 加载并注册所有 provider（T1.D.1 已完成）
    const cfgResult = yield* config.getCurrent().pipe(Effect.either)
    if (Either.isRight(cfgResult)) {
      const cfg = cfgResult.right
      const providers = (cfg as { providers?: Record<string, unknown> }).providers ?? {}
      for (const [name, pcfgRaw] of Object.entries(providers)) {
        const pcfg = pcfgRaw as {
          type?: string
          api_key?: unknown
          base_url?: string
          model?: string
          max_tokens?: number
          temperature?: number
          top_p?: number
          stream?: boolean
          thinking?: { enabled?: boolean; reasoning_effort?: string }
          connect_timeout?: number
          request_timeout?: number
        }
        const providerConfig: RuntimeProviderConfig = {
          type: (pcfg.type ?? "openai") as ProviderType,
          apiKey: getSecretValue(pcfg.api_key as never),
          baseUrl: pcfg.base_url ?? "",
          model: pcfg.model ?? "",
          maxTokens: pcfg.max_tokens ?? 8192,
          temperature: pcfg.temperature ?? 0.7,
          topP: pcfg.top_p ?? 1.0,
          stream: pcfg.stream ?? true,
          thinking: {
            enabled: pcfg.thinking?.enabled ?? false,
            reasoningEffort: (pcfg.thinking?.reasoning_effort as "low" | "medium" | "high") ?? "high",
          },
          connectTimeoutMs: Math.round((pcfg.connect_timeout ?? 10) * 1000),
          requestTimeoutMs: Math.round((pcfg.request_timeout ?? 60) * 1000),
        }
        const svcResult = yield* createProvider(providerConfig).pipe(Effect.either)
        if (Either.isRight(svcResult)) {
          const map = yield* Ref.get(ref)
          const next = new Map(map)
          next.set(name, svcResult.right)
          yield* Ref.set(ref, next)
        }
      }
      activeProvider = (cfg as { provider?: string }).provider ?? ""
    }

    return LLMProviderRegistry.of({
      get: (providerName) =>
        Effect.gen(function* () {
          const map = yield* Ref.get(ref)
          const svc = map.get(providerName)
          if (!svc) {
            return yield* Effect.fail<ProviderUnavailableError>(
              new ProviderUnavailableError({ providerName, reason: `Provider '${providerName}' 未注册（LLMProviderRegistryLive）` }),
            )
          }
          return svc
        }),
      register: (providerName, service) =>
        Ref.update(ref, (map) => {
          const next = new Map(map)
          next.set(providerName, service)
          if (!activeProvider) activeProvider = providerName
          return next
        }),
      list: () =>
        Ref.get(ref).pipe(Effect.map((map) => Array.from(map.keys()))),
      getActive: () =>
        Effect.gen(function* () {
          const map = yield* Ref.get(ref)
          if (!activeProvider && map.size > 0) {
            activeProvider = Array.from(map.keys())[0]!
          }
          if (!activeProvider) {
            return yield* Effect.fail<ProviderUnavailableError>(
              new ProviderUnavailableError({ providerName: "", reason: "无激活 provider（LLMProviderRegistryLive，Config 未加载或无 provider）" }),
            )
          }
          const svc = map.get(activeProvider)
          if (!svc) {
            return yield* Effect.fail<ProviderUnavailableError>(
              new ProviderUnavailableError({ providerName: activeProvider, reason: `激活 provider '${activeProvider}' 未注册（LLMProviderRegistryLive）` }),
            )
          }
          return svc
        }),
    })
  }),
)

export class ProviderService extends Context.Tag("ProviderService")<
  ProviderService,
  {
    readonly getProvider: () => Effect.Effect<string>
    readonly setProvider: (name: string) => Effect.Effect<void>
    readonly getModel: () => Effect.Effect<string>
    readonly setModel: (model: string) => Effect.Effect<void>
    readonly getState: () => Effect.Effect<ProviderState>
    /**
     * 调用 LLM 生成回复（T1.D.9）。
     *
     * T1.D.1 已完成 12 Provider 真实逻辑实现；complete() 委托给
     * LLMProviderRegistry（生产用 LLMProviderRegistryLive，测试用 FallbackLive）。
     *
     * @param messages 消息列表
     * @param options 生成选项（temperature/maxTokens 等）
     * @returns LLM 生成的回复
     */
    readonly complete: (
      messages: ReadonlyArray<{ readonly role: string; readonly content: string }>,
      options?: { readonly systemPrompt?: string; readonly temperature?: number; readonly maxTokens?: number },
    ) => Effect.Effect<ReadonlyArray<LLMEvent>, ProviderUnavailableError, LLMProviderRegistry>
  }
>() {}

export const ProviderServiceLive = Layer.effect(
  ProviderService,
  Effect.gen(function* () {
    const config = yield* ConfigManager
    const initial: ProviderState = yield* config.getCurrent().pipe(
      Effect.map((cfg) => {
        const p = cfg.providers[cfg.provider]
        return { provider: cfg.provider, model: p?.model ?? "" }
      }),
      Effect.catchTag("ConfigValidationError", () =>
        Effect.succeed({ provider: DEFAULT_PROVIDER, model: DEFAULT_MODEL }),
      ),
    )
    const ref = yield* Ref.make<ProviderState>({
      provider: initial.provider,
      model: initial.model,
    })
    return ProviderService.of({
      getProvider: () => Ref.get(ref).pipe(Effect.map((s) => s.provider)),
      setProvider: (name: string) =>
        Ref.update(ref, (s) => ({ ...s, provider: name })),
      getModel: () => Ref.get(ref).pipe(Effect.map((s) => s.model)),
      setModel: (model: string) =>
        Ref.update(ref, (s) => ({ ...s, model })),
      getState: () => Ref.get(ref),
      // T1.D.9: complete() 委托给 LLMProviderRegistry（T1.D.1 已完成 12 Provider）
      complete: (messages, options) =>
          Effect.gen(function* () {
            const registry = yield* LLMProviderRegistry
            const state = yield* Ref.get(ref)
            const llmSvc = yield* registry.get(state.provider)
            const request = {
              model: { provider: state.provider, model: state.model },
              messages: messages.map((m) => ({ role: m.role as "user" | "assistant" | "system", content: m.content })),
              systemPrompt: options?.systemPrompt ?? "",
              temperature: options?.temperature ?? 0.7,
              maxTokens: options?.maxTokens ?? 4096,
              stream: false,
              tools: [],
            } satisfies LLMRequest
            return yield* llmSvc.generate(request)
          }) as Effect.Effect<ReadonlyArray<LLMEvent>, ProviderUnavailableError, never>,
    })
  }),
)

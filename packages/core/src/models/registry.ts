// ModelRegistryService Effect Service
// 对应 Python: codepilot/models/registry.py 的 ModelRegistry + get_default_registry
// 全盘 Effect-TS (ADR-024): ModelRegistry → ModelRegistryService (Context.Tag)
//
// 设计要点:
// - 内置模型目录 (BUILTIN_MODELS) 与 Python _BUILTIN_MODELS 一致
// - 别名解析 (aliases → canonical name)
// - ModelRegistryPricingLive 适配 ModelRegistryService → cost.PricingProvider
// - getBuiltinRegistry 工厂函数 (与 Python get_default_registry 单例对齐)

import { Context, Effect, Layer } from "effect"
import { ModelInfo, ModelPricing, ModelCapabilities } from "./schema"
import {
  DEFAULT_MODEL_PRICING,
  ModelRegistryError,
  type ModelInfoSnapshot,
  type ModelPricingSnapshot,
} from "./types"
import { PricingProvider } from "../cost/service"

// ---------------------------------------------------------------------------
// 内置模型目录 (对应 Python _BUILTIN_MODELS, 与源码完全一致)
// ---------------------------------------------------------------------------

type ModelInit = ConstructorParameters<typeof ModelInfo>[0]

const BUILTIN_MODELS: ReadonlyArray<ModelInit> = [
  {
    name: "deepseek-chat",
    display_name: "DeepSeek Chat",
    provider: "deepseek",
    context_window: 65536,
    max_output_tokens: 8192,
    pricing: new ModelPricing({ input: 0.27, output: 1.1 }),
    capabilities: new ModelCapabilities({ tool_call: true, reasoning: false }),
    aliases: ["deepseek-v3"],
  },
  {
    name: "deepseek-reasoner",
    display_name: "DeepSeek Reasoner (R1)",
    provider: "deepseek",
    context_window: 65536,
    max_output_tokens: 8192,
    pricing: new ModelPricing({ input: 0.55, output: 2.19 }),
    capabilities: new ModelCapabilities({ tool_call: true, reasoning: true }),
    aliases: ["deepseek-r1"],
  },
  {
    name: "astron-code-latest",
    display_name: "Astron Code (Latest)",
    provider: "xunfei",
    context_window: 128000,
    max_output_tokens: 8192,
    pricing: new ModelPricing({ input: 0.5, output: 2.0 }),
    capabilities: new ModelCapabilities({ tool_call: true, reasoning: false }),
  },
  {
    name: "sensenova-6.7-flash-lite",
    display_name: "SenseNova 6.7 Flash Lite",
    provider: "sensenova",
    context_window: 128000,
    max_output_tokens: 8192,
    pricing: new ModelPricing({ input: 0.1, output: 0.4 }),
    capabilities: new ModelCapabilities({ tool_call: true, reasoning: false }),
  },
  {
    name: "claude-sonnet-4-20250514",
    display_name: "Claude Sonnet 4",
    provider: "anthropic",
    context_window: 200000,
    max_output_tokens: 16384,
    pricing: new ModelPricing({ input: 3.0, output: 15.0, cache_read: 0.3, cache_write: 3.75 }),
    capabilities: new ModelCapabilities({
      tool_call: true,
      vision: true,
      reasoning: true,
      prompt_cache: true,
    }),
    aliases: ["claude-sonnet-4", "sonnet-4"],
  },
  {
    name: "claude-opus-4-20250514",
    display_name: "Claude Opus 4",
    provider: "anthropic",
    context_window: 200000,
    max_output_tokens: 16384,
    pricing: new ModelPricing({ input: 15.0, output: 75.0, cache_read: 1.5, cache_write: 18.75 }),
    capabilities: new ModelCapabilities({
      tool_call: true,
      vision: true,
      reasoning: true,
      prompt_cache: true,
    }),
    aliases: ["claude-opus-4", "opus-4"],
  },
  {
    name: "claude-3-5-sonnet-20241022",
    display_name: "Claude 3.5 Sonnet",
    provider: "anthropic",
    context_window: 200000,
    max_output_tokens: 8192,
    pricing: new ModelPricing({ input: 3.0, output: 15.0, cache_read: 0.3, cache_write: 3.75 }),
    capabilities: new ModelCapabilities({
      tool_call: true,
      vision: true,
      reasoning: false,
      prompt_cache: true,
    }),
    aliases: ["claude-3-5-sonnet", "claude-3.5-sonnet"],
  },
  {
    name: "gpt-4o",
    display_name: "GPT-4o",
    provider: "openai",
    context_window: 128000,
    max_output_tokens: 16384,
    pricing: new ModelPricing({ input: 2.5, output: 10.0, cache_read: 1.25 }),
    capabilities: new ModelCapabilities({
      tool_call: true,
      vision: true,
      reasoning: false,
      prompt_cache: true,
    }),
  },
  {
    name: "gpt-4o-mini",
    display_name: "GPT-4o Mini",
    provider: "openai",
    context_window: 128000,
    max_output_tokens: 16384,
    pricing: new ModelPricing({ input: 0.15, output: 0.6, cache_read: 0.075 }),
    capabilities: new ModelCapabilities({
      tool_call: true,
      vision: true,
      reasoning: false,
      prompt_cache: true,
    }),
  },
  {
    name: "gpt-4-turbo",
    display_name: "GPT-4 Turbo",
    provider: "openai",
    context_window: 128000,
    max_output_tokens: 4096,
    pricing: new ModelPricing({ input: 10.0, output: 30.0 }),
    capabilities: new ModelCapabilities({ tool_call: true, vision: true, reasoning: false }),
  },
  {
    name: "o1",
    display_name: "OpenAI o1",
    provider: "openai",
    context_window: 200000,
    max_output_tokens: 100000,
    pricing: new ModelPricing({ input: 15.0, output: 60.0 }),
    capabilities: new ModelCapabilities({ tool_call: true, vision: true, reasoning: true }),
  },
  {
    name: "o1-mini",
    display_name: "OpenAI o1 Mini",
    provider: "openai",
    context_window: 128000,
    max_output_tokens: 65536,
    pricing: new ModelPricing({ input: 3.0, output: 12.0 }),
    capabilities: new ModelCapabilities({ tool_call: true, reasoning: true }),
  },
]

// ---------------------------------------------------------------------------
// ModelRegistryService Effect Service (对应 Python ModelRegistry)
// ---------------------------------------------------------------------------

export class ModelRegistryService extends Context.Tag("ModelRegistryService")<
  ModelRegistryService,
  {
    /** 注册模型; 同名模型被覆盖 */
    readonly register: (model: ModelInfo) => Effect.Effect<void, ModelRegistryError>
    /** 按名称或别名获取模型信息; 未找到返回 null */
    readonly getModel: (name: string) => Effect.Effect<ModelInfo | null, ModelRegistryError>
    /** 获取模型定价; 未找到返回默认定价 (对应 Python get_pricing) */
    readonly getPricing: (name: string) => Effect.Effect<ModelPricing, ModelRegistryError>
    /** 列出所有已注册模型 */
    readonly listModels: () => Effect.Effect<ReadonlyArray<ModelInfo>, ModelRegistryError>
    /** 按提供商过滤 */
    readonly listByProvider: (
      provider: string,
    ) => Effect.Effect<ReadonlyArray<ModelInfo>, ModelRegistryError>
    /** 解析别名, 返回规范名称 */
    readonly resolveAlias: (name: string) => Effect.Effect<string, ModelRegistryError>
  }
>() {}

// ---------------------------------------------------------------------------
// 内部: ModelInfo → snapshot 工具
// ---------------------------------------------------------------------------

function toSnapshot(m: ModelInfo): ModelInfoSnapshot {
  return {
    name: m.name,
    displayName: m.display_name,
    provider: m.provider,
    contextWindow: m.context_window,
    maxOutputTokens: m.max_output_tokens,
    pricing: {
      input: m.pricing.input,
      output: m.pricing.output,
      cacheRead: m.pricing.cache_read,
      cacheWrite: m.pricing.cache_write,
    },
    capabilities: {
      toolCall: m.capabilities.tool_call,
      vision: m.capabilities.vision,
      reasoning: m.capabilities.reasoning,
      streaming: m.capabilities.streaming,
      promptCache: m.capabilities.prompt_cache,
    },
    aliases: m.aliases,
  }
}

function toPricingSnapshot(p: ModelPricing): ModelPricingSnapshot {
  return {
    input: p.input,
    output: p.output,
    cacheRead: p.cache_read,
    cacheWrite: p.cache_write,
  }
}

// ---------------------------------------------------------------------------
// ModelRegistryLive Layer (对应 Python get_default_registry 单例)
// ---------------------------------------------------------------------------

/**
 * 创建 ModelRegistryService Live Layer。
 * 默认加载内置模型目录 (与 Python get_default_registry 一致)。
 */
export const ModelRegistryLive = Layer.effect(
  ModelRegistryService,
  Effect.gen(function* () {
    const models = new Map<string, ModelInfo>()
    const aliases = new Map<string, string>()

    const loadBuiltin = () =>
      Effect.sync(() => {
        for (const init of BUILTIN_MODELS) {
          const m = new ModelInfo(init)
          models.set(m.name, m)
          for (const alias of m.aliases) {
            aliases.set(alias, m.name)
          }
        }
      })

    yield* loadBuiltin()

    return ModelRegistryService.of({
      register: (model) =>
        Effect.sync(() => {
          models.set(model.name, model)
          for (const alias of model.aliases) {
            aliases.set(alias, model.name)
          }
        }),

      getModel: (name) =>
        Effect.sync(() => {
          const canonical = aliases.get(name) ?? name
          return models.get(canonical) ?? null
        }),

      getPricing: (name) =>
        Effect.gen(function* () {
          const canonical = aliases.get(name) ?? name
          const m = models.get(canonical)
          if (m === undefined) {
            // 与 Python 一致: 未找到返回默认定价
            return new ModelPricing({
              input: DEFAULT_MODEL_PRICING.input,
              output: DEFAULT_MODEL_PRICING.output,
              cache_read: DEFAULT_MODEL_PRICING.cacheRead,
              cache_write: DEFAULT_MODEL_PRICING.cacheWrite,
            })
          }
          return m.pricing
        }),

      listModels: () => Effect.sync(() => Array.from(models.values())),

      listByProvider: (provider) =>
        Effect.sync(() =>
          Array.from(models.values()).filter((m) => m.provider === provider),
        ),

      resolveAlias: (name) => Effect.sync(() => aliases.get(name) ?? name),
    })
  }),
)

// ---------------------------------------------------------------------------
// ModelRegistryPricingLive: 适配 ModelRegistryService → cost.PricingProvider
// ---------------------------------------------------------------------------

/**
 * 将 ModelRegistryService 适配为 PricingProvider。
 * 使用此 Layer 时, CostService 可通过 ModelRegistry 取价 (替代 FallbackPricingLive)。
 */
export const ModelRegistryPricingLive = Layer.effect(
  PricingProvider,
  Effect.gen(function* () {
    const registry = yield* ModelRegistryService
    return PricingProvider.of({
      getPricing: (model) =>
        Effect.gen(function* () {
          const p = yield* registry.getPricing(model)
          return toPricingSnapshot(p)
        }),
    })
  }),
)

// ---------------------------------------------------------------------------
// 工厂: 直接构造一个加载内置目录的 ModelRegistry (与 Python get_default_registry 对齐)
// ---------------------------------------------------------------------------

/** 创建内置模型目录的 ModelInfo 数组 (供测试 / 直接消费) */
export function listBuiltinModels(): ReadonlyArray<ModelInfo> {
  return BUILTIN_MODELS.map((init) => new ModelInfo(init))
}

/** 内置模型目录的快照 (供消费方无需 Effect 即可读取) */
export function listBuiltinModelSnapshots(): ReadonlyArray<ModelInfoSnapshot> {
  return listBuiltinModels().map(toSnapshot)
}

// 暴露内部工具供测试使用
export { toSnapshot, toPricingSnapshot, BUILTIN_MODELS }

// @codepilot/core — Provider 注册中心
// 对应 Python: providers._impl.__init__ 的 provider 导出
// 12 Provider 适配：openai / anthropic / google / groq / mistral / azure /
//                    openrouter / together / deepseek / ollama / lmstudio / mock
//
// 全盘 Effect-TS (ADR-024): provider 实例通过 Effect Service 注入，
// 此处提供工厂函数与注册表，具体 HTTP transport 由各 provider 文件实现。

import { Effect } from "effect"
import { type LLMProviderService } from "@codepilot/llm"
import { DEFAULT_PROVIDER_CONFIG, type ProviderConfig, type ProviderType } from "./types"
import {
  anthropicFactory,
  azureFactory,
  deepseekFactory,
  googleFactory,
  groqFactory,
  lmstudioFactory,
  mistralFactory,
  mockFactory,
  ollamaFactory,
  openaiFactory,
  openrouterFactory,
  togetherFactory,
} from "./providers"

/** Provider 工厂：根据 config 创建 LLMProviderService。 */
export type ProviderFactory = (
  config: ProviderConfig,
) => Effect.Effect<LLMProviderService, never, never>

/** Provider 注册表条目 */
export interface ProviderEntry {
  readonly id: ProviderType
  readonly factory: ProviderFactory
}

/** 已注册的 provider 工厂（对应 12 个真实 provider 实现） */
export const PROVIDER_REGISTRY: ReadonlyArray<ProviderEntry> = [
  { id: "openai", factory: openaiFactory },
  { id: "anthropic", factory: anthropicFactory },
  { id: "google", factory: googleFactory },
  { id: "groq", factory: groqFactory },
  { id: "mistral", factory: mistralFactory },
  { id: "azure", factory: azureFactory },
  { id: "openrouter", factory: openrouterFactory },
  { id: "together", factory: togetherFactory },
  { id: "deepseek", factory: deepseekFactory },
  { id: "ollama", factory: ollamaFactory },
  { id: "lmstudio", factory: lmstudioFactory },
  { id: "mock", factory: mockFactory },
]

/** 按 ID 查找 provider 工厂。 */
export function findProviderFactory(id: string): ProviderEntry | undefined {
  return PROVIDER_REGISTRY.find((e) => e.id === id)
}

/** 从 config.type 查找工厂并创建 provider Service。 */
export function createProvider(
  config: ProviderConfig,
): Effect.Effect<LLMProviderService, Error> {
  return Effect.gen(function* () {
    const entry = findProviderFactory(config.type)
    if (entry === undefined) {
      return yield* Effect.fail(new Error(`未注册的 provider 类型: ${config.type}`))
    }
    return yield* entry.factory(config)
  })
}

/** 从 config 构造 LLMProvider Layer。 */
export function providerLayer(config: ProviderConfig) {
  // Layer.effect 的导入延迟到调用处以避免循环
  // 此处返回 Effect，由调用方包成 Layer
  return createProvider(config)
}

/** 获取所有已注册 provider 的 ID 列表。 */
export function listProviderIds(): ReadonlyArray<ProviderType> {
  return PROVIDER_REGISTRY.map((e) => e.id)
}

export { DEFAULT_PROVIDER_CONFIG }
export type { ProviderConfig, ProviderType } from "./types"

// @codepilot/core — Provider 注册中心
// 对应 Python: providers._impl.__init__ 的 provider 导出
// 12 Provider 适配：openai / anthropic / azure / bedrock / google / mistral /
//                    deepseek / openrouter / together / groq / fireworks / sensenova
//
// 全盘 Effect-TS (ADR-024): provider 实例通过 Effect Service 注入，
// 此处提供工厂函数与注册表（不在此处硬编码 12 个具体 HTTP provider 实现，
// 具体 HTTP transport 由调用方基于 @codepilot/llm 的 LLMProviderService 组装）

import { Effect } from "effect"
import { LLMProvider, type LLMProviderService } from "@codepilot/llm"
import { DEFAULT_PROVIDER_CONFIG, type ProviderConfig } from "./types"

/** Provider 工厂：根据 config 创建 LLMProviderService（占位实现，具体 HTTP 接入在后续阶段） */
export type ProviderFactory = (config: ProviderConfig) => Effect.Effect<LLMProviderService, never, never>

/** Provider 注册表条目 */
export interface ProviderEntry {
  readonly id: string
  readonly factory: ProviderFactory
}

/** 已注册的 provider 工厂（对应 12 个 provider 适配） */
export const PROVIDER_REGISTRY: ReadonlyArray<ProviderEntry> = [
  { id: "openai", factory: stubFactory("openai") },
  { id: "anthropic", factory: stubFactory("anthropic") },
  { id: "azure", factory: stubFactory("azure") },
  { id: "bedrock", factory: stubFactory("bedrock") },
  { id: "google", factory: stubFactory("google") },
  { id: "mistral", factory: stubFactory("mistral") },
  { id: "deepseek", factory: stubFactory("deepseek") },
  { id: "openrouter", factory: stubFactory("openrouter") },
  { id: "together", factory: stubFactory("together") },
  { id: "groq", factory: stubFactory("groq") },
  { id: "fireworks", factory: stubFactory("fireworks") },
  { id: "sensenova", factory: stubFactory("sensenova") },
]

/** 占位工厂：返回一个总是失败的 provider（具体 HTTP 实现在 T2.8+ 接入） */
function stubFactory(id: string): ProviderFactory {
  return (_config: ProviderConfig) =>
    Effect.succeed({
      id,
      apiVersion: "v1",
      toolResultRole: id === "anthropic" ? "user" : "tool",
      stream: () => {
        throw new Error(`provider ${id} 未接入：具体 HTTP transport 在后续阶段实现`)
      },
      generate: () =>
        Effect.fail({
          _tag: "ProviderError",
          message: `provider ${id} 未接入`,
        } as never),
      nativeTools: () => [],
      formatToolResult: () => ({ role: "tool", tool_call_id: "", content: "" }),
      formatAssistantMessage: () => ({ role: "assistant", content: "" }),
    } as LLMProviderService)
}

/** 按 ID 查找 provider 工厂。 */
export function findProviderFactory(id: string): ProviderEntry | undefined {
  return PROVIDER_REGISTRY.find((e) => e.id === id)
}

/** 从 config.type 查找工厂并创建 provider Service。 */
export function createProvider(config: ProviderConfig): Effect.Effect<LLMProviderService, Error> {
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

export { DEFAULT_PROVIDER_CONFIG }
export type { ProviderConfig } from "./types"
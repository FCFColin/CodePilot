// @codepilot/core — Anthropic Provider 工厂
// 对应 Anthropic Claude API (messages endpoint)
// 独立格式（非 OpenAI 兼容），具体实现在 base-openai.ts 的 makeAnthropicProvider

import { Effect } from "effect"
import { type LLMProviderService } from "@codepilot/llm"
import type { ProviderConfig } from "../types"
import { makeAnthropicProvider } from "./base-openai"

/** 默认 base URL */
export const ANTHROPIC_DEFAULT_BASE_URL = "https://api.anthropic.com"

/** 工厂函数（供 registry 调用，API key 从 config 或环境变量读取）。 */
export function anthropicFactory(
  config: ProviderConfig,
): Effect.Effect<LLMProviderService, never, never> {
  return Effect.succeed(
    makeAnthropicProvider({
      apiKey: config.apiKey ?? process.env["ANTHROPIC_API_KEY"] ?? "",
      baseUrl: config.baseUrl || undefined,
    }),
  )
}

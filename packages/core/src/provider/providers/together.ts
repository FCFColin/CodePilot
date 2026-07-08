// @codepilot/core — Together Provider
// 对应 Together AI API (OpenAI 兼容)

import { Effect } from "effect"
import { type LLMProviderService } from "@codepilot/llm"
import type { ProviderConfig } from "../types"
import { makeOpenAICompatProvider } from "./base-openai"

/** 默认 base URL */
export const TOGETHER_DEFAULT_BASE_URL = "https://api.together.xyz/v1"

/** 工厂函数（供 registry 调用，API key 从 config 或环境变量读取）。 */
export function togetherFactory(
  config: ProviderConfig,
): Effect.Effect<LLMProviderService, never, never> {
  return Effect.succeed(
    makeOpenAICompatProvider({
      id: "together",
      apiKey: config.apiKey ?? process.env["TOGETHER_API_KEY"] ?? "",
      baseUrl: config.baseUrl || TOGETHER_DEFAULT_BASE_URL,
    }),
  )
}

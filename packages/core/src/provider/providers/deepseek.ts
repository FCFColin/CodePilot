// @codepilot/core — DeepSeek Provider
// 对应 DeepSeek API (OpenAI 兼容)

import { Effect } from "effect"
import { type LLMProviderService } from "@codepilot/llm"
import type { ProviderConfig } from "../types"
import { makeOpenAICompatProvider } from "./base-openai"

/** 默认 base URL */
export const DEEPSEEK_DEFAULT_BASE_URL = "https://api.deepseek.com/v1"

/** 工厂函数（供 registry 调用，API key 从 config 或环境变量读取）。 */
export function deepseekFactory(
  config: ProviderConfig,
): Effect.Effect<LLMProviderService, never, never> {
  return Effect.succeed(
    makeOpenAICompatProvider({
      id: "deepseek",
      apiKey: config.apiKey ?? process.env["DEEPSEEK_API_KEY"] ?? "",
      baseUrl: config.baseUrl || DEEPSEEK_DEFAULT_BASE_URL,
    }),
  )
}

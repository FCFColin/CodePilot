// @codepilot/core — OpenRouter Provider
// 对应 OpenRouter API (OpenAI 兼容，聚合多模型路由)

import { Effect } from "effect"
import { type LLMProviderService } from "@codepilot/llm"
import type { ProviderConfig } from "../types"
import { makeOpenAICompatProvider } from "./base-openai"

/** 默认 base URL */
export const OPENROUTER_DEFAULT_BASE_URL = "https://openrouter.ai/api/v1"

/** 工厂函数（供 registry 调用，API key 从 config 或环境变量读取）。 */
export function openrouterFactory(
  config: ProviderConfig,
): Effect.Effect<LLMProviderService, never, never> {
  return Effect.succeed(
    makeOpenAICompatProvider({
      id: "openrouter",
      apiKey: config.apiKey ?? process.env["OPENROUTER_API_KEY"] ?? "",
      baseUrl: config.baseUrl || OPENROUTER_DEFAULT_BASE_URL,
    }),
  )
}

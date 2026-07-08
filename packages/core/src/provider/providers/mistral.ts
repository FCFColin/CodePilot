// @codepilot/core — Mistral Provider
// 对应 Mistral API (OpenAI 兼容，chat endpoint)

import { Effect } from "effect"
import { type LLMProviderService } from "@codepilot/llm"
import type { ProviderConfig } from "../types"
import { makeOpenAICompatProvider } from "./base-openai"

/** 默认 base URL */
export const MISTRAL_DEFAULT_BASE_URL = "https://api.mistral.ai/v1"

/** 工厂函数（供 registry 调用，API key 从 config 或环境变量读取）。 */
export function mistralFactory(
  config: ProviderConfig,
): Effect.Effect<LLMProviderService, never, never> {
  return Effect.succeed(
    makeOpenAICompatProvider({
      id: "mistral",
      apiKey: config.apiKey ?? process.env["MISTRAL_API_KEY"] ?? "",
      baseUrl: config.baseUrl || MISTRAL_DEFAULT_BASE_URL,
    }),
  )
}

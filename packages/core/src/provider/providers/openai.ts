// @codepilot/core — OpenAI Provider
// 对应 OpenAI Chat Completions API (chat/completions endpoint)
// OpenAI 兼容格式的标准实现

import { Effect } from "effect"
import { type LLMProviderService } from "@codepilot/llm"
import type { ProviderConfig } from "../types"
import { makeOpenAICompatProvider } from "./base-openai"

/** 默认 base URL */
export const OPENAI_DEFAULT_BASE_URL = "https://api.openai.com"

/** 创建 OpenAI Provider Service。 */
export function makeOpenAIProvider(
  apiKey: string,
  baseUrl: string,
): LLMProviderService {
  return makeOpenAICompatProvider({
    id: "openai",
    apiKey,
    baseUrl,
  })
}

/** 工厂函数（供 registry 调用，API key 从 config 或环境变量读取）。 */
export function openaiFactory(
  config: ProviderConfig,
): Effect.Effect<LLMProviderService, never, never> {
  return Effect.succeed(
    makeOpenAIProvider(
      config.apiKey ?? process.env["OPENAI_API_KEY"] ?? "",
      config.baseUrl || OPENAI_DEFAULT_BASE_URL,
    ),
  )
}

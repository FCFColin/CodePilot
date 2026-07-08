// @codepilot/core — Groq Provider
// 对应 Groq API (OpenAI 兼容，高推理速度)

import { Effect } from "effect"
import { type LLMProviderService } from "@codepilot/llm"
import type { ProviderConfig } from "../types"
import { makeOpenAICompatProvider } from "./base-openai"

/** 默认 base URL */
export const GROQ_DEFAULT_BASE_URL = "https://api.groq.com/openai"

/** 工厂函数（供 registry 调用，API key 从 config 或环境变量读取）。 */
export function groqFactory(
  config: ProviderConfig,
): Effect.Effect<LLMProviderService, never, never> {
  return Effect.succeed(
    makeOpenAICompatProvider({
      id: "groq",
      apiKey: config.apiKey ?? process.env["GROQ_API_KEY"] ?? "",
      baseUrl: config.baseUrl || GROQ_DEFAULT_BASE_URL,
    }),
  )
}

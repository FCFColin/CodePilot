// @codepilot/core — LM Studio Provider
// 对应 LM Studio 本地 API (OpenAI 兼容，本地运行无需 API key)

import { Effect } from "effect"
import { type LLMProviderService } from "@codepilot/llm"
import type { ProviderConfig } from "../types"
import { makeOpenAICompatProvider } from "./base-openai"

/** 默认 base URL（LM Studio 默认端口 1234） */
export const LMSTUDIO_DEFAULT_BASE_URL = "http://localhost:1234/v1"

/** 工厂函数（供 registry 调用，本地运行无需 API key）。 */
export function lmstudioFactory(
  config: ProviderConfig,
): Effect.Effect<LLMProviderService, never, never> {
  return Effect.succeed(
    makeOpenAICompatProvider({
      id: "lmstudio",
      // LM Studio 本地运行，API key 不强制（使用占位值）
      apiKey: config.apiKey ?? "lm-studio",
      baseUrl: config.baseUrl || LMSTUDIO_DEFAULT_BASE_URL,
    }),
  )
}

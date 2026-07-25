// @codepilot/llm — LM Studio Provider (local)
// LM Studio API 完全兼容 OpenAI 协议，复用 makeOpenAICompatLive
// 默认不需要 API key，使用固定占位值

import { Layer } from "effect"
import { LLMProvider } from "./provider"
import { makeOpenAICompatLive } from "./openai-compat"

export interface LMStudioConfig {
  readonly apiKey?: string
  readonly baseUrl?: string
}

const LMSTUDIO_DEFAULT_BASE_URL = "http://localhost:1234/v1"

export function makeLMStudioLive(config: LMStudioConfig): Layer.Layer<LLMProvider> {
  return makeOpenAICompatLive({
    apiKey: config.apiKey ?? "lm-studio",
    baseUrl: config.baseUrl ?? LMSTUDIO_DEFAULT_BASE_URL,
    id: "lmstudio",
  })
}

export const LMStudioLive: Layer.Layer<LLMProvider> = makeLMStudioLive({
  apiKey: process.env["LMSTUDIO_API_KEY"],
  baseUrl: process.env["LMSTUDIO_BASE_URL"],
})

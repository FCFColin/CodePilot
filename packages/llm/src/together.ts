// @codepilot/llm — Together AI Provider
// Together API 完全兼容 OpenAI 协议，复用 makeOpenAICompatLive

import { Layer } from "effect"
import { LLMProvider } from "./provider"
import { makeOpenAICompatLive } from "./openai-compat"

export interface TogetherConfig {
  readonly apiKey: string
  readonly baseUrl?: string
}

const TOGETHER_DEFAULT_BASE_URL = "https://api.together.xyz/v1"

export function makeTogetherLive(config: TogetherConfig): Layer.Layer<LLMProvider> {
  return makeOpenAICompatLive({
    apiKey: config.apiKey,
    baseUrl: config.baseUrl ?? TOGETHER_DEFAULT_BASE_URL,
    id: "together",
  })
}

export const TogetherLive: Layer.Layer<LLMProvider> = makeTogetherLive({
  apiKey: process.env["TOGETHER_API_KEY"] ?? "",
  baseUrl: process.env["TOGETHER_BASE_URL"],
})

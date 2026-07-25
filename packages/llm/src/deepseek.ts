// @codepilot/llm — DeepSeek Provider
// DeepSeek API 完全兼容 OpenAI 协议，复用 makeOpenAICompatLive

import { Layer } from "effect"
import { LLMProvider } from "./provider"
import { makeOpenAICompatLive } from "./openai-compat"

export interface DeepSeekConfig {
  readonly apiKey: string
  readonly baseUrl?: string
}

const DEEPSEEK_DEFAULT_BASE_URL = "https://api.deepseek.com/v1"

export function makeDeepSeekLive(config: DeepSeekConfig): Layer.Layer<LLMProvider> {
  return makeOpenAICompatLive({
    apiKey: config.apiKey,
    baseUrl: config.baseUrl ?? DEEPSEEK_DEFAULT_BASE_URL,
    id: "deepseek",
  })
}

export const DeepSeekLive: Layer.Layer<LLMProvider> = makeDeepSeekLive({
  apiKey: process.env["DEEPSEEK_API_KEY"] ?? "",
  baseUrl: process.env["DEEPSEEK_BASE_URL"],
})

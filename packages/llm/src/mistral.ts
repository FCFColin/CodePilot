// @codepilot/llm — Mistral Provider
// Mistral API 完全兼容 OpenAI 协议，复用 makeOpenAICompatLive

import { Layer } from "effect"
import { LLMProvider } from "./provider"
import { makeOpenAICompatLive } from "./openai-compat"

export interface MistralConfig {
  readonly apiKey: string
  readonly baseUrl?: string
}

const MISTRAL_DEFAULT_BASE_URL = "https://api.mistral.ai/v1"

export function makeMistralLive(config: MistralConfig): Layer.Layer<LLMProvider> {
  return makeOpenAICompatLive({
    apiKey: config.apiKey,
    baseUrl: config.baseUrl ?? MISTRAL_DEFAULT_BASE_URL,
    id: "mistral",
  })
}

export const MistralLive: Layer.Layer<LLMProvider> = makeMistralLive({
  apiKey: process.env["MISTRAL_API_KEY"] ?? "",
  baseUrl: process.env["MISTRAL_BASE_URL"],
})

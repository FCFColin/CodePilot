// @codepilot/llm — Groq Provider
// Groq API 完全兼容 OpenAI 协议，复用 makeOpenAICompatLive
// Endpoint: https://api.groq.com/openai/v1/chat/completions

import { Layer } from "effect"
import { LLMProvider } from "./provider"
import { makeOpenAICompatLive } from "./openai-compat"

export interface GroqConfig {
  readonly apiKey: string
  readonly baseUrl?: string
}

const GROQ_DEFAULT_BASE_URL = "https://api.groq.com/openai"

export function makeGroqLive(config: GroqConfig): Layer.Layer<LLMProvider> {
  return makeOpenAICompatLive({
    apiKey: config.apiKey,
    baseUrl: config.baseUrl ?? GROQ_DEFAULT_BASE_URL,
    id: "groq",
  })
}

export const GroqLive: Layer.Layer<LLMProvider> = makeGroqLive({
  apiKey: process.env["GROQ_API_KEY"] ?? "",
  baseUrl: process.env["GROQ_BASE_URL"],
})

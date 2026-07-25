// @codepilot/llm — OpenAI Provider
// OpenAI Chat Completions API，复用 makeOpenAICompatLive

import { Layer } from "effect"
import { LLMProvider } from "./provider"
import { makeOpenAICompatLive } from "./openai-compat"

export interface OpenAIConfig {
  readonly apiKey: string
  readonly baseUrl?: string
}

const OPENAI_DEFAULT_BASE_URL = "https://api.openai.com"

export function makeOpenAILive(config: OpenAIConfig): Layer.Layer<LLMProvider> {
  return makeOpenAICompatLive({
    apiKey: config.apiKey,
    baseUrl: config.baseUrl ?? OPENAI_DEFAULT_BASE_URL,
    id: "openai",
  })
}

export const OpenAILive: Layer.Layer<LLMProvider> = makeOpenAILive({
  apiKey: process.env["OPENAI_API_KEY"] ?? "",
  baseUrl: process.env["OPENAI_BASE_URL"],
})

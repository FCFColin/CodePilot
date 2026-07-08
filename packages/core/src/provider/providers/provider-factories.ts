import { Effect } from "effect"
import { type LLMProviderService } from "@codepilot/llm"
import type { ProviderConfig } from "../types"
import { makeOpenAICompatProvider } from "./base-openai"

interface OpenAICompatConfig {
  readonly id: string
  readonly envKey: string
  readonly baseUrl: string
  readonly forceApiKey?: string
}

function makeOpenAICompatFactory(cfg: OpenAICompatConfig) {
  const DEFAULT_BASE_URL = cfg.baseUrl
  const factoryFn = (config: ProviderConfig): Effect.Effect<LLMProviderService, never, never> =>
    Effect.succeed(
      makeOpenAICompatProvider({
        id: cfg.id,
        apiKey: cfg.forceApiKey ?? (config.apiKey ?? process.env[cfg.envKey] ?? ""),
        baseUrl: config.baseUrl || DEFAULT_BASE_URL,
      }),
    )
  return { defaultBaseUrl: DEFAULT_BASE_URL, factory: factoryFn } as const
}

export const { defaultBaseUrl: GROQ_DEFAULT_BASE_URL, factory: groqFactory } = makeOpenAICompatFactory({
  id: "groq", envKey: "GROQ_API_KEY", baseUrl: "https://api.groq.com/openai",
})

export const { defaultBaseUrl: DEEPSEEK_DEFAULT_BASE_URL, factory: deepseekFactory } = makeOpenAICompatFactory({
  id: "deepseek", envKey: "DEEPSEEK_API_KEY", baseUrl: "https://api.deepseek.com/v1",
})

export const { defaultBaseUrl: OPENROUTER_DEFAULT_BASE_URL, factory: openrouterFactory } = makeOpenAICompatFactory({
  id: "openrouter", envKey: "OPENROUTER_API_KEY", baseUrl: "https://openrouter.ai/api/v1",
})

export const { defaultBaseUrl: MISTRAL_DEFAULT_BASE_URL, factory: mistralFactory } = makeOpenAICompatFactory({
  id: "mistral", envKey: "MISTRAL_API_KEY", baseUrl: "https://api.mistral.ai/v1",
})

export const { defaultBaseUrl: TOGETHER_DEFAULT_BASE_URL, factory: togetherFactory } = makeOpenAICompatFactory({
  id: "together", envKey: "TOGETHER_API_KEY", baseUrl: "https://api.together.xyz/v1",
})

export const { defaultBaseUrl: LMSTUDIO_DEFAULT_BASE_URL, factory: lmstudioFactory } = makeOpenAICompatFactory({
  id: "lmstudio", envKey: "LMSTUDIO_API_KEY", baseUrl: "http://localhost:1234/v1",
  forceApiKey: "lm-studio",
})

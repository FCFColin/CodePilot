// @codepilot/llm — OpenRouter Provider 具体实现
// OpenRouter API 完全兼容 OpenAI 协议，复用 makeOpenAICompatLive，仅覆盖 endpoint 与 id
// Endpoint: https://openrouter.ai/api/v1/chat/completions

import { Layer } from "effect"
import { LLMProvider } from "./provider"
import { makeOpenAICompatLive } from "./openai-compat"
// makeSecretStr no longer needed — apiKey is now plain string

// ============================================================================
// OpenRouter 配置
// ============================================================================

export interface OpenRouterConfig {
readonly apiKey: string
/** 自定义 base URL（可选，默认 https://openrouter.ai/api） */
readonly baseUrl?: string
}

/** OpenRouter API 默认 base URL（与 makeOpenAICompatLive 拼接后为 https://openrouter.ai/api/v1/chat/completions）。 */
const OPENROUTER_DEFAULT_BASE_URL = "https://openrouter.ai/api"

// ============================================================================
// makeOpenRouterLive — 创建 OpenRouter Provider Layer
// ============================================================================

/**
 * 创建 OpenRouterLive Layer。
 *
 * OpenRouter API 与 OpenAI 完全兼容，直接复用 OpenAI-compat 实现：
 * - baseUrl: https://openrouter.ai/api
 * - id: "openrouter"（覆盖默认 "openai-compat"）
 * - 消息格式 / 工具调用 / 错误映射均与 OpenAI-compat 一致
 */
export function makeOpenRouterLive(config: OpenRouterConfig): Layer.Layer<LLMProvider> {
  return makeOpenAICompatLive({
    apiKey: config.apiKey,
    baseUrl: config.baseUrl ?? OPENROUTER_DEFAULT_BASE_URL,
    id: "openrouter",
  })
}

/** 默认 OpenRouterLive Layer（从环境变量读取配置）。 */
export const OpenRouterLive: Layer.Layer<LLMProvider> = makeOpenRouterLive({
  apiKey: process.env["OPENROUTER_API_KEY"] ?? "",
  baseUrl: process.env["OPENROUTER_BASE_URL"],
})

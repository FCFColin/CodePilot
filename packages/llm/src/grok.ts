// @codepilot/llm — Grok (xAI) Provider 具体实现
// Grok API 完全兼容 OpenAI 协议，复用 makeOpenAICompatLive，仅覆盖 endpoint 与 id
// Endpoint: https://api.x.ai/v1/chat/completions

import { Layer } from "effect"
import { LLMProvider } from "./provider"
import { makeOpenAICompatLive } from "./openai-compat"
// makeSecretStr no longer needed — apiKey is now plain string

// ============================================================================
// Grok 配置
// ============================================================================

export interface GrokConfig {
readonly apiKey: string
/** 自定义 base URL（可选，默认 https://api.x.ai） */
readonly baseUrl?: string
}

/** Grok API 默认 base URL（与 makeOpenAICompatLive 拼接后为 https://api.x.ai/v1/chat/completions）。 */
const GROK_DEFAULT_BASE_URL = "https://api.x.ai"

// ============================================================================
// makeGrokLive — 创建 Grok Provider Layer
// ============================================================================

/**
 * 创建 GrokLive Layer。
 *
 * Grok API 与 OpenAI 完全兼容，直接复用 OpenAI-compat 实现：
 * - baseUrl: https://api.x.ai
 * - id: "grok"（覆盖默认 "openai-compat"）
 * - 消息格式 / 工具调用 / 错误映射均与 OpenAI-compat 一致
 */
export function makeGrokLive(config: GrokConfig): Layer.Layer<LLMProvider> {
  return makeOpenAICompatLive({
    apiKey: config.apiKey,
    baseUrl: config.baseUrl ?? GROK_DEFAULT_BASE_URL,
    id: "grok",
  })
}

/** 默认 GrokLive Layer（从环境变量读取配置）。 */
export const GrokLive: Layer.Layer<LLMProvider> = makeGrokLive({
  apiKey: process.env["XAI_API_KEY"] ?? process.env["GROK_API_KEY"] ?? "",
  baseUrl: process.env["XAI_BASE_URL"],
})

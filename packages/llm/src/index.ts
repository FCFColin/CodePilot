// @codepilot/llm — 包入口
// 对应 Python: providers/__init__.py + providers._impl.__init__
// 全盘 Effect-TS (ADR-024)

export * from "./types"
export * from "./provider"
export * from "./stream"
export * from "./resilience"
export * from "./failover"
export * from "./anthropic"
export * from "./openai-compat"

import { Layer } from "effect"
import { LLMProvider } from "./provider"
import { makeAnthropicLive, type AnthropicConfig } from "./anthropic"
import { makeOpenAICompatLive, type OpenAICompatConfig } from "./openai-compat"

// ============================================================================
// createProviderFromConfig — 根据 provider type 创建对应 Layer
// ============================================================================

export interface ProviderConfig {
  readonly type: "anthropic" | "openai-compat"
  readonly apiKey: string
  readonly baseUrl?: string
}

/**
 * 根据配置创建对应的 LLMProvider Layer。
 *
 * - type="anthropic" → makeAnthropicLive
 * - type="openai-compat" → makeOpenAICompatLive
 */
export function createProviderFromConfig(config: ProviderConfig): Layer.Layer<LLMProvider> {
  switch (config.type) {
    case "anthropic":
      return makeAnthropicLive(config as AnthropicConfig)
    case "openai-compat":
      return makeOpenAICompatLive(config as OpenAICompatConfig)
  }
}

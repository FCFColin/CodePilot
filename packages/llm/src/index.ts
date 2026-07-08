// @codepilot/llm — 包入口
// 对应 Python: providers/__init__.py + providers._impl.__init__
// 全盘 Effect-TS (ADR-024)

export * from "./types"
export * from "./provider"
export * from "./sse"
export * from "./stream"
export * from "./resilience"
export * from "./rate-limiter"
export * from "./circuit-breaker"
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
  // P3-D9.1.1: apiKey 仍为 string — core→llm 依赖方向致 llm 包无法引入 @codepilot/core 的
  // SafeSecret（循环依赖）。cli 层已用 SecretStr 保护，边界处 getSecret() 取明文传入。
  // 待 SafeSecret 提取为独立 @codepilot/security 包后，llm 层apiKey 改走 SafeSecret。
  // tracker: docs/migration/deferred-items-tracker.md#P3-D9.1.1-llm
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

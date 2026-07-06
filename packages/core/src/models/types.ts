// models 模块类型定义
// 对应 Python: codepilot/models/registry.py 中的 dataclass / Pydantic 模型
// 全盘 Effect-TS (ADR-024): Pydantic → Effect Schema, ModelRegistry → ModelRegistryService
import { Data } from "effect"

// ---------------------------------------------------------------------------
// 错误类型
// ---------------------------------------------------------------------------

export class ModelRegistryError extends Data.Error<"ModelRegistryError"> {
  readonly _tag = "ModelRegistryError"
  constructor(readonly message: string) {
    super()
  }
}

// ---------------------------------------------------------------------------
// 模型定价 ($/1M tokens, 对应 Python ModelPricing)
// ---------------------------------------------------------------------------

export interface ModelPricingSnapshot {
  /** 输入 token 价格 ($/1M tokens) */
  readonly input: number
  /** 输出 token 价格 ($/1M tokens) */
  readonly output: number
  /** 缓存读取价格 ($/1M tokens) */
  readonly cacheRead: number
  /** 缓存写入价格 ($/1M tokens) */
  readonly cacheWrite: number
}

// ---------------------------------------------------------------------------
// 模型能力 (对应 Python ModelCapabilities)
// ---------------------------------------------------------------------------

export interface ModelCapabilitiesSnapshot {
  readonly toolCall: boolean
  readonly vision: boolean
  readonly reasoning: boolean
  readonly streaming: boolean
  readonly promptCache: boolean
}

// ---------------------------------------------------------------------------
// 模型元信息 (对应 Python ModelInfo)
// ---------------------------------------------------------------------------

export interface ModelInfoSnapshot {
  /** 模型标识符 (如 claude-sonnet-4-20250514) */
  readonly name: string
  /** 人类可读名称 */
  readonly displayName: string
  /** 提供商 (anthropic/openai/deepseek 等) */
  readonly provider: string
  /** 最大上下文窗口 (tokens) */
  readonly contextWindow: number
  /** 最大输出 tokens */
  readonly maxOutputTokens: number
  readonly pricing: ModelPricingSnapshot
  readonly capabilities: ModelCapabilitiesSnapshot
  /** 模型别名列表 */
  readonly aliases: ReadonlyArray<string>
}

// ---------------------------------------------------------------------------
// 默认常量
// ---------------------------------------------------------------------------

/** 默认定价 (未知模型保守估计, 对应 Python _DEFAULT_PRICING) */
export const DEFAULT_MODEL_PRICING: ModelPricingSnapshot = {
  input: 0.5,
  output: 2.0,
  cacheRead: 0,
  cacheWrite: 0,
}

export const DEFAULT_MODEL_CAPABILITIES: ModelCapabilitiesSnapshot = {
  toolCall: true,
  vision: false,
  reasoning: false,
  streaming: true,
  promptCache: false,
}

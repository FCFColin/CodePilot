// Cost 模块类型定义
// 对应 Python: codepilot/cost/tracker.py 中的 dataclass
// 全盘 Effect-TS (ADR-024): 错误用 Data.Error, 数据用 readonly interface
import { Data } from "effect"

// ---------------------------------------------------------------------------
// 错误类型
// ---------------------------------------------------------------------------

export class CostError extends Data.Error<"CostError"> {
  readonly _tag = "CostError"
  constructor(readonly message: string) {
    super()
  }
}

// ---------------------------------------------------------------------------
// Token 用量与成本数据结构 (对应 Python UsageRecord + get_session_totals)
// ---------------------------------------------------------------------------

/** 单次 LLM 调用的 token 用量记录 (对应 Python UsageRecord dataclass) */
export interface UsageRecord {
  readonly model: string
  readonly inputTokens: number
  readonly outputTokens: number
  /** Unix 时间戳 (秒); 0 表示未记录 */
  readonly timestamp: number
}

/** 单次成本计算输入 (用于无状态计算) */
export interface TokenUsage {
  readonly model: string
  readonly inputTokens: number
  readonly outputTokens: number
}

/** 单模型的累计用量 */
export interface ModelUsageSummary {
  readonly model: string
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cost: number
}

/** 会话级累计统计 (对应 Python get_session_totals 返回值) */
export interface CostInfo {
  readonly totalInput: number
  readonly totalOutput: number
  readonly totalCost: number
  readonly byModel: ReadonlyArray<ModelUsageSummary>
  readonly numCalls: number
}

/** 模型定价 ($/1M tokens) - 与 models 模块对齐的简化形态 */
export interface ModelPricingSnapshot {
  readonly input: number
  readonly output: number
}

// ---------------------------------------------------------------------------
// 默认配置常量 (迁移自 Python tracker.py 中的 _DEFAULT_PRICE / PRICE_TABLE 回退)
// ---------------------------------------------------------------------------

/** 未知模型的默认价格 ($/1M tokens, 保守估计) */
export const DEFAULT_PRICING: ModelPricingSnapshot = {
  input: 0.5,
  output: 2.0,
}

/**
 * 回退价格表 (与 Python tracker.py 的 PRICE_TABLE 兜底一致)
 * 仅在 ModelRegistryService 不可用时使用; 优先使用 ModelRegistryService 取价。
 */
export const FALLBACK_PRICE_TABLE: Readonly<Record<string, ModelPricingSnapshot>> = {
  "deepseek-chat": { input: 0.27, output: 1.1 },
  "deepseek-reasoner": { input: 0.55, output: 2.19 },
  "astron-code-latest": { input: 0.5, output: 2.0 },
  "claude-sonnet-4-20250514": { input: 3.0, output: 15.0 },
  "claude-opus-4-20250514": { input: 15.0, output: 75.0 },
  "gpt-4o": { input: 2.5, output: 10.0 },
  "gpt-4o-mini": { input: 0.15, output: 0.6 },
}

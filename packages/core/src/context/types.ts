// context 模块类型定义
// 对应 Python: codepilot/context/types.py + _protocols.py + providers/base.py + manager.py(ContextStats)
// 全盘 Effect-TS（ADR-024）：Schema.Class 用于需持久化的数据，interface 用于运行时契约
import { Schema, Effect } from "effect"

// ============================================================================
// 消息与内容块（对应 Python providers.base.Message + Anthropic content blocks）
// ============================================================================

/** Anthropic 风格内容块（灵活结构，支持 text/tool_use/tool_result/thinking）。 */
export interface ContentBlock {
  readonly type: string
  readonly text?: string
  readonly name?: string
  readonly input?: unknown
  readonly content?: unknown
  readonly thinking?: string
  readonly cache_control?: unknown
  readonly [key: string]: unknown
}

/** 消息内容：字符串或内容块数组。 */
export type MessageContent = string | ReadonlyArray<ContentBlock>

/** 对话消息（对应 Python providers.base.Message dataclass）。 */
export interface Message {
  readonly role: string
  readonly content: MessageContent
  /** 内部标记：压缩摘要消息，防止被再次压缩。 */
  readonly _compressed?: boolean
}

// ============================================================================
// 压缩策略（对应 Python compressor.CompressionStrategy Literal）
// ============================================================================

export const COMPRESSION_STRATEGIES = ["summary", "truncate", "hybrid", "layered"] as const
export type CompressionStrategy = (typeof COMPRESSION_STRATEGIES)[number]

// ============================================================================
// 压缩统计（对应 Python types.CompressionStats）— Schema 用于 Drizzle 持久化
// ============================================================================

export class CompressionStats extends Schema.Class<CompressionStats>("CompressionStats")({
  before_tokens: Schema.Int,
  after_tokens: Schema.Int,
  messages_compressed: Schema.Int,
  strategy: Schema.String,
  layers_applied: Schema.Array(Schema.String),
  messages_removed: Schema.Int,
}) {
  static empty: CompressionStats = new CompressionStats({
    before_tokens: 0,
    after_tokens: 0,
    messages_compressed: 0,
    strategy: "none",
    layers_applied: [],
    messages_removed: 0,
  })
}

// ============================================================================
// 上下文统计（对应 Python manager.ContextStats TypedDict）
// ============================================================================

export interface ContextStats {
  readonly totalTokens: number
  readonly maxTokens: number
  readonly utilization: number
  readonly messageCount: number
  readonly compressionCount: number
}

// ============================================================================
// BuildContext（构建后的上下文，ContextService.build 返回）
// ============================================================================

export interface BuildContext {
  readonly systemPrompt: string
  readonly messages: ReadonlyArray<Message>
  readonly compressedSummary: string
  readonly totalTokens: number
  readonly maxTokens: number
  readonly compressionCount: number
}

// ============================================================================
// 错误类型（对应 codepilot_foundation.exceptions）
// ============================================================================

export class ContextError extends Schema.TaggedError<ContextError>()("ContextError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

export class TokenizerError extends Schema.TaggedError<TokenizerError>()("TokenizerError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

// ============================================================================
// SystemContext 提供者接口（对应 Python providers.base.ContextProvider Protocol）
// ============================================================================

/** 上下文提供者：贡献一段文本上下文，由 SystemContext 聚合渲染。 */
export interface SystemContextProvider {
  readonly name: string
  readonly description: string
  /** 返回渲染后的上下文文本。 */
  readonly getContent: () => Effect.Effect<string, ContextError>
  /** 判断是否需要重新加载（默认 True）。 */
  readonly shouldRefresh?: () => Effect.Effect<boolean, ContextError>
}

// ============================================================================
// 运行时配置（对应 Python config.ContextConfig，扁平化便于 context 模块使用）
// ============================================================================

export interface ContextRuntimeConfig {
  readonly maxTokens: number
  readonly compressionThreshold: number
  readonly criticalThreshold: number
  readonly preserveRecentTurns: number
  readonly preserveSystemPrompt: boolean
  readonly compressionStrategy: CompressionStrategy
  readonly saveFullHistory: boolean
  readonly historyFile: string
}

export const DEFAULT_CONTEXT_CONFIG: ContextRuntimeConfig = {
  maxTokens: 120000,
  compressionThreshold: 0.7,
  criticalThreshold: 0.85,
  preserveRecentTurns: 4,
  preserveSystemPrompt: true,
  compressionStrategy: "summary",
  saveFullHistory: true,
  historyFile: ".codepilot_history.jsonl",
}

// ============================================================================
// 分层压缩阈值与参数（对应 Python LayeredCompressor 常量）
// ============================================================================

export const LAYER_THRESHOLDS = {
  LAYER_0: 0.40,
  LAYER_1: 0.60,
  LAYER_2: 0.75,
  LAYER_3: 0.88,
} as const

export const LAYERED_PARAMS = {
  OBSERVATION_HEAD_LINES: 20,
  OBSERVATION_TAIL_LINES: 10,
  MAX_SINGLE_RESULT_CHARS: 8000,
  PRESERVE_RECENT_TURNS: 10,
  SUMMARIZE_BATCH_SIZE: 21,
  PRESERVE_TAIL_RATIO: 0.10,
  /** 角色开销 token 数（OpenAI 经验值约 4 token）。 */
  ROLE_OVERHEAD_TOKENS: 4,
  /** tiktoken 不可用时的字符→token 估算系数。 */
  FALLBACK_CHARS_PER_TOKEN: 3.5,
  /** LRU 缓存上限。 */
  CACHE_MAX_SIZE: 1000,
  /** 单条工具结果截断阈值（字符数）。 */
  MAX_SINGLE_RESULT_TOKENS: 2000,
} as const

// ============================================================================
// 消息重要性评估（用于 hybrid/L2 策略判定保留 vs 摘要 vs 截断）
// ============================================================================

/**
 * 重要消息判定关键词（迁移自 Python _strategy_hybrid.py）。
 * 含 tool_call / 错误 / 用户提问等标志，匹配则保留原文。
 */
export const IMPORTANCE_INDICATORS = {
  /** 角色权重（决定保留优先级） */
  ROLE_WEIGHTS: {
    user: 3,
    assistant: 2,
    tool: 1,
    system: 4,
    ipython: 1,
  } as Record<string, number>,
  /** 错误消息关键词（命中则视为重要） */
  ERROR_KEYWORDS: [
    "error",
    "failed",
    "exception",
    "traceback",
    "fatal",
    "错误",
    "失败",
    "异常",
  ],
  /** 关键决策关键词（命中则视为重要） */
  DECISION_KEYWORDS: [
    "decided",
    "decided to",
    "conclusion",
    "next step",
    "action plan",
    "决定",
    "结论",
    "下一步",
  ],
  /** L2 分层默认保留消息数（最近 N 条原文） */
  L2_RECENT_RAW_COUNT: 6,
  /** L2 分层默认中间摘要批次大小（每 M 条合并为一个摘要） */
  L2_MIDDLE_BATCH_SIZE: 5,
  /** L2 分层默认最旧消息保留关键词数 */
  L2_OLDEST_KEYWORDS_PER_MSG: 3,
  /** hybrid 策略保留的重要消息上限 */
  HYBRID_PRESERVE_IMPORTANT_MAX: 8,
} as const

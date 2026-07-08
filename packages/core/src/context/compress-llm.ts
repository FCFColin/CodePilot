// CompressLLM — 上下文压缩专用 LLM 摘要接口
// 对应 Python: codepilot/context/_strategy_summary.py 的 LLM 调用部分
//
// 设计目的（修复 P1-D06）:
// summary/hybrid/L2 压缩策略需要 LLM 进行真正的摘要（非降级 truncate）。
// 本 Tag 抽象 LLM 摘要能力，由调用方注入具体实现：
//   - 生产环境: 由 T1.D.1 完成 12 Provider 后接入（调用 ProviderService.complete）
//   - 测试环境: 使用 mock 实现（返回预设摘要）
//   - LLM 不可用时: 使用 CompressLLMFallbackLive（返回失败，触发 extractive 降级）
//
// 全盘 Effect-TS（ADR-024）: Context.Tag Service + Effect 错误传播
import { Context, Effect, Layer } from "effect"
import type { Message } from "./types"
import { ContextError } from "./types"

// ============================================================================
// 摘要请求/响应类型
// ============================================================================

/** 摘要请求（对应 Python summarize_messages 入参） */
export interface SummarizeRequest {
  /** 待摘要的消息列表（已过滤保留区） */
  readonly messages: ReadonlyArray<Message>
  /** 当前已累积的摘要（增量摘要时传入） */
  readonly previousSummary?: string
  /** 摘要目标 token 上限（提示 LLM 控制输出长度） */
  readonly targetTokens?: number
  /** 摘要风格：brief=简短 / detailed=详细 / keywords=关键词 */
  readonly style?: "brief" | "detailed" | "keywords"
}

/** 摘要响应 */
export interface SummarizeResponse {
  /** LLM 生成的摘要文本 */
  readonly summary: string
  /** 摘要 token 数（用于统计） */
  readonly tokens: number
  /** 摘要来源：llm / extractive-fallback */
  readonly source: "llm" | "extractive-fallback"
}

// ============================================================================
// CompressLLM Context.Tag（依赖 T1.D.1 完成后接入真实实现）
// ============================================================================

/**
 * CompressLLM — 上下文压缩专用 LLM 摘要服务。
 *
 * 依赖 T1.D.1（12 Provider 实现）完成后接入真实 LLM 调用。
 * 当前仅提供 Fallback Live（返回失败，触发 extractive 降级）。
 */
export class CompressLLM extends Context.Tag("CompressLLM")<
  CompressLLM,
  {
    /**
     * 对消息列表生成摘要。
     * - 调用 LLM Provider 进行真实摘要
     * - 失败时返回 Effect.fail，由调用方降级为 extractive 摘要
     */
    readonly summarize: (req: SummarizeRequest) => Effect.Effect<SummarizeResponse, ContextError>
    /** 探测 LLM 是否可用（不实际调用 LLM） */
    readonly isAvailable: () => Effect.Effect<boolean, never>
  }
>() {}

// ============================================================================
// Fallback Live（LLM 不可用时使用，触发调用方降级 extractive 摘要）
// ============================================================================

/**
 * CompressLLMFallbackLive — LLM 不可用时的占位实现。
 *
 * 行为：
 * - isAvailable 返回 false
 * - summarize 返回 ContextError（调用方应捕获后降级为 extractive）
 *
 * 设计：保持 Layer 可装配，避免未提供 LLM 时整个 ContextLive 构建失败。
 */
export const CompressLLMFallbackLive = Layer.succeed(CompressLLM, {
  summarize: (_req: SummarizeRequest) =>
    Effect.fail(
      new ContextError({
        message: "CompressLLM 不可用（依赖 T1.D.1 待完成后接入），请降级为 extractive 摘要",
      }),
    ),
  isAvailable: () => Effect.succeed(false),
})

// ============================================================================
// 测试用 Mock Live
// ============================================================================

/** 创建一个返回固定摘要的 Mock CompressLLM（用于测试 summary/hybrid/L2 真实路径） */
export const makeMockCompressLLMLive = (
  summarizeFn: (req: SummarizeRequest) => string,
): Layer.Layer<CompressLLM> =>
  Layer.succeed(CompressLLM, {
    summarize: (req: SummarizeRequest) =>
      Effect.sync(() => {
        const summary = summarizeFn(req)
        return {
          summary,
          tokens: Math.ceil(summary.length / 4),
          source: "llm" as const,
        }
      }),
    isAvailable: () => Effect.succeed(true),
  })

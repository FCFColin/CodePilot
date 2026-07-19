// packages/llm/src/route/utils/cache.ts
// Provider 缓存 key 计算与 TTL bucket（共享 utils，Task P1-19）
//
// 提取自 OpenCode 的 cache.ts：Anthropic 有 4-breakpoint cap +
// 5m/1h TTL bucket 的共用语义。此处同时提供一个通用的 cache key hash 函数，
// 供任何需要基于 LLMRequest 字段做缓存键的 provider 使用（如 prompt cache、
// response cache、idempotency key）。

import type { LLMRequest } from "../../types"

// ============================================================================
// 通用 cache key 计算
// ============================================================================

/**
 * 稳定的 JSON 序列化（key 字母序排列，避免对象 key 顺序影响 hash）。
 * 不引入外部依赖，覆盖 plain object / array / primitive 场景。
 */
const stableStringify = (value: unknown): string => {
  if (value === null || value === undefined) return ""
  if (typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) {
    return "[" + value.map(stableStringify).join(",") + "]"
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )
  return (
    "{" +
    entries
      .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`)
      .join(",") +
    "}"
  )
}

/**
 * 简单的 FNV-1a 32 位无符号 hash。
 *
 * 足够做 cache key —— 不引入 crypto / node:crypto 依赖，
 * 不需密码学强度，只需同输入同输出。
 */
const fnv1a = (s: string): string => {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, "0")
}

/**
 * 基于 LLMRequest 关键字段计算稳定的 cache key。
 *
 * 同样的请求字段（model + messages + systemPrompt + tools + maxTokens + temperature）
 * 会产生同样的 key —— 跨进程 / 跨实例可重现。
 *
 * 用途：
 * - response cache（同一请求的 LLM 响应可缓存）
 * - idempotency key（重试时识别同一请求）
 * - prompt cache key（传给支持 prompt cache 的 provider）
 *
 * 不参与 hash 的字段：`stream`（流式与否不影响响应内容）。
 */
export function computeCacheKey(request: LLMRequest): string {
  const payload = {
    model: request.model.provider + "/" + request.model.model,
    messages: request.messages,
    systemPrompt: request.systemPrompt,
    tools: request.tools,
    maxTokens: request.maxTokens,
    temperature: request.temperature,
  }
  return "llm-" + fnv1a(stableStringify(payload))
}

// ============================================================================
// CacheSafeParams — fork agent 共享父 prompt cache 的"安全"参数集合（Task P1-5）
// ============================================================================
//
// 对标 langcli forkedAgent.ts 的 CacheSafeParams：fork agent 时必须与父进程
// 保持一致的参数子集，确保 Anthropic 5min/1h ephemeral prompt cache 命中。
//
// Anthropic prompt cache key 由以下前缀字段构成（wire 层）：
// - model：不同 model 不共享 cache
// - system prompt：作为 cache 前缀的一部分
// - tools：tool schema 顺序敏感（顺序不同 → 不同 cache key）
// - temperature：同 temperature 才命中
// - thinking config：同 budget_tokens 才命中（本字段未直接覆盖，由调用方保证）
//
// messages 不在 CacheSafeParams 中：prompt cache 在 wire 层做前缀匹配，
// 子 agent 追加的新消息只影响 cache breakpoint 之后的内容，前缀仍命中。
// 全量 messages 由 computeCacheKey(request) 处理（response cache / idempotency 用）。
//
// 与 computeCacheKey 的关系：
// - computeCacheKey(request) 哈希全量字段（含 messages）→ 用于 response cache
// - computeCacheKeyFromSafeParams(params) 仅哈希前缀字段 → 用于 prompt cache 共享验证
// 父子 agent 共享 CacheSafeParams 时，computeCacheKeyFromSafeParams 输出一致，
// 即 prompt cache 前缀命中（实际 wire 层命中由 Anthropic 保证）。

/**
 * 影响 prompt cache 命中率的"安全"参数集合。
 *
 * fork agent 时父进程提取自身 CacheSafeParams，注入子 agent；
 * 子 agent 用 applyCacheSafeParams 构造 LLMRequest，保证前缀一致。
 *
 * 字段说明：
 * - model：`"provider/model"` 格式字符串（与 computeCacheKey 内部拼接格式一致）
 * - systemPrompt：system prompt 全文，作为 cache 前缀
 * - tools：tool schema 数组（顺序敏感，readonly 保证不被误改）
 * - temperature：可选，未提供时不参与 cache key（子 agent 用父值）
 * - maxTokens：可选，理论上不影响 Anthropic prompt cache（输出长度），
 *   但 computeCacheKey 包含此字段，故一并共享以保证 response cache 一致性
 */
export interface CacheSafeParams {
  /** Model 标识，`"provider/model"` 格式（与 computeCacheKey 内部拼接一致）。 */
  readonly model: string
  /** System prompt 全文 —— cache 前缀的一部分。 */
  readonly systemPrompt: string
  /** Tool schema 数组（顺序敏感，顺序变化 → cache miss）。 */
  readonly tools: ReadonlyArray<unknown>
  /** Temperature —— 同值才命中。未提供时不参与 cache key。 */
  readonly temperature?: number
  /** Max output tokens —— 理论上不影响 Anthropic prompt cache，但 computeCacheKey 含此字段。 */
  readonly maxTokens?: number
}

/**
 * 从 LLMRequest 提取 CacheSafeParams。
 *
 * 父 agent 调用此函数获取自身 cache-safe 参数，传递给 fork 出的子 agent。
 * model 字段拼接为 `"provider/model"` 格式（与 computeCacheKey 一致）。
 */
export function extractCacheSafeParams(request: LLMRequest): CacheSafeParams {
  return {
    model: request.model.provider + "/" + request.model.model,
    systemPrompt: request.systemPrompt,
    tools: request.tools,
    temperature: request.temperature,
    maxTokens: request.maxTokens,
  }
}

/**
 * 基于 CacheSafeParams 计算稳定的 prompt cache 前缀 key。
 *
 * 仅哈希 cache-safe 字段（不含 messages），用于验证父子 agent 是否共享 cache 前缀。
 * 同样的 CacheSafeParams → 同样的 key（跨进程可重现）。
 *
 * 与 computeCacheKey 的区别：
 * - computeCacheKey：哈希全量字段（含 messages）→ response cache / idempotency
 * - computeCacheKeyFromSafeParams：仅哈希前缀字段 → prompt cache 共享验证
 *
 * 用途：
 * - fork agent 时验证父子前缀一致（命中率验证，不调用真实 API）
 * - 跨实例对比 cache-safe 参数是否变化
 */
export function computeCacheKeyFromSafeParams(params: CacheSafeParams): string {
  const payload = {
    model: params.model,
    systemPrompt: params.systemPrompt,
    tools: params.tools,
    temperature: params.temperature,
    maxTokens: params.maxTokens,
  }
  return "llm-cache-" + fnv1a(stableStringify(payload))
}

/**
 * 将父 agent 的 CacheSafeParams 合并到子 agent 的 LLMRequest。
 *
 * fork agent 时调用：子 agent 用自身的 messages，但继承父的 cache-safe 前缀字段，
 * 确保 Anthropic prompt cache 命中父的前缀。
 *
 * - model：从 `"provider/model"` 字符串拆回 `{ provider, model }`（仅在第一个 "/" 处拆分，
 *   兼容 model 名含 "/" 的 provider）
 * - temperature/maxTokens：params 提供时覆盖 request，否则保留 request 原值
 *
 * 返回新的 LLMRequest（不修改入参）。
 */
export function applyCacheSafeParams(
  request: LLMRequest,
  params: CacheSafeParams,
): LLMRequest {
  const slashIdx = params.model.indexOf("/")
  const provider = slashIdx >= 0 ? params.model.slice(0, slashIdx) : params.model
  const model = slashIdx >= 0 ? params.model.slice(slashIdx + 1) : ""
  return {
    ...request,
    model: { provider, model },
    systemPrompt: params.systemPrompt,
    tools: [...params.tools],
    temperature: params.temperature ?? request.temperature,
    maxTokens: params.maxTokens ?? request.maxTokens,
  }
}

// ============================================================================
// Anthropic prompt-cache breakpoint & TTL
// ============================================================================

/** Breakpoint 计数器，cap 为 provider 允许的最大 breakpoint 数。 */
export interface Breakpoints {
  remaining: number
  dropped: number
}

/**
 * 创建一个 breakpoint 计数器。
 *
 * Anthropic 有 4-breakpoint cap：每个请求最多标记 4 个 cache 断点，
 * 超出部分丢弃。`remaining` 跟踪剩余配额，`dropped` 记录被丢弃的断点数。
 */
export function newBreakpoints(cap: number): Breakpoints {
  return { remaining: cap, dropped: 0 }
}

/**
 * TTL bucket：任何 ≥ 1 小时（3600s）的 TTL 都映射为 `"1h"`，
 * 否则返回 `undefined`（provider 默认 5m）。
 *
 * Anthropic 把 < 1h 的 TTL 视为默认 5m，
 * 故只暴露 5m（默认）/ 1h 两档。
 */
export function ttlBucket(
  ttlSeconds: number | undefined,
): "1h" | undefined {
  return ttlSeconds !== undefined && ttlSeconds >= 3600 ? "1h" : undefined
}

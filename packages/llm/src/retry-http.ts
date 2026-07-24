// @codepilot/llm — HTTP 层重试原语（Task 5.1）
//
// 参考 opencode route/executor.ts 的 retryStatusFailures，省略敏感信息脱敏
// 与 LLMError 包装：仅保留可重试状态码判断 + 指数退避 + retry-after 解析。
// 与 retry.ts 区别：retry.ts 处理瞬时错误（网络层），本文件处理 HTTP 状态码层。

import { Effect, Schema } from 'effect';

// ============================================================================
// 可重试 HTTP 状态码（对应 opencode retryableStatus）
// ============================================================================

/** 可重试的 HTTP 状态码集合：429 / 503 / 504 / 529。 */
export const RETRYABLE_STATUS = new Set<number>([429, 503, 504, 529]);

/** 判断状态码是否可重试。 */
export function isRetryableStatus(status: number): boolean {
  return RETRYABLE_STATUS.has(status);
}

// ============================================================================
// RetryHttpConfig
// ============================================================================

export interface RetryHttpConfig {
  /** 最大重试次数（不含首次尝试），默认 2 */
  readonly maxRetries: number;
  /** 初始延迟毫秒，默认 500 */
  readonly baseDelayMs: number;
  /** 最大延迟毫秒，默认 8000 */
  readonly maxDelayMs: number;
  /** 抖动因子 [0,1)，默认 0.2（延迟在 [1, 1+jitterFactor] 区间随机放大） */
  readonly jitterFactor: number;
}

export const DEFAULT_RETRY_CONFIG: RetryHttpConfig = {
  maxRetries: 2,
  baseDelayMs: 500,
  maxDelayMs: 8000,
  jitterFactor: 0.2,
};

// ============================================================================
// HttpRetryExhausted — 重试耗尽错误
// ============================================================================

export class HttpRetryExhausted extends Schema.TaggedError<HttpRetryExhausted>()(
  'HttpRetryExhausted',
  {
    status: Schema.Number,
    attempts: Schema.Number,
    lastError: Schema.Unknown,
  },
) {}

// ============================================================================
// retry-after 头解析（对应 opencode retryAfterMs，省略 retry-after-ms 变体）
// ============================================================================

/**
 * 解析 `retry-after` 响应头。
 *
 * 支持两种格式（RFC 7231）：
 * - 数字（秒）：`"120"` → 120000 ms
 * - HTTP date：`"Wed, 21 Oct 2026 07:28:00 GMT"` → (date - now) ms
 *
 * 无头或无法解析返回 null。负值（已过期的 date）截断为 0。
 */
export function parseRetryAfter(headers: Record<string, string> | undefined): number | null {
  if (!headers) return null;
  // 大小写不敏感查找
  const value = headers['retry-after'] ?? headers['Retry-After'];
  if (!value) return null;

  // 数字格式（秒）
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);

  // HTTP date 格式
  const date = Date.parse(value);
  if (!Number.isNaN(date)) return Math.max(0, date - Date.now());

  return null;
}

// ============================================================================
// 指数退避延迟计算（对应 opencode retryDelay，加抖动）
// ============================================================================

/**
 * 计算第 attempt 次重试的退避延迟（毫秒）。
 *
 * 公式：`min(baseDelayMs * 2^attempt * (1 + random * jitterFactor), maxDelayMs)`
 *
 * - attempt=0 → baseDelayMs * 1 * [1, 1+jitterFactor]
 * - attempt=1 → baseDelayMs * 2 * [1, 1+jitterFactor]
 * - 受 maxDelayMs 上限约束
 */
export function computeBackoffDelay(attempt: number, config: RetryHttpConfig): number {
  const base = config.baseDelayMs * Math.pow(2, attempt);
  const jitter = 1 + Math.random() * config.jitterFactor;
  return Math.min(base * jitter, config.maxDelayMs);
}

// ============================================================================
// retryHttp — 主函数：包装 HTTP 请求 Effect，加入重试逻辑
// ============================================================================

/** 输入 Effect 的 error 形状：HTTP 状态码 + 可选响应头。 */
export interface HttpErrorShape {
  readonly status: number;
  readonly headers?: Record<string, string>;
}

/**
 * 包装一个 HTTP 请求 Effect，加入重试逻辑。
 *
 * - 可重试状态码（429/503/504/529）：按指数退避 + 抖动延迟重试
 * - 优先遵循 `retry-after` 响应头（不超过 maxDelayMs）
 * - 不可重试状态码（如 400）：立即失败，包装为 HttpRetryExhausted
 * - 达到 maxRetries 仍失败：抛 HttpRetryExhausted
 *
 * error channel 统一为 HttpRetryExhausted，便于上层 Schedule / catchTag 处理。
 */
export function retryHttp<R, A>(
  effect: Effect.Effect<A, HttpErrorShape, R>,
  config: RetryHttpConfig = DEFAULT_RETRY_CONFIG,
): Effect.Effect<A, HttpRetryExhausted, R> {
  // attempt: 第 attemptNo 次尝试（从 1 开始），还剩 retriesLeft 次重试机会
  const attempt = (retriesLeft: number, attemptNo: number): Effect.Effect<A, HttpRetryExhausted, R> =>
    effect.pipe(
      Effect.matchEffect({
        onFailure: (err): Effect.Effect<A, HttpRetryExhausted, R> => {
          // 不可重试状态码（如 400）：立即失败，包装为 HttpRetryExhausted
          if (!isRetryableStatus(err.status) || retriesLeft <= 0) {
            return Effect.fail(
              new HttpRetryExhausted({
                status: err.status,
                attempts: attemptNo,
                lastError: err,
              }),
            );
          }
          // 可重试：计算延迟（优先 retry-after 头，否则指数退避 + 抖动）
          const retryAfter = parseRetryAfter(err.headers);
          const delay =
            retryAfter !== null
              ? Math.min(retryAfter, config.maxDelayMs)
              : computeBackoffDelay(attemptNo - 1, config);
          return Effect.sleep(`${delay} millis`).pipe(
            Effect.flatMap(() => attempt(retriesLeft - 1, attemptNo + 1)),
          );
        },
        onSuccess: Effect.succeed,
      }),
    );

  return attempt(config.maxRetries, 1);
}

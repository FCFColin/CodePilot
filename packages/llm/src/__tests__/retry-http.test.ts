// packages/llm/src/__tests__/retry-http.test.ts
// 测试 HTTP 层重试原语（Task 5.5）
//
// 覆盖：
// - isRetryableStatus: 429/503/504/529 可重试，其他不可重试
// - parseRetryAfter: 数字秒 + HTTP date + 无头返回 null
// - computeBackoffDelay: 指数退避 + 抖动范围 + maxDelayMs 上限
// - retryHttp: 可重试状态最终成功 / 耗尽抛 HttpRetryExhausted / 不可重试立即失败

import { afterEach, describe, expect, it } from 'bun:test';
import { Effect } from 'effect';
import {
  HttpRetryExhausted,
  computeBackoffDelay,
  isRetryableStatus,
  parseRetryAfter,
  retryHttp,
  type HttpErrorShape,
} from '../retry-http';

// ============================================================================
// isRetryableStatus
// ============================================================================

describe('isRetryableStatus', () => {
  it('429 / 503 / 504 / 529 返回 true', () => {
    expect(isRetryableStatus(429)).toBe(true);
    expect(isRetryableStatus(503)).toBe(true);
    expect(isRetryableStatus(504)).toBe(true);
    expect(isRetryableStatus(529)).toBe(true);
  });

  it('其他状态码返回 false', () => {
    expect(isRetryableStatus(200)).toBe(false);
    expect(isRetryableStatus(400)).toBe(false);
    expect(isRetryableStatus(401)).toBe(false);
    expect(isRetryableStatus(403)).toBe(false);
    expect(isRetryableStatus(404)).toBe(false);
    expect(isRetryableStatus(500)).toBe(false);
    expect(isRetryableStatus(0)).toBe(false);
  });
});

// ============================================================================
// parseRetryAfter
// ============================================================================

describe('parseRetryAfter', () => {
  it('数字格式（秒）转为毫秒', () => {
    expect(parseRetryAfter({ 'retry-after': '120' })).toBe(120000);
    expect(parseRetryAfter({ 'retry-after': '0' })).toBe(0);
    expect(parseRetryAfter({ 'retry-after': '1' })).toBe(1000);
  });

  it('HTTP date 格式转为剩余毫秒', () => {
    // 未来 10 秒的日期
    const future = new Date(Date.now() + 10_000).toUTCString();
    const ms = parseRetryAfter({ 'retry-after': future });
    expect(ms).not.toBeNull();
    expect(ms!).toBeGreaterThan(5000); // 容差 5s（执行耗时）
    expect(ms!).toBeLessThanOrEqual(10_000);
  });

  it('过期的 HTTP date 截断为 0', () => {
    const past = new Date(Date.now() - 10_000).toUTCString();
    expect(parseRetryAfter({ 'retry-after': past })).toBe(0);
  });

  it('大小写不敏感（Retry-After）', () => {
    expect(parseRetryAfter({ 'Retry-After': '60' })).toBe(60_000);
  });

  it('无头返回 null', () => {
    expect(parseRetryAfter(undefined)).toBeNull();
    expect(parseRetryAfter({})).toBeNull();
    expect(parseRetryAfter({ 'content-type': 'application/json' })).toBeNull();
  });

  it('无法解析的值返回 null', () => {
    expect(parseRetryAfter({ 'retry-after': 'not-a-number' })).toBeNull();
    expect(parseRetryAfter({ 'retry-after': '' })).toBeNull();
  });
});

// ============================================================================
// computeBackoffDelay
// ============================================================================

describe('computeBackoffDelay', () => {
  // 固定 Math.random 以测试抖动范围
  const originalRandom = Math.random;

  afterEach(() => {
    Math.random = originalRandom;
  });

  it('attempt=0: 延迟 = baseDelayMs * 1 * (1 + random * jitterFactor)', () => {
    Math.random = () => 0; // 抖动 = 1.0
    const config = { maxRetries: 2, baseDelayMs: 500, maxDelayMs: 8000, jitterFactor: 0.2 };
    expect(computeBackoffDelay(0, config)).toBe(500); // 500 * 1 * 1.0
  });

  it('attempt=0 + random=1: 延迟 = baseDelayMs * (1 + jitterFactor)', () => {
    Math.random = () => 1; // 抖动 = 1 + 0.2 = 1.2
    const config = { maxRetries: 2, baseDelayMs: 500, maxDelayMs: 8000, jitterFactor: 0.2 };
    expect(computeBackoffDelay(0, config)).toBe(600); // 500 * 1 * 1.2
  });

  it('attempt=1: 延迟 = baseDelayMs * 2 * 抖动', () => {
    Math.random = () => 0.5; // 抖动 = 1 + 0.5 * 0.2 = 1.1
    const config = { maxRetries: 2, baseDelayMs: 500, maxDelayMs: 8000, jitterFactor: 0.2 };
    expect(computeBackoffDelay(1, config)).toBe(1100); // 500 * 2 * 1.1
  });

  it('受 maxDelayMs 上限约束', () => {
    Math.random = () => 1;
    const config = { maxRetries: 2, baseDelayMs: 500, maxDelayMs: 1000, jitterFactor: 0.2 };
    // attempt=5: 500 * 32 * 1.2 = 19200，但受 1000 上限
    expect(computeBackoffDelay(5, config)).toBe(1000);
  });

  it('抖动在 [1, 1+jitterFactor] 范围内（多次采样）', () => {
    const config = { maxRetries: 2, baseDelayMs: 1000, maxDelayMs: 100_000, jitterFactor: 0.3 };
    // 恢复真实 random，采样多次验证范围
    Math.random = originalRandom;
    for (let i = 0; i < 50; i++) {
      const delay = computeBackoffDelay(0, config);
      // attempt=0: 1000 * 1 * [1.0, 1.3]
      expect(delay).toBeGreaterThanOrEqual(1000);
      expect(delay).toBeLessThanOrEqual(1300);
    }
  });
});

// ============================================================================
// retryHttp
// ============================================================================

describe('retryHttp', () => {
  it('可重试状态最终成功（429 → 200）', async () => {
    let callCount = 0;
    const responses: HttpErrorShape[] = [
      { status: 429, headers: {} },
    ];
    const mockEffect = Effect.gen(function* () {
      const idx = callCount++;
      if (idx < responses.length) {
        return yield* Effect.fail<HttpErrorShape>(responses[idx]!);
      }
      return 'success';
    });
    // 极小延迟避免测试变慢
    const result = await Effect.runPromise(
      retryHttp(mockEffect, {
        maxRetries: 2,
        baseDelayMs: 1,
        maxDelayMs: 10,
        jitterFactor: 0,
      }),
    );
    expect(result).toBe('success');
    expect(callCount).toBe(2); // 第一次 429，第二次成功
  });

  it('达到 maxRetries 抛 HttpRetryExhausted', async () => {
    let callCount = 0;
    const mockEffect = Effect.gen(function* () {
      callCount++;
      return yield* Effect.fail<HttpErrorShape>({ status: 429, headers: {} });
    });
    const result = await Effect.runPromiseExit(
      retryHttp(mockEffect, {
        maxRetries: 1,
        baseDelayMs: 1,
        maxDelayMs: 10,
        jitterFactor: 0,
      }),
    );
    expect(result._tag).toBe('Failure');
    if (result._tag === 'Failure') {
      const err = result.cause;
      // 错误应为 HttpRetryExhausted
      expect(String(err)).toContain('HttpRetryExhausted');
    }
    // maxRetries=1 → 共调用 2 次（首次 + 1 次重试）
    expect(callCount).toBe(2);
  });

  it('不可重试状态（400）立即失败', async () => {
    let callCount = 0;
    const mockEffect = Effect.gen(function* () {
      callCount++;
      return yield* Effect.fail<HttpErrorShape>({ status: 400, headers: {} });
    });
    const result = await Effect.runPromiseExit(
      retryHttp(mockEffect, {
        maxRetries: 3,
        baseDelayMs: 1,
        maxDelayMs: 10,
        jitterFactor: 0,
      }),
    );
    expect(result._tag).toBe('Failure');
    if (result._tag === 'Failure') {
      expect(String(result.cause)).toContain('HttpRetryExhausted');
    }
    // 不可重试：只调用 1 次
    expect(callCount).toBe(1);
  });

  it('遵循 retry-after 头（秒数）', async () => {
    let callCount = 0;
    const mockEffect = Effect.gen(function* () {
      callCount++;
      if (callCount === 1) {
        return yield* Effect.fail<HttpErrorShape>({
          status: 429,
          headers: { 'retry-after': '0' }, // 0 秒，避免真实等待
        });
      }
      return 'success';
    });
    const result = await Effect.runPromise(
      retryHttp(mockEffect, {
        maxRetries: 2,
        baseDelayMs: 1000, // 故意设大，验证 retry-after 优先
        maxDelayMs: 10_000,
        jitterFactor: 0,
      }),
    );
    expect(result).toBe('success');
    expect(callCount).toBe(2);
  });

  it('HttpRetryExhausted 携带正确的 status', async () => {
    const mockEffect = Effect.fail<HttpErrorShape>({ status: 503, headers: {} });
    const result = await Effect.runPromiseExit(
      retryHttp(mockEffect, {
        maxRetries: 0, // 不重试
        baseDelayMs: 1,
        maxDelayMs: 10,
        jitterFactor: 0,
      }),
    );
    expect(result._tag).toBe('Failure');
    if (result._tag === 'Failure') {
      // HttpRetryExhausted 应包含 status=503
      const causeStr = String(result.cause);
      expect(causeStr).toContain('503');
    }
  });
});

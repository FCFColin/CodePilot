// packages/llm/test/client/resilience.test.ts
// Task 12.3: 韧性模块（CircuitBreaker / RateLimiter）桥接测试
//
// 验证点：
// - makeLLMClient 无 resilience 参数：向后兼容，fetch 直接调用
// - makeLLMClient + CircuitBreaker：fetch 成功 → breaker 记录 success
// - makeLLMClient + CircuitBreaker：fetch 连续失败 → breaker OPEN → 后续调用被短路（LLMError）
// - makeLLMClient + RateLimiter：调用后 limiter.getCount 增加
// - makeLLMClient + CircuitBreaker + RateLimiter 同时生效
// - LLMClientResilience 参数传递正确

import { describe, it, expect, mock, beforeEach, afterEach } from 'bun:test';
import { Effect } from 'effect';
import { makeLLMClient } from '../../src/client/client';
import { makeRoute, bearerAuth, makeEndpoint, openaiFraming } from '../../src/route';
import { makeCircuitBreaker } from '../../src/circuit-breaker';
import { makeRateLimiter } from '../../src/rate-limiter';

const buildRoute = () =>
  Effect.runPromise(
    makeRoute({
      protocol: 'openai-chat',
      endpoint: makeEndpoint({ baseUrl: 'https://api.openai.com' }),
      auth: bearerAuth('test-token'),
      framing: openaiFraming,
    }),
  );

const baseReq = {
  model: 'gpt-4',
  messages: [{ role: 'user', content: 'hello' }],
};

const okBody = {
  choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
};

const originalFetch = globalThis.fetch;
beforeEach(() => {
  globalThis.fetch = originalFetch;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
});

// ============================================================================
// 向后兼容：无 resilience 参数
// ============================================================================

describe('makeLLMClient 无 resilience（向后兼容）', () => {
  it('不传 resilience 时直接调用 fetch 并成功', async () => {
    const route = await buildRoute();
    const client = makeLLMClient(route);
    const fetchMock = mock(() =>
      Promise.resolve(new Response(JSON.stringify(okBody), { status: 200 })),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await Effect.runPromise(client.generate(baseReq));
    expect(res.content).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// ============================================================================
// CircuitBreaker 桥接
// ============================================================================

describe('CircuitBreaker 桥接', () => {
  it('fetch 成功时 breaker 记录 success（保持 CLOSED）', async () => {
    const route = await buildRoute();
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 2, resetTimeoutMs: 10_000 }),
    );
    const client = makeLLMClient(route, { breaker });
    globalThis.fetch = mock(() =>
      Promise.resolve(new Response(JSON.stringify(okBody), { status: 200 })),
    ) as unknown as typeof fetch;

    await Effect.runPromise(client.generate(baseReq));
    const state = await Effect.runPromise(breaker.getState);
    expect(state.state).toBe('CLOSED');
    expect(state.failureCount).toBe(0);
  });

  it('fetch 连续失败达 failMax 后 breaker OPEN，后续调用被短路', async () => {
    const route = await buildRoute();
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 2, resetTimeoutMs: 10_000 }),
    );
    const client = makeLLMClient(route, { breaker });
    let fetchCalls = 0;
    globalThis.fetch = mock(() => {
      fetchCalls++;
      return Promise.reject(new Error('failed to fetch'));
    }) as unknown as typeof fetch;

    // 第 1 次：fetch 失败，breaker failureCount=1
    await expect(Effect.runPromise(client.generate(baseReq))).rejects.toThrow(
      /generate\.fetch failed/,
    );
    expect(fetchCalls).toBe(1);
    let state = await Effect.runPromise(breaker.getState);
    expect(state.failureCount).toBe(1);
    expect(state.state).toBe('CLOSED');

    // 第 2 次：fetch 失败，breaker failureCount=2 → OPEN
    await expect(Effect.runPromise(client.generate(baseReq))).rejects.toThrow(
      /generate\.fetch failed/,
    );
    expect(fetchCalls).toBe(2);
    state = await Effect.runPromise(breaker.getState);
    expect(state.state).toBe('OPEN');

    // 第 3 次：breaker OPEN，短路请求，fetch 不应被调用
    await expect(Effect.runPromise(client.generate(baseReq))).rejects.toThrow(
      /circuit breaker open/,
    );
    expect(fetchCalls).toBe(2); // 仍为 2，未调用 fetch
  });

  it('CircuitBreakerOpenError 被映射为 LLMError', async () => {
    const route = await buildRoute();
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 1, resetTimeoutMs: 10_000 }),
    );
    const client = makeLLMClient(route, { breaker });
    globalThis.fetch = mock(() =>
      Promise.reject(new Error('failed to fetch')),
    ) as unknown as typeof fetch;

    // 第 1 次失败 → breaker OPEN
    await expect(Effect.runPromise(client.generate(baseReq))).rejects.toThrow(
      /generate\.fetch failed/,
    );
    // 第 2 次被短路
    try {
      await Effect.runPromise(client.generate(baseReq));
      expect.unreachable('应抛出 LLMError');
    } catch (e) {
      expect(e).toBeInstanceOf(Error);
      expect((e as Error).message).toMatch(/circuit breaker open/);
    }
  });
});

// ============================================================================
// RateLimiter 桥接
// ============================================================================

describe('RateLimiter 桥接', () => {
  it('调用后 limiter.getCount 增加（acquire 被调用）', async () => {
    const route = await buildRoute();
    const limiter = await Effect.runPromise(makeRateLimiter({ count: 10, periodMs: 60_000 }));
    const client = makeLLMClient(route, { limiter });
    globalThis.fetch = mock(() =>
      Promise.resolve(new Response(JSON.stringify(okBody), { status: 200 })),
    ) as unknown as typeof fetch;

    expect(await Effect.runPromise(limiter.getCount)).toBe(0);
    await Effect.runPromise(client.generate(baseReq));
    expect(await Effect.runPromise(limiter.getCount)).toBe(1);
    await Effect.runPromise(client.generate(baseReq));
    expect(await Effect.runPromise(limiter.getCount)).toBe(2);
  });

  it('limiter 不影响成功响应内容', async () => {
    const route = await buildRoute();
    const limiter = await Effect.runPromise(makeRateLimiter({ count: 5, periodMs: 60_000 }));
    const client = makeLLMClient(route, { limiter });
    globalThis.fetch = mock(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: 'with limiter' }, finish_reason: 'stop' }],
          }),
          { status: 200 },
        ),
      ),
    ) as unknown as typeof fetch;

    const res = await Effect.runPromise(client.generate(baseReq));
    expect(res.content).toBe('with limiter');
  });
});

// ============================================================================
// CircuitBreaker + RateLimiter 同时生效
// ============================================================================

describe('CircuitBreaker + RateLimiter 同时生效', () => {
  it('两者同时提供时均被调用', async () => {
    const route = await buildRoute();
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 5, resetTimeoutMs: 10_000 }),
    );
    const limiter = await Effect.runPromise(makeRateLimiter({ count: 10, periodMs: 60_000 }));
    const client = makeLLMClient(route, { breaker, limiter });
    globalThis.fetch = mock(() =>
      Promise.resolve(new Response(JSON.stringify(okBody), { status: 200 })),
    ) as unknown as typeof fetch;

    await Effect.runPromise(client.generate(baseReq));
    // breaker 保持 CLOSED
    const state = await Effect.runPromise(breaker.getState);
    expect(state.state).toBe('CLOSED');
    // limiter 计数增加
    expect(await Effect.runPromise(limiter.getCount)).toBe(1);
  });

  it('两者同时提供时 fetch 失败 → breaker 记录 failure + limiter 计数', async () => {
    const route = await buildRoute();
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 3, resetTimeoutMs: 10_000 }),
    );
    const limiter = await Effect.runPromise(makeRateLimiter({ count: 10, periodMs: 60_000 }));
    const client = makeLLMClient(route, { breaker, limiter });
    globalThis.fetch = mock(() =>
      Promise.reject(new Error('failed to fetch')),
    ) as unknown as typeof fetch;

    await expect(Effect.runPromise(client.generate(baseReq))).rejects.toThrow(
      /generate\.fetch failed/,
    );
    const state = await Effect.runPromise(breaker.getState);
    expect(state.failureCount).toBe(1);
    expect(await Effect.runPromise(limiter.getCount)).toBe(1);
  });
});

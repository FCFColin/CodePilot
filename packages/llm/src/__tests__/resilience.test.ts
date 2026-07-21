import { describe, expect, it } from 'bun:test';
import { Duration, Effect, Ref } from 'effect';
import {
  CircuitBreakerOpenError,
  isTransientError,
  makeCircuitBreaker,
  rateLimit,
  retry,
  retryEffect,
  withCircuitBreaker,
} from '../resilience';

describe('isTransientError', () => {
  it('识别网络瞬时错误', () => {
    expect(isTransientError(new Error('failed to fetch'))).toBe(true);
    expect(isTransientError(new Error('ECONNRESET'))).toBe(true);
    expect(isTransientError(new Error('load failed'))).toBe(true);
  });
  it('非瞬时错误返回 false', () => {
    expect(isTransientError(new Error('invalid api key'))).toBe(false);
    expect(isTransientError(null)).toBe(false);
  });
});

describe('retry (Promise 版)', () => {
  it('成功时不重试', async () => {
    let calls = 0;
    const r = await retry(async () => {
      calls++;
      return 'ok';
    });
    expect(r).toBe('ok');
    expect(calls).toBe(1);
  });
  it('瞬时错误重试到成功', async () => {
    let calls = 0;
    const r = await retry(
      async () => {
        calls++;
        if (calls < 3) throw new Error('failed to fetch');
        return 'ok';
      },
      { attempts: 5, delay: 1 },
    );
    expect(r).toBe('ok');
    expect(calls).toBe(3);
  });
  it('非瞬时错误不重试直接抛出', async () => {
    let calls = 0;
    await expect(
      retry(
        async () => {
          calls++;
          throw new Error('invalid api key');
        },
        { attempts: 5, delay: 1 },
      ),
    ).rejects.toThrow('invalid api key');
    expect(calls).toBe(1);
  });
  it('达到最大次数仍失败则抛出', async () => {
    let calls = 0;
    await expect(
      retry(
        async () => {
          calls++;
          throw new Error('ETIMEDOUT');
        },
        { attempts: 3, delay: 1 },
      ),
    ).rejects.toThrow('ETIMEDOUT');
    expect(calls).toBe(3);
  });
});

describe('retryEffect', () => {
  it('瞬时错误重试到成功', async () => {
    let calls = 0;
    const eff = Effect.gen(function* () {
      calls++;
      if (calls < 2) yield* Effect.fail(new Error('failed to fetch'));
      return 'ok';
    });
    const r = await Effect.runPromise(retryEffect(eff, { attempts: 3, delay: 1 }));
    expect(r).toBe('ok');
    expect(calls).toBe(2);
  });
});

describe('rateLimit', () => {
  it('在窗口内放行首次调用', async () => {
    let calls = 0;
    const eff = Effect.gen(function* () {
      calls++;
      return calls;
    });
    const r = await Effect.runPromise(rateLimit(eff, { count: 5, periodMs: 1000 }));
    expect(r).toBe(1);
  });
});

describe('makeCircuitBreaker', () => {
  it('初始状态 CLOSED，allowCall=true', async () => {
    const breaker = await Effect.runPromise(makeCircuitBreaker({ failMax: 3, resetTimeoutMs: 50 }));
    expect(await Effect.runPromise(breaker.allowCall)).toBe(true);
    const state = await Effect.runPromise(breaker.getState);
    expect(state.state).toBe('CLOSED');
  });

  it('连续失败达 failMax 后进入 OPEN 并拒绝调用', async () => {
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 2, resetTimeoutMs: 1000 }),
    );
    await Effect.runPromise(breaker.recordFailure);
    await Effect.runPromise(breaker.recordFailure);
    const state = await Effect.runPromise(breaker.getState);
    expect(state.state).toBe('OPEN');
    expect(await Effect.runPromise(breaker.allowCall)).toBe(false);
  });

  it('resetTimeout 后转为 HALF_OPEN 允许探测', async () => {
    const breaker = await Effect.runPromise(makeCircuitBreaker({ failMax: 1, resetTimeoutMs: 30 }));
    await Effect.runPromise(breaker.recordFailure);
    expect(await Effect.runPromise(breaker.getState)).toMatchObject({ state: 'OPEN' });
    await new Promise((r) => setTimeout(r, 40));
    expect(await Effect.runPromise(breaker.allowCall)).toBe(true);
    const state = await Effect.runPromise(breaker.getState);
    expect(state.state).toBe('HALF_OPEN');
  });

  it('HALF_OPEN 成功后回到 CLOSED', async () => {
    const breaker = await Effect.runPromise(makeCircuitBreaker({ failMax: 1, resetTimeoutMs: 30 }));
    await Effect.runPromise(breaker.recordFailure);
    await new Promise((r) => setTimeout(r, 40));
    await Effect.runPromise(breaker.allowCall);
    await Effect.runPromise(breaker.recordSuccess);
    const state = await Effect.runPromise(breaker.getState);
    expect(state.state).toBe('CLOSED');
    expect(state.failureCount).toBe(0);
  });

  it('HALF_OPEN 失败重回 OPEN', async () => {
    const breaker = await Effect.runPromise(makeCircuitBreaker({ failMax: 1, resetTimeoutMs: 30 }));
    await Effect.runPromise(breaker.recordFailure);
    await new Promise((r) => setTimeout(r, 40));
    await Effect.runPromise(breaker.allowCall);
    await Effect.runPromise(breaker.recordFailure);
    const state = await Effect.runPromise(breaker.getState);
    expect(state.state).toBe('OPEN');
  });
});

describe('withCircuitBreaker', () => {
  it('熔断开启时抛 CircuitBreakerOpenError', async () => {
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 1, resetTimeoutMs: 10000 }),
    );
    await Effect.runPromise(breaker.recordFailure);
    const eff = withCircuitBreaker(Effect.succeed('ok'), breaker);
    await expect(Effect.runPromise(eff)).rejects.toThrow(/熔断器开启/);
  });

  it('正常调用成功时记录 success', async () => {
    const breaker = await Effect.runPromise(
      makeCircuitBreaker({ failMax: 2, resetTimeoutMs: 10000 }),
    );
    const r = await Effect.runPromise(withCircuitBreaker(Effect.succeed(42), breaker));
    expect(r).toBe(42);
    const state = await Effect.runPromise(breaker.getState);
    expect(state.failureCount).toBe(0);
  });
});

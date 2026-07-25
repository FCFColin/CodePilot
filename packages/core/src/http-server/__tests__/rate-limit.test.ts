/**
 * P2-A-4: HTTP Server 速率限制测试
 *
 * 覆盖:
 * - RateLimiter 单元测试: 计数 / 窗口过期 / per-IP 隔离 / reset
 * - createServer 集成测试: 超限返回 429 + Retry-After 头 / 恢复 / 不影响未配置场景 / CORS 头
 */
import { describe, it, expect } from 'bun:test';
import { Layer } from 'effect';
import { createServer, RateLimiter } from '../server';

// ---------------------------------------------------------------------------
// RateLimiter 单元测试
// ---------------------------------------------------------------------------

describe('RateLimiter (unit)', () => {
  it('限额内放行，超限拒绝', () => {
    const rl = new RateLimiter(3, 60_000);
    expect(rl.check('1.1.1.1').allowed).toBe(true);
    expect(rl.check('1.1.1.1').allowed).toBe(true);
    expect(rl.check('1.1.1.1').allowed).toBe(true);
    const r = rl.check('1.1.1.1');
    expect(r.allowed).toBe(false);
    expect(r.remaining).toBe(0);
    expect(r.retryAfterMs).toBeGreaterThan(0);
  });

  it('remaining 递减', () => {
    const rl = new RateLimiter(2, 60_000);
    expect(rl.check('a').remaining).toBe(1);
    expect(rl.check('a').remaining).toBe(0);
  });

  it('不同 IP 独立计数', () => {
    const rl = new RateLimiter(1, 60_000);
    expect(rl.check('1.1.1.1').allowed).toBe(true);
    expect(rl.check('2.2.2.2').allowed).toBe(true);
    expect(rl.check('1.1.1.1').allowed).toBe(false);
    expect(rl.size()).toBe(2);
  });

  it('窗口过期后重置 (短窗口)', async () => {
    const rl = new RateLimiter(1, 80);
    expect(rl.check('x').allowed).toBe(true);
    expect(rl.check('x').allowed).toBe(false);
    await new Promise((r) => setTimeout(r, 100));
    expect(rl.check('x').allowed).toBe(true);
  });

  it('reset(ip) 清除指定 IP，reset() 清除全部', () => {
    const rl = new RateLimiter(1, 60_000);
    rl.check('a');
    rl.check('b');
    expect(rl.size()).toBe(2);
    rl.reset('a');
    expect(rl.size()).toBe(1);
    rl.reset();
    expect(rl.size()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// createServer 集成测试
// ---------------------------------------------------------------------------

describe('createServer rate limiting (integration)', () => {
  it('超限请求返回 429 + Retry-After 头', async () => {
    const server = createServer(Layer.empty as never, {
      hostname: '127.0.0.1',
      port: 0,
      rateLimit: { maxRpm: 3, windowMs: 60_000 },
    });
    await server.start();
    try {
      const url = `${server.url()}/api/health`;
      const r1 = await fetch(url);
      const r2 = await fetch(url);
      const r3 = await fetch(url);
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect(r3.status).toBe(200);
      const r4 = await fetch(url);
      expect(r4.status).toBe(429);
      expect(r4.headers.get('retry-after')).toBeTruthy();
      const body = (await r4.json()) as { error: string; retryAfter: number };
      expect(body.error).toBe('Too Many Requests');
      expect(body.retryAfter).toBeGreaterThanOrEqual(1);
    } finally {
      await server.stop();
    }
  });

  it('未配置 rateLimit 时不限流 (向后兼容)', async () => {
    const server = createServer(Layer.empty as never, { hostname: '127.0.0.1', port: 0 });
    await server.start();
    try {
      const url = `${server.url()}/api/health`;
      for (let i = 0; i < 10; i++) {
        const r = await fetch(url);
        expect(r.status).toBe(200);
      }
    } finally {
      await server.stop();
    }
  });

  it('窗口过期后恢复 (短窗口)', async () => {
    const server = createServer(Layer.empty as never, {
      hostname: '127.0.0.1',
      port: 0,
      rateLimit: { maxRpm: 2, windowMs: 150 },
    });
    await server.start();
    try {
      const url = `${server.url()}/api/health`;
      expect((await fetch(url)).status).toBe(200);
      expect((await fetch(url)).status).toBe(200);
      expect((await fetch(url)).status).toBe(429);
      await new Promise((r) => setTimeout(r, 200));
      expect((await fetch(url)).status).toBe(200);
    } finally {
      await server.stop();
    }
  });

  it('429 响应包含 CORS 头', async () => {
    const server = createServer(Layer.empty as never, {
      hostname: '127.0.0.1',
      port: 0,
      corsOrigin: 'https://example.com',
      rateLimit: { maxRpm: 1, windowMs: 60_000 },
    });
    await server.start();
    try {
      const url = `${server.url()}/api/health`;
      await fetch(url);
      const r = await fetch(url);
      expect(r.status).toBe(429);
      expect(r.headers.get('access-control-allow-origin')).toBe('https://example.com');
    } finally {
      await server.stop();
    }
  });
});

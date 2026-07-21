// Task 3.1.5 (S7 安全防护消费) — WebContextProvider SSRF 防护验证测试
// Task 2.5: 降级为工厂函数模式（makeWebProvider 替代 WebProviderLive Layer）
// 断言:
//  1. 装配 PinnedDnsService 时，SSRF URL（私有 IP/localhost）被拦截（输出 [SSRF blocked: ...]）
//  2. 装配 PinnedDnsService 时，公网 URL 仍可抓取（fetch 进行，输出含内容）
//  3. 未装配 PinnedDnsService 时，降级为原生 fetch（SSRF URL 不被拦截，fetch 照常进行）
import { describe, it, expect, afterEach } from 'bun:test';
import { Effect, Layer } from 'effect';
import { makeWebProvider } from '../impl/web';
import type { SystemContextProvider } from '../../types';
import { PinnedDnsService } from '@codepilot/security';
import { SsrfError } from '@codepilot/security';

// ----------------------------------------------------------------------------
// mock PinnedDnsService: 拦截私有/保留/环回地址（与生产 PinnedDnsLive 语义一致，
// 但不执行真实 DNS 查询，保证测试确定性）
// ----------------------------------------------------------------------------

function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h === '127.0.0.1' || h === '0.0.0.0' || h === '::1' || h === '::') return true;
  if (/^10\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2[0-9]|3[01])\./.test(h)) return true;
  if (/^169\.254\./.test(h)) return true;
  return false;
}

const mockPinnedDnsLayer = Layer.succeed(PinnedDnsService, {
  validateUrlAgainstSsrf: (url: string) =>
    Effect.gen(function* () {
      let u: URL;
      try {
        u = new URL(url);
      } catch {
        return yield* Effect.fail(new SsrfError(`invalid url: ${url}`));
      }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        return yield* Effect.fail(new SsrfError(`scheme not allowed: ${u.protocol}`));
      }
      if (isPrivateHost(u.hostname)) {
        return yield* Effect.fail(new SsrfError(`private/internal host blocked: ${u.hostname}`));
      }
    }),
  resolveAndPin: (_hostname: string) => Effect.succeed(['203.0.113.1']),
  validateRedirectUrl: (url: string) =>
    Effect.gen(function* () {
      let u: URL;
      try {
        u = new URL(url);
      } catch {
        return yield* Effect.fail(new SsrfError(`invalid redirect url: ${url}`));
      }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        return yield* Effect.fail(new SsrfError(`scheme not allowed: ${u.protocol}`));
      }
      if (isPrivateHost(u.hostname)) {
        return yield* Effect.fail(new SsrfError(`private host blocked: ${u.hostname}`));
      }
      return true;
    }),
  validatePeerIp: (_peerIp: string) => Effect.succeed(true),
  isPrivateIp: (ip: string) => isPrivateHost(ip),
  clearCache: () => Effect.void,
});

// ----------------------------------------------------------------------------
// fetch stub: 避免真实网络调用（保证 "URL 仍可抓取" 断言确定性）
// ----------------------------------------------------------------------------

const originalFetch = globalThis.fetch;

function stubFetch(body: string, status = 200, contentType = 'text/plain'): void {
  globalThis.fetch = ((_input: string | URL | Request, _init?: RequestInit) =>
    Promise.resolve(
      new Response(body, {
        status,
        headers: { 'content-type': contentType },
      }),
    )) as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

// ----------------------------------------------------------------------------
// 运行辅助：调用 provider.getContent()，可选注入 PinnedDnsService Layer
// ----------------------------------------------------------------------------

const runGetContent = async (
  provider: SystemContextProvider,
  extraLayer?: Layer.Layer<PinnedDnsService>,
): Promise<string> => {
  const program = provider.getContent();
  // 无 PinnedDnsService 时 serviceOption 返回 None（runtime 不需要该依赖）
  if (extraLayer) {
    return Effect.runPromise(Effect.provide(program, extraLayer));
  }
  return Effect.runPromise(program as Effect.Effect<string, ContextError>) as Promise<string>;
};

describe('WebContextProvider SSRF protection (Task 3.1.2)', () => {
  describe('with PinnedDnsService assembled — SSRF URLs blocked', () => {
    it('blocks http://localhost/ (loopback hostname)', async () => {
      stubFetch('should-not-reach'); // fetch 不应被调用
      const result = await runGetContent(
        makeWebProvider({ urls: ['http://localhost/secret'], timeoutMs: 1000 }),
        mockPinnedDnsLayer,
      );
      expect(result).toContain('[SSRF blocked:');
      expect(result).not.toContain('should-not-reach');
    });

    it('blocks http://127.0.0.1/ (loopback IP)', async () => {
      stubFetch('should-not-reach');
      const result = await runGetContent(
        makeWebProvider({ urls: ['http://127.0.0.1/secret'], timeoutMs: 1000 }),
        mockPinnedDnsLayer,
      );
      expect(result).toContain('[SSRF blocked:');
      expect(result).not.toContain('should-not-reach');
    });

    it('blocks http://10.0.0.1/ (private RFC1918)', async () => {
      stubFetch('should-not-reach');
      const result = await runGetContent(
        makeWebProvider({ urls: ['http://10.0.0.1/'], timeoutMs: 1000 }),
        mockPinnedDnsLayer,
      );
      expect(result).toContain('[SSRF blocked:');
    });

    it('blocks http://192.168.1.1/ (private RFC1918)', async () => {
      stubFetch('should-not-reach');
      const result = await runGetContent(
        makeWebProvider({ urls: ['http://192.168.1.1/'], timeoutMs: 1000 }),
        mockPinnedDnsLayer,
      );
      expect(result).toContain('[SSRF blocked:');
    });
  });

  describe('with PinnedDnsService assembled — public URLs still fetched', () => {
    it('fetches https://example.com/ (public host)', async () => {
      stubFetch('public-content-marker');
      const result = await runGetContent(
        makeWebProvider({ urls: ['https://example.com/'], timeoutMs: 1000 }),
        mockPinnedDnsLayer,
      );
      expect(result).not.toContain('[SSRF blocked:');
      expect(result).toContain('public-content-marker');
    });
  });

  describe('without PinnedDnsService — graceful degradation (raw fetch)', () => {
    it('does NOT block localhost (degraded) and fetches via raw fetch', async () => {
      stubFetch('degraded-content-marker');
      const result = await runGetContent(
        makeWebProvider({ urls: ['http://localhost/secret'], timeoutMs: 1000 }),
      );
      // 降级：无 PinnedDnsService 时不拦截 SSRF，fetch 照常进行
      expect(result).not.toContain('[SSRF blocked:');
      expect(result).toContain('degraded-content-marker');
    });
  });
});

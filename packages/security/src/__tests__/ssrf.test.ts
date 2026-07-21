import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { PinnedDnsService, PinnedDnsLive, PinnedDnsNoResolveLive, isPrivateIp } from '../ssrf';
import { SsrfError } from '../types';

describe('isPrivateIp (纯函数)', () => {
  it('detects IPv4 private ranges', () => {
    expect(isPrivateIp('10.0.0.1')).toBe(true);
    expect(isPrivateIp('192.168.1.1')).toBe(true);
    expect(isPrivateIp('172.16.0.1')).toBe(true);
    expect(isPrivateIp('172.20.5.3')).toBe(true);
    expect(isPrivateIp('172.31.255.255')).toBe(true);
  });

  it('detects IPv4 loopback', () => {
    expect(isPrivateIp('127.0.0.1')).toBe(true);
  });

  it('detects IPv4 link-local', () => {
    expect(isPrivateIp('169.254.1.1')).toBe(true);
  });

  it('detects IPv4 multicast', () => {
    expect(isPrivateIp('224.0.0.1')).toBe(true);
  });

  it('detects IPv4 reserved', () => {
    expect(isPrivateIp('240.0.0.1')).toBe(true);
  });

  it('allows public IPv4', () => {
    expect(isPrivateIp('8.8.8.8')).toBe(false);
    expect(isPrivateIp('1.1.1.1')).toBe(false);
    expect(isPrivateIp('203.0.113.5')).toBe(false);
  });

  it('rejects invalid IP as private (conservative)', () => {
    expect(isPrivateIp('not-an-ip')).toBe(true);
  });

  it('detects IPv6 loopback', () => {
    expect(isPrivateIp('::1')).toBe(true);
  });

  it('detects IPv6 unspecified', () => {
    expect(isPrivateIp('::')).toBe(true);
  });

  it('detects IPv6 link-local', () => {
    expect(isPrivateIp('fe80::1')).toBe(true);
  });

  it('detects IPv6 unique local', () => {
    expect(isPrivateIp('fc00::1')).toBe(true);
    expect(isPrivateIp('fd12:3456::1')).toBe(true);
  });

  it('detects IPv6 multicast', () => {
    expect(isPrivateIp('ff00::1')).toBe(true);
  });

  it('detects IPv4-mapped IPv6', () => {
    expect(isPrivateIp('::ffff:10.0.0.1')).toBe(true);
    expect(isPrivateIp('::ffff:8.8.8.8')).toBe(false);
  });
});

const runPeerIp = (layer: typeof PinnedDnsNoResolveLive, ip: string) =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const s = yield* PinnedDnsService;
        return yield* s.validatePeerIp(ip);
      }),
      layer,
    ),
  );

describe('PinnedDnsService.validatePeerIp (NoResolve layer)', () => {
  it('rejects private peer IP', async () => {
    await expect(runPeerIp(PinnedDnsNoResolveLive, '10.0.0.1')).rejects.toThrow();
  });

  it('rejects loopback peer IP', async () => {
    await expect(runPeerIp(PinnedDnsNoResolveLive, '127.0.0.1')).rejects.toThrow();
  });

  it('allows public peer IP', async () => {
    const r = await runPeerIp(PinnedDnsNoResolveLive, '8.8.8.8');
    expect(r).toBe(true);
  });
});

const runUrlValidate = (
  layer: typeof PinnedDnsNoResolveLive,
  url: string,
  ports?: ReadonlySet<number>,
) =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const s = yield* PinnedDnsService;
        if (ports) {
          yield* s.validateUrlAgainstSsrf(url, ports);
        } else {
          yield* s.validateUrlAgainstSsrf(url);
        }
      }),
      layer,
    ),
  );

describe('PinnedDnsService.validateUrlAgainstSsrf (NoResolve layer)', () => {
  it('rejects non-http scheme', async () => {
    await expect(runUrlValidate(PinnedDnsNoResolveLive, 'ftp://example.com')).rejects.toThrow();
  });

  it('rejects file scheme', async () => {
    await expect(runUrlValidate(PinnedDnsNoResolveLive, 'file:///etc/passwd')).rejects.toThrow();
  });

  it('rejects invalid URL', async () => {
    await expect(runUrlValidate(PinnedDnsNoResolveLive, 'not-a-url')).rejects.toThrow();
  });

  it('allows http URL (NoResolve skips DNS)', async () => {
    await runUrlValidate(PinnedDnsNoResolveLive, 'http://example.com');
    // 不抛异常即通过
  });
});

const runRedirect = (layer: typeof PinnedDnsNoResolveLive, url: string) =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const s = yield* PinnedDnsService;
        return yield* s.validateRedirectUrl(url);
      }),
      layer,
    ),
  );

describe('PinnedDnsService.validateRedirectUrl (NoResolve layer)', () => {
  it('rejects non-http redirect', async () => {
    await expect(runRedirect(PinnedDnsNoResolveLive, 'javascript:alert(1)')).rejects.toThrow();
  });

  it('allows https redirect (NoResolve skips DNS)', async () => {
    const r = await runRedirect(PinnedDnsNoResolveLive, 'https://example.com');
    expect(r).toBe(true);
  });
});

describe('PinnedDnsService (Live) - isPrivateIp via service', () => {
  it('exposes isPrivateIp through service', async () => {
    const r = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const s = yield* PinnedDnsService;
          return s.isPrivateIp('10.0.0.1');
        }),
        PinnedDnsLive,
      ),
    );
    expect(r).toBe(true);
  });

  it('clearCache completes without error', async () => {
    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const s = yield* PinnedDnsService;
          yield* s.clearCache();
        }),
        PinnedDnsLive,
      ),
    );
  });
});

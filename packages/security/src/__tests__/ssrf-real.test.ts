// ssrf-real.test.ts — T4.4 + T2.1: PinnedDnsLive 真实 DNS 解析测试
// 对比 PinnedDnsNoResolveLive, 验证真实 DNS 钉扎行为
//
// 注意: 真实 DNS 测试需要网络访问, CI 无网络时自动 skip
// (通过 skipIfNoNetwork 检测 example.com 解析能力)
// P2-D7.6.x: skipIfNoNetwork 保护已就位，所有真实网络请求测试均经此守卫，避免 CI 离线环境 flaky 失败
//
// 测试策略:
// - T4.4.2: PinnedDnsLive 真实解析公网 hostname 返回 IP 列表
// - T4.4.2: 对比 PinnedDnsNoResolveLive (resolveAndPin 应失败)
// - T4.4.2: DNS 钉扎缓存 (重复解析返回缓存结果)
// - T2.1 子任务 2: 私有 IP 拦截 (http://10.0.0.1 / 127.0.0.1 等)
// - T2.1 子任务 3: DNS rebinding 防护 (spyOn mock dns.promises.lookup)
// - T2.1 子任务 4: TTL 缓存命中 + 过期重解析 (spyOn Date.now 模拟时间)

import { describe, it, expect, spyOn } from 'bun:test';
import { Effect } from 'effect';
import * as net from 'node:net';
import * as dns from 'node:dns';
import { PinnedDnsService, PinnedDnsLive, PinnedDnsNoResolveLive, resolveHost } from '../ssrf';
import { SsrfError } from '../types';

// ============================================================================
// 辅助: 判断是否有网络 (尝试解析一个公网域名)
// ============================================================================

let networkAvailable: boolean | null = null;

async function checkNetwork(): Promise<boolean> {
  if (networkAvailable !== null) return networkAvailable;
  try {
    const result = await Effect.runPromise(Effect.either(resolveHost('example.com')));
    networkAvailable = result._tag === 'Right';
  } catch {
    networkAvailable = false;
  }
  return networkAvailable;
}

const skipIfNoNetwork = async () => {
  if (!(await checkNetwork())) {
    console.log('[skip] 无网络环境, 跳过真实 DNS 测试');
    return true;
  }
  return false;
};

// ============================================================================
// PinnedDnsLive 真实 DNS 解析
// ============================================================================

describe('PinnedDnsLive 真实 DNS 解析', () => {
  it('resolveAndPin 解析公网 hostname 返回非空 IP 列表', async () => {
    if (await skipIfNoNetwork()) return;

    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const s = yield* PinnedDnsService;
          // 先清缓存确保真实解析
          yield* s.clearCache();
          return yield* s.resolveAndPin('example.com');
        }),
        PinnedDnsLive,
      ),
    );

    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBeGreaterThan(0);
    // 所有返回的 IP 应为有效公网 IP
    for (const ip of result) {
      expect(net.isIP(ip)).toBeGreaterThan(0);
    }
  });

  it('resolveAndPin 钉扎缓存: 重复解析返回相同结果', async () => {
    if (await skipIfNoNetwork()) return;

    const [r1, r2] = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const s = yield* PinnedDnsService;
          yield* s.clearCache();
          const first = yield* s.resolveAndPin('example.com');
          const second = yield* s.resolveAndPin('example.com');
          return [first, second] as const;
        }),
        PinnedDnsLive,
      ),
    );

    // 缓存应返回相同 IP 列表 (5 分钟 TTL 内)
    expect(r2).toEqual(r1);
  });

  it('validateUrlAgainstSsrf 公网 URL 通过校验', async () => {
    if (await skipIfNoNetwork()) return;

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const s = yield* PinnedDnsService;
          yield* s.clearCache();
          yield* s.validateUrlAgainstSsrf('https://example.com');
        }),
        PinnedDnsLive,
      ),
    );
    // 不抛异常即通过
  });
});

// ============================================================================
// 对比 PinnedDnsNoResolveLive (应始终拒绝 DNS 解析)
// ============================================================================

describe('PinnedDnsNoResolveLive 对比 (DNS 解析被禁用)', () => {
  it('resolveAndPin 始终失败 (不执行真实 DNS)', async () => {
    await expect(
      Effect.runPromise(
        Effect.provide(
          Effect.gen(function* () {
            const s = yield* PinnedDnsService;
            return yield* s.resolveAndPin('example.com');
          }),
          PinnedDnsNoResolveLive,
        ),
      ),
    ).rejects.toThrow(/DNS 解析被禁用/);
  });

  it('validateUrlAgainstSsrf 仅校验格式, 不执行 DNS (公网 URL 通过)', async () => {
    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const s = yield* PinnedDnsService;
          yield* s.validateUrlAgainstSsrf('https://example.com');
        }),
        PinnedDnsNoResolveLive,
      ),
    );
    // NoResolve 跳过 DNS, 仅校验 scheme/格式, 不抛异常
  });
});

// ============================================================================
// PinnedDnsLive 缓存行为
// ============================================================================

describe('PinnedDnsLive 缓存行为', () => {
  it('clearCache 清除缓存后重新解析', async () => {
    if (await skipIfNoNetwork()) return;

    const result = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const s = yield* PinnedDnsService;
          yield* s.clearCache();
          const before = yield* s.resolveAndPin('example.com');
          yield* s.clearCache();
          const after = yield* s.resolveAndPin('example.com');
          return { before, after };
        }),
        PinnedDnsLive,
      ),
    );

    // 清除缓存后重新解析, 结果可能相同 (DNS 返回相同记录)
    expect(result.after.length).toBeGreaterThan(0);
    expect(Array.isArray(result.before)).toBe(true);
  });

  it('isPrivateIp 公网 IP 返回 false', async () => {
    if (await skipIfNoNetwork()) return;

    const r = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const s = yield* PinnedDnsService;
          yield* s.clearCache();
          const ips = yield* s.resolveAndPin('example.com');
          // 取第一个解析到的 IP, 验证 isPrivateIp 返回 false
          return s.isPrivateIp(ips[0]);
        }),
        PinnedDnsLive,
      ),
    );

    expect(r).toBe(false);
  });
});

// ============================================================================
// T2.1 子任务 2: PinnedDnsLive 私有 IP 拦截
// 直接 IP hostname 不走 DNS 查询 (dns.lookup 直接返回字面量), 无需网络
// ============================================================================

describe('PinnedDnsLive 私有 IP 拦截 (直接 IP hostname)', () => {
  const privateIpCases = [
    '10.0.0.1', // 私有 10/8
    '127.0.0.1', // loopback
    '192.168.1.1', // 私有 192.168/16
    '172.16.0.1', // 私有 172.16/12
    '169.254.1.1', // link-local
    '0.0.0.0', // unspecified
  ];

  for (const ip of privateIpCases) {
    it(`validateUrlAgainstSsrf 拒绝私有/保留 IP ${ip}`, async () => {
      await expect(
        Effect.runPromise(
          Effect.provide(
            Effect.gen(function* () {
              const s = yield* PinnedDnsService;
              yield* s.clearCache();
              yield* s.validateUrlAgainstSsrf(`http://${ip}`);
            }),
            PinnedDnsLive,
          ),
        ),
      ).rejects.toThrow(/私有|保留|SSRF/);
    });
  }

  it('resolveAndPin 拒绝解析到私有 IP 的 hostname (localhost → 127.0.0.1)', async () => {
    if (await skipIfNoNetwork()) return;

    await expect(
      Effect.runPromise(
        Effect.provide(
          Effect.gen(function* () {
            const s = yield* PinnedDnsService;
            yield* s.clearCache();
            // localhost 通常解析到 127.0.0.1 或 ::1 (均为私有), 应被拦截
            yield* s.resolveAndPin('localhost');
          }),
          PinnedDnsLive,
        ),
      ),
    ).rejects.toThrow(/私有|保留|SSRF/);
  });

  it('validateUrlAgainstSsrf 拒绝 http://10.0.0.1 (SSRF 经典攻击)', async () => {
    await expect(
      Effect.runPromise(
        Effect.provide(
          Effect.gen(function* () {
            const s = yield* PinnedDnsService;
            yield* s.clearCache();
            yield* s.validateUrlAgainstSsrf('http://10.0.0.1');
          }),
          PinnedDnsLive,
        ),
      ),
    ).rejects.toThrow(/10\.0\.0\.1|私有|保留|SSRF/);
  });

  it('validateUrlAgainstSsrf 拒绝 http://127.0.0.1 (loopback SSRF)', async () => {
    await expect(
      Effect.runPromise(
        Effect.provide(
          Effect.gen(function* () {
            const s = yield* PinnedDnsService;
            yield* s.clearCache();
            yield* s.validateUrlAgainstSsrf('http://127.0.0.1');
          }),
          PinnedDnsLive,
        ),
      ),
    ).rejects.toThrow(/127\.0\.0\.1|私有|保留|SSRF|loopback/);
  });
});

// ============================================================================
// T2.1 子任务 3: PinnedDnsLive DNS rebinding 防护
// 使用 spyOn mock dns.promises.lookup, 模拟首次公网 IP + 第二次私有 IP
// 验证钉扎缓存确保第二次使用缓存 (不重新解析), 防止 rebinding 攻击
// ============================================================================

describe('PinnedDnsLive DNS rebinding 防护', () => {
  it('钉扎缓存防止 DNS rebinding: 首次公网 IP, 第二次使用缓存而非重解析', async () => {
    let callCount = 0;
    const lookupSpy = spyOn(dns.promises, 'lookup');
    lookupSpy.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        // 首次解析返回公网 IP
        return [{ address: '93.184.216.34', family: 4 }] as any;
      }
      // 模拟 DNS rebinding: 第二次返回私有 IP (攻击者已切换 DNS 记录)
      return [{ address: '127.0.0.1', family: 4 }] as any;
    });

    try {
      const result = await Effect.runPromise(
        Effect.provide(
          Effect.gen(function* () {
            const s = yield* PinnedDnsService;
            yield* s.clearCache();
            const first = yield* s.resolveAndPin('evil.example.com');
            const second = yield* s.resolveAndPin('evil.example.com');
            return { first, second, lookupCalls: lookupSpy.mock.calls.length };
          }),
          PinnedDnsLive,
        ),
      );

      // 首次解析返回公网 IP
      expect(result.first).toContain('93.184.216.34');
      // 第二次使用缓存, 返回相同的公网 IP (而非被污染的私有 IP 127.0.0.1)
      expect(result.second).toEqual(result.first);
      expect(result.second).not.toContain('127.0.0.1');
      // DNS lookup 只被调用 1 次 (第二次使用缓存, 不重新解析, 防止 rebinding)
      expect(result.lookupCalls).toBe(1);
    } finally {
      lookupSpy.mockRestore();
    }
  });

  it('clearCache 后重新解析, DNS rebinding 到私有 IP 被拦截', async () => {
    let callCount = 0;
    const lookupSpy = spyOn(dns.promises, 'lookup');
    lookupSpy.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        // 首次解析返回公网 IP (通过校验)
        return [{ address: '93.184.216.34', family: 4 }] as any;
      }
      // DNS rebinding: 第二次返回私有 IP (攻击者切换 DNS)
      return [{ address: '10.0.0.1', family: 4 }] as any;
    });

    try {
      await expect(
        Effect.runPromise(
          Effect.provide(
            Effect.gen(function* () {
              const s = yield* PinnedDnsService;
              yield* s.clearCache();
              // 首次解析 (公网 IP, 通过)
              yield* s.resolveAndPin('evil.example.com');
              // 清除缓存 (强制下次重新解析, 模拟 TTL 过期或主动清除)
              yield* s.clearCache();
              // 第二次解析 (DNS rebinding 到 10.0.0.1, 应被 SSRF 防护拦截)
              yield* s.resolveAndPin('evil.example.com');
            }),
            PinnedDnsLive,
          ),
        ),
      ).rejects.toThrow(/10\.0\.0\.1|私有|保留|SSRF/);
    } finally {
      lookupSpy.mockRestore();
    }
  });

  it('validateUrlAgainstSsrf 钉扎缓存: 二次校验使用缓存, 不触发 rebinding', async () => {
    let callCount = 0;
    const lookupSpy = spyOn(dns.promises, 'lookup');
    lookupSpy.mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return [{ address: '93.184.216.34', family: 4 }] as any;
      }
      // DNS rebinding: 第二次返回私有 IP
      return [{ address: '10.0.0.1', family: 4 }] as any;
    });

    try {
      const lookupCalls = await Effect.runPromise(
        Effect.provide(
          Effect.gen(function* () {
            const s = yield* PinnedDnsService;
            yield* s.clearCache();
            // 首次校验 (公网 IP, 通过)
            yield* s.validateUrlAgainstSsrf('http://evil.example.com');
            // 第二次校验 (DNS 已 rebinding, 但使用缓存公网 IP, 仍通过)
            yield* s.validateUrlAgainstSsrf('http://evil.example.com');
            return lookupSpy.mock.calls.length;
          }),
          PinnedDnsLive,
        ),
      );

      // 钉扎缓存: 2 次校验只调用 1 次 DNS lookup, 第二次使用缓存
      // 这正是 DNS 钉扎防 rebinding 的核心: 缓存期内不重新解析
      expect(lookupCalls).toBe(1);
    } finally {
      lookupSpy.mockRestore();
    }
  });
});

// ============================================================================
// T2.1 子任务 4: PinnedDnsLive TTL 缓存命中 + 过期重解析
// 使用 spyOn mock dns.promises.lookup + Date.now, 验证 TTL 行为
// PIN_TTL_MS = 5 * 60 * 1000 = 300000ms (5 分钟)
// ============================================================================

describe('PinnedDnsLive TTL 缓存命中与过期重解析', () => {
  it('缓存命中: 重复解析只调用 1 次 DNS lookup', async () => {
    const lookupSpy = spyOn(dns.promises, 'lookup');
    lookupSpy.mockImplementation(async () => {
      return [{ address: '93.184.216.34', family: 4 }] as any;
    });

    try {
      const lookupCalls = await Effect.runPromise(
        Effect.provide(
          Effect.gen(function* () {
            const s = yield* PinnedDnsService;
            yield* s.clearCache();
            yield* s.resolveAndPin('example.com');
            yield* s.resolveAndPin('example.com');
            yield* s.resolveAndPin('example.com');
            return lookupSpy.mock.calls.length;
          }),
          PinnedDnsLive,
        ),
      );

      // 3 次 resolveAndPin, 但只调用 1 次 DNS lookup (缓存命中)
      expect(lookupCalls).toBe(1);
    } finally {
      lookupSpy.mockRestore();
    }
  });

  it('TTL 过期后重新解析 DNS (spy Date.now 模拟时间流逝)', async () => {
    const lookupSpy = spyOn(dns.promises, 'lookup');
    lookupSpy.mockImplementation(async () => {
      return [{ address: '93.184.216.34', family: 4 }] as any;
    });

    // mock Date.now 模拟时间流逝 (PIN_TTL_MS = 5 * 60 * 1000 = 300000ms)
    const dateSpy = spyOn(Date, 'now');
    let currentTime = 1_000_000; // T0
    dateSpy.mockImplementation(() => currentTime);

    try {
      const lookupCalls = await Effect.runPromise(
        Effect.provide(
          Effect.gen(function* () {
            const s = yield* PinnedDnsService;
            yield* s.clearCache();
            // T0: 首次解析 (DNS lookup #1)
            yield* s.resolveAndPin('example.com');
            // T0 + 4 分钟: 缓存命中 (TTL = 5 分钟, 未过期, 不调用 DNS)
            currentTime += 4 * 60 * 1000;
            yield* s.resolveAndPin('example.com');
            // T0 + 6 分钟: TTL 已过期, 重新解析 (DNS lookup #2)
            currentTime += 2 * 60 * 1000;
            yield* s.resolveAndPin('example.com');
            return lookupSpy.mock.calls.length;
          }),
          PinnedDnsLive,
        ),
      );

      // 3 次 resolveAndPin: 首次解析 + 缓存命中 + TTL 过期重解析 = 2 次 DNS lookup
      expect(lookupCalls).toBe(2);
    } finally {
      lookupSpy.mockRestore();
      dateSpy.mockRestore();
    }
  });

  it('TTL 内多 hostname 独立缓存 (互不影响)', async () => {
    const lookupSpy = spyOn(dns.promises, 'lookup');
    lookupSpy.mockImplementation(async (hostname: string) => {
      // 不同 hostname 返回不同公网 IP
      if (hostname === 'a.example.com') {
        return [{ address: '1.1.1.1', family: 4 }] as any;
      }
      return [{ address: '2.2.2.2', family: 4 }] as any;
    });

    try {
      const result = await Effect.runPromise(
        Effect.provide(
          Effect.gen(function* () {
            const s = yield* PinnedDnsService;
            yield* s.clearCache();
            const a1 = yield* s.resolveAndPin('a.example.com');
            const b1 = yield* s.resolveAndPin('b.example.com');
            // 重复解析应使用缓存
            const a2 = yield* s.resolveAndPin('a.example.com');
            const b2 = yield* s.resolveAndPin('b.example.com');
            return {
              a1,
              a2,
              b1,
              b2,
              lookupCalls: lookupSpy.mock.calls.length,
            };
          }),
          PinnedDnsLive,
        ),
      );

      // 4 次 resolveAndPin, 2 个不同 hostname = 2 次 DNS lookup (各自缓存)
      expect(result.lookupCalls).toBe(2);
      // 缓存命中: 重复解析返回相同结果
      expect(result.a2).toEqual(result.a1);
      expect(result.b2).toEqual(result.b1);
      // 不同 hostname 返回不同 IP
      expect(result.a1).not.toEqual(result.b1);
    } finally {
      lookupSpy.mockRestore();
    }
  });
});

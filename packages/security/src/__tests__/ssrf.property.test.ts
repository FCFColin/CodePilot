// P2-A-2: SSRF 防护 property-based 测试
//
// 覆盖 (针对 isPrivateIp / isPrivateIpLiteral 纯函数 + PinnedDnsService.validatePeerIp):
// - IPv4 私有段: 10.x / 172.16-31.x / 192.168.x / 0.x / 127.x / 169.254.x / 100.64-127.x (CGNAT)
//   / 224-239.x (多播) / 240-255.x (保留)
// - IPv6: ::1 (loopback) / :: (unspecified) / fe80::/10 (link-local) / fc00::/7 (ULA) / ff00::/8 (多播)
// - IPv4-mapped IPv6 (::ffff:x.x.x.x) 沿用 IPv4 私有性
// - 公网 IPv4 不被误判
// - 非 IP 主机名: isPrivateIpLiteral 返回 false
//
// DNS rebinding 场景由 PinnedDnsService.resolveAndPin 的钉扎缓存防护，
// 需真实 DNS，不在本纯函数 property 测试范围内 (见 ssrf-real.test.ts)。
import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import fc from 'fast-check';
import { isPrivateIp, isPrivateIpLiteral, PinnedDnsService, PinnedDnsNoResolveLive } from '../ssrf';

// ---------------------------------------------------------------------------
// 辅助
// ---------------------------------------------------------------------------

function range(a: number, b: number): number[] {
  const out: number[] = [];
  for (let i = a; i <= b; i++) out.push(i);
  return out;
}

const octet = fc.integer({ min: 0, max: 255 });
const hexWord = fc.stringOf(
  fc.constantFrom('0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f'),
  { minLength: 1, maxLength: 4 },
);

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/** IPv4 私有/保留地址 (覆盖所有 isPrivateIpv4 分支) */
const privateIpv4Arb = fc
  .oneof(
    fc.tuple(fc.constant(10), octet, octet, octet),
    fc.tuple(fc.constant(172), fc.integer({ min: 16, max: 31 }), octet, octet),
    fc.tuple(fc.constant(192), fc.constant(168), octet, octet),
    fc.tuple(fc.constant(127), octet, octet, octet),
    fc.tuple(fc.constant(0), octet, octet, octet),
    fc.tuple(fc.constant(169), fc.constant(254), octet, octet),
    fc.tuple(fc.constant(100), fc.integer({ min: 64, max: 127 }), octet, octet),
    fc.tuple(fc.integer({ min: 224, max: 239 }), octet, octet, octet),
    fc.tuple(fc.integer({ min: 240, max: 255 }), octet, octet, octet),
  )
  .map((t) => t.join('.'));

/**
 * "总是公网" 的首字节: 排除 0,10,100,127,169,172,192,224-255
 * (这些首字节中至少存在一个第二字节使其私有，故不纳入"总是公网"集合)
 */
const PUBLIC_FIRST_OCTETS = [
  ...range(1, 9),
  ...range(11, 99),
  ...range(101, 126),
  ...range(128, 168),
  170, 171,
  ...range(173, 191),
  ...range(193, 223),
];

const publicIpv4Arb = fc
  .tuple(
    fc.integer({ min: 0, max: PUBLIC_FIRST_OCTETS.length - 1 }).map((i) => PUBLIC_FIRST_OCTETS[i]!),
    octet,
    octet,
    octet,
  )
  .map((t) => t.join('.'));

/** IPv6 link-local (fe80::/10) */
const ipv6LinkLocalArb = fc
  .tuple(fc.constantFrom('fe80', 'fe90', 'fea0', 'feb0'), hexWord)
  .map(([p, s]) => `${p}::${s}`);

/** IPv6 unique-local (fc00::/7) */
const ipv6UlaArb = fc
  .tuple(fc.constantFrom('fc00', 'fd00', 'fc01', 'fd12'), hexWord)
  .map(([p, s]) => `${p}::${s}`);

/** 含字母的主机名 (保证不是合法 IP 字面量) */
const hostnameArb = fc
  .tuple(
    fc.constantFrom('host', 'example', 'svc', 'api', 'db'),
    fc.stringOf(
      fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')),
      { maxLength: 10 },
    ),
  )
  .map(([p, s]) => `${p}${s}`);

// ---------------------------------------------------------------------------
// PinnedDnsService.validatePeerIp (NoResolve layer — 不做 DNS 查询)
// ---------------------------------------------------------------------------

const runPeerIp = (ip: string) =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const s = yield* PinnedDnsService;
        return yield* s.validatePeerIp(ip);
      }),
      PinnedDnsNoResolveLive,
    ),
  );
// ---------------------------------------------------------------------------
// 属性测试
// ---------------------------------------------------------------------------

describe('SSRF isPrivateIp / isPrivateIpLiteral (property-based)', () => {
  it('检测所有 IPv4 私有/保留段', () => {
    fc.assert(
      fc.property(privateIpv4Arb, (ip) => {
        expect(isPrivateIp(ip)).toBe(true);
        expect(isPrivateIpLiteral(ip)).toBe(true);
      }),
    );
  });

  it('公网 IPv4 不被误判为私有', () => {
    fc.assert(
      fc.property(publicIpv4Arb, (ip) => {
        expect(isPrivateIp(ip)).toBe(false);
        expect(isPrivateIpLiteral(ip)).toBe(false);
      }),
    );
  });

  it('检测 IPv6 link-local / ULA / loopback / unspecified', () => {
    fc.assert(
      fc.property(ipv6LinkLocalArb, (ip) => {
        expect(isPrivateIp(ip)).toBe(true);
      }),
    );
    fc.assert(
      fc.property(ipv6UlaArb, (ip) => {
        expect(isPrivateIp(ip)).toBe(true);
      }),
    );
    // 边界常量
    expect(isPrivateIp('::1')).toBe(true);
    expect(isPrivateIp('::')).toBe(true);
    expect(isPrivateIp('ff00::1')).toBe(true);
  });

  it('IPv4-mapped IPv6 (::ffff:x.x.x.x) 沿用 IPv4 私有性', () => {
    fc.assert(
      fc.property(privateIpv4Arb, (ip) => {
        expect(isPrivateIp(`::ffff:${ip}`)).toBe(true);
      }),
    );
    fc.assert(
      fc.property(publicIpv4Arb, (ip) => {
        expect(isPrivateIp(`::ffff:${ip}`)).toBe(false);
      }),
    );
  });

  it('isPrivateIpLiteral 对非 IP 主机名返回 false', () => {
    fc.assert(
      fc.property(hostnameArb, (h) => {
        expect(isPrivateIpLiteral(h)).toBe(false);
      }),
    );
  });

  it('显式边界: 0.0.0.0 / 127.* / 10.x / 192.168.x / 172.16-31.x', () => {
    expect(isPrivateIp('0.0.0.0')).toBe(true);
    expect(isPrivateIp('127.0.0.1')).toBe(true);
    expect(isPrivateIp('127.255.255.255')).toBe(true);
    expect(isPrivateIp('10.0.0.1')).toBe(true);
    expect(isPrivateIp('192.168.0.1')).toBe(true);
    expect(isPrivateIp('172.16.0.1')).toBe(true);
    expect(isPrivateIp('172.31.255.255')).toBe(true);
    expect(isPrivateIp('172.15.0.1')).toBe(false);
    expect(isPrivateIp('172.32.0.1')).toBe(false);
  });
});

describe('PinnedDnsService.validatePeerIp (property-based, NoResolve)', () => {
  it('拒绝所有私有 IPv4 对端', async () => {
    await fc.assert(
      fc.asyncProperty(privateIpv4Arb, async (ip) => {
        await expect(runPeerIp(ip)).rejects.toThrow();
      }),
    );
  });

  it('允许公网 IPv4 对端', async () => {
    await fc.assert(
      fc.asyncProperty(publicIpv4Arb, async (ip) => {
        const r = await runPeerIp(ip);
        expect(r).toBe(true);
      }),
    );
  });
});
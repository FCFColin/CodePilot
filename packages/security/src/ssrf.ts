// PinnedDnsService - SSRF 防护 + DNS 钉扎
// 迁移自 codepilot_security/ssrf.py
// DNS 钉扎: 解析一次后缓存 IP，防止 DNS rebinding 攻击
import { Context, Effect, Layer, Ref } from 'effect';
import * as dns from 'node:dns';
import * as net from 'node:net';
import { SsrfError } from './types';

// ---------------------------------------------------------------------------
// 私有 IP 检测 (迁移自 is_private_ip)
// ---------------------------------------------------------------------------

/**
 * isPrivateHost — 判断 hostname 是否解析到私有/保留地址（纯函数，不含缓存/钉扎）。
 * 与 PinnedDnsService.resolveAndPin 的区别：resolveAndPin 含 DNS 钉扎缓存（防 DNS rebinding），
 * isPrivateHost 每次调用都解析 DNS，适用于一次性的轻量校验场景。
 */
export function isPrivateHost(hostname: string): Promise<boolean> {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h === '0.0.0.0' ||
    h === '::' ||
    h === '::1'
  ) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    dns.lookup(h, { all: true }, (err, addresses) => {
      if (err) {
        resolve(true);
        return;
      }
      const ips = addresses.map((a: dns.LookupAddress) => a.address);
      resolve(ips.some((ip) => isPrivateIp(ip)));
    });
  });
}

/** 判断 IP 是否为私有/保留/环回/链路本地/多播地址 */
export function isPrivateIp(ipStr: string): boolean {
  // IPv4
  if (net.isIPv4(ipStr)) {
    return isPrivateIpv4(ipStr);
  }
  // IPv6
  if (net.isIPv6(ipStr)) {
    return isPrivateIpv6(ipStr);
  }
  // 无法解析视为私有 (保守)
  return true;
}

/**
 * isPrivateIpLiteral — 纯同步函数，判断 IP 字面量是否为私有/保留地址。
 *
 * 与 isPrivateIp 的区别：非 IP 字面量输入返回 false（而非保守的 true），
 * 适用于 hostname 可能是域名（非 IP）的场景（如重定向校验）。
 * 不做 DNS 解析。覆盖: IPv4 私有段 + CGNAT + loopback + link-local + IPv6 ULA/loopback/link-local。
 */
export function isPrivateIpLiteral(ip: string): boolean {
  if (net.isIPv4(ip)) return isPrivateIpv4(ip);
  if (net.isIPv6(ip)) return isPrivateIpv6(ip);
  return false;
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  // 10.0.0.0/8
  if (a === 10) return true;
  // 172.16.0.0/12
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.168.0.0/16
  if (a === 192 && b === 168) return true;
  // 100.64.0.0/10 (CGNAT)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (link-local)
  if (a === 169 && b === 254) return true;
  // 224.0.0.0/4 (multicast)
  if (a >= 224 && a <= 239) return true;
  // 240.0.0.0/4 (reserved)
  if (a >= 240) return true;
  // 0.0.0.0/8
  if (a === 0) return true;
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  // ::1 (loopback)
  if (lower === '::1') return true;
  // :: (unspecified)
  if (lower === '::') return true;
  // fe80::/10 (link-local)
  if (
    lower.startsWith('fe8') ||
    lower.startsWith('fe9') ||
    lower.startsWith('fea') ||
    lower.startsWith('feb')
  ) {
    return true;
  }
  // fc00::/7 (unique local)
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
  // ff00::/8 (multicast)
  if (lower.startsWith('ff')) return true;
  // IPv4-mapped IPv6 (::ffff:x.x.x.x)
  const v4Mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(lower);
  if (v4Mapped) {
    return isPrivateIpv4(v4Mapped[1]);
  }
  return false;
}

// ---------------------------------------------------------------------------
// DNS 解析
// ---------------------------------------------------------------------------

/** 解析 hostname 返回 IP 列表 */
export function resolveHost(hostname: string): Effect.Effect<string[], SsrfError> {
  const DNS_TIMEOUT_MS = 10_000;
  return Effect.tryPromise({
    try: async () => {
      const result = await Promise.race([
        dns.promises.lookup(hostname, { all: true }),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error(`DNS 解析超时 (${DNS_TIMEOUT_MS}ms): ${hostname}`)),
            DNS_TIMEOUT_MS,
          ),
        ),
      ]);
      const records = result as dns.LookupAddress[];
      const ips = records.map((r) => r.address).filter((addr) => net.isIP(addr) > 0);
      if (ips.length === 0) {
        throw new SsrfError(`DNS 解析无有效结果: ${hostname}`);
      }
      return ips;
    },
    catch: (e) => new SsrfError(`DNS 解析失败: ${hostname} (${String(e)})`),
  });
}

// ---------------------------------------------------------------------------
// PinnedDnsService Effect Service
// ---------------------------------------------------------------------------

interface PinnedEntry {
  readonly ips: ReadonlyArray<string>;
  readonly resolvedAt: number;
}

export class PinnedDnsService extends Context.Tag('PinnedDnsService')<
  PinnedDnsService,
  {
    /** 解析并钉扎 hostname (缓存 IP 防止 DNS rebinding) */
    readonly resolveAndPin: (hostname: string) => Effect.Effect<string[], SsrfError>;
    /** 校验 URL 是否安全 (scheme/port/私有 IP 检测) */
    readonly validateUrlAgainstSsrf: (
      url: string,
      allowedPorts?: ReadonlySet<number>,
    ) => Effect.Effect<void, SsrfError>;
    /** 校验重定向 URL */
    readonly validateRedirectUrl: (url: string) => Effect.Effect<boolean, SsrfError>;
    /** 校验对端 IP */
    readonly validatePeerIp: (peerIp: string) => Effect.Effect<boolean, SsrfError>;
    /** 判断 IP 是否私有 (纯函数, 不读缓存) */
    readonly isPrivateIp: (ip: string) => boolean;
    /** 清除 DNS 钉扎缓存 */
    readonly clearCache: () => Effect.Effect<void, never, never>;
  }
>() {}

export const PinnedDnsLive = Layer.effect(
  PinnedDnsService,
  Effect.gen(function* () {
    // DNS 钉扎缓存: hostname -> PinnedEntry
    const cache = yield* Ref.make<Map<string, PinnedEntry>>(new Map());
    // 钉扎 TTL (5 分钟)
    const PIN_TTL_MS = 5 * 60 * 1000;

    const parseUrl = (
      url: string,
    ): { scheme: string; hostname: string | null; port: number | null } => {
      try {
        const u = new URL(url);
        return {
          scheme: u.protocol.replace(':', ''),
          hostname: u.hostname || null,
          port: u.port ? parseInt(u.port, 10) : null,
        };
      } catch {
        return { scheme: '', hostname: null, port: null };
      }
    };

    // 提取 resolveAndPin 逻辑为可复用的内部函数
    const doResolveAndPin = (hostname: string) =>
      Effect.gen(function* () {
        const now = Date.now();
        const cached = yield* Ref.get(cache);
        const entry = cached.get(hostname);
        if (entry && now - entry.resolvedAt < PIN_TTL_MS) {
          return [...entry.ips];
        }
        const ips = yield* resolveHost(hostname);
        for (const ip of ips) {
          if (isPrivateIp(ip)) {
            return yield* Effect.fail(
              new SsrfError(`hostname ${hostname} 解析到私有/保留地址 ${ip}，已拦截（SSRF 防护）`),
            );
          }
        }
        yield* Ref.update(cache, (m) => {
          const nm = new Map(m);
          nm.set(hostname, { ips, resolvedAt: now });
          return nm;
        });
        return [...ips];
      });

    return {
      resolveAndPin: (hostname: string) => doResolveAndPin(hostname),

      validateUrlAgainstSsrf: (url: string, allowedPorts?: ReadonlySet<number>) =>
        Effect.gen(function* () {
          const ports = allowedPorts ?? new Set([80, 443]);
          const { scheme, hostname, port } = parseUrl(url);

          if (scheme !== 'http' && scheme !== 'https') {
            return yield* Effect.fail(
              new SsrfError(`不允许的 scheme: ${scheme}（仅允许 http/https）`),
            );
          }
          if (!hostname) {
            return yield* Effect.fail(new SsrfError('URL 缺少 hostname'));
          }
          const finalPort = port ?? (scheme === 'https' ? 443 : 80);
          if (!ports.has(finalPort)) {
            return yield* Effect.fail(
              new SsrfError(`端口 ${finalPort} 不在允许列表 ${JSON.stringify([...ports])}`),
            );
          }
          // 使用 doResolveAndPin 确保 DNS 钉扎（防止 DNS rebinding）
          yield* doResolveAndPin(hostname);
        }),

      validateRedirectUrl: (url: string) =>
        Effect.gen(function* () {
          const { scheme, hostname } = parseUrl(url);
          if (scheme !== 'http' && scheme !== 'https') {
            return yield* Effect.fail(
              new SsrfError(`不允许的 scheme: ${scheme}（仅允许 http/https）`),
            );
          }
          if (!hostname) {
            return yield* Effect.fail(new SsrfError('重定向 URL 缺少 hostname'));
          }
          // 使用 doResolveAndPin 确保 DNS 钉扎
          yield* doResolveAndPin(hostname);
          return true;
        }),

      validatePeerIp: (peerIp: string) =>
        Effect.gen(function* () {
          if (isPrivateIp(peerIp)) {
            return yield* Effect.fail(
              new SsrfError(`对端 IP ${peerIp} 为私有/保留地址，已拦截（SSRF 防护）`),
            );
          }
          return true;
        }),

      isPrivateIp: (ip: string) => isPrivateIp(ip),

      clearCache: () => Ref.set(cache, new Map()),
    };
  }),
);

// ---------------------------------------------------------------------------
// 测试用: 不解析 DNS 的纯校验 Live (只校验 IP/URL 格式，不实际 DNS 查询)
// ---------------------------------------------------------------------------

export const PinnedDnsNoResolveLive = Layer.succeed(PinnedDnsService, {
  resolveAndPin: (_hostname: string) =>
    Effect.fail(new SsrfError('PinnedDnsNoResolveLive: DNS 解析被禁用')),
  validateUrlAgainstSsrf: (url: string) =>
    Effect.gen(function* () {
      try {
        const u = new URL(url);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          return yield* Effect.fail(new SsrfError(`不允许的 scheme: ${u.protocol}`));
        }
      } catch {
        return yield* Effect.fail(new SsrfError(`无效 URL: ${url}`));
      }
    }),
  validateRedirectUrl: (url: string) =>
    Effect.gen(function* () {
      try {
        const u = new URL(url);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          return yield* Effect.fail(new SsrfError(`不允许的 scheme: ${u.protocol}`));
        }
      } catch {
        return yield* Effect.fail(new SsrfError(`无效 URL: ${url}`));
      }
      return true;
    }),
  validatePeerIp: (peerIp: string) =>
    Effect.gen(function* () {
      if (isPrivateIp(peerIp)) {
        return yield* Effect.fail(new SsrfError(`对端 IP ${peerIp} 为私有/保留地址`));
      }
      return true;
    }),
  isPrivateIp: (ip: string) => isPrivateIp(ip),
  clearCache: () => Effect.void,
});

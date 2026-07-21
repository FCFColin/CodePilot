/**
 * SSRF / URL 校验共享 helpers（Task P2-7）。
 *
 * 从 fetch.ts（合并后含 fetch + web_fetch 两工具）提取的 URL 校验与私有 IP 检测样板。
 * 设计为可被任何需要 URL 抓取的工具复用（fetch / web_fetch / web_search / 未来工具）。
 *
 * 注：
 * - `assertHttpUrl` — 基础 URL 解析 + http/https 协议校验（fetch 工具用）
 * - `isPrivateHost` — 同步私有/保留 IP 检测（用于重定向校验等无法走异步 PinnedDnsService 的场景）
 * - 异步 SSRF 校验（DNS-pinning）仍由 `PinnedDnsService.validateUrlAgainstSsrf` 提供（@codepilot/security）
 * - 异步私有 IP 检测由 `isPrivateHost`（@codepilot/security）提供
 */

import { Effect } from 'effect';
import { ToolError } from '@codepilot/tool';

/**
 * 解析 URL 并校验协议为 http/https。失败返回 ToolError.validation。
 * @param url 原始 URL 字符串
 * @param toolName 调用方工具名（用于错误消息）
 */
export const assertHttpUrl = (url: string, toolName: string): Effect.Effect<URL, ToolError> =>
  Effect.gen(function* () {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch (err) {
      return yield* Effect.fail(ToolError.validation(toolName, `Invalid URL: ${String(err)}`));
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return yield* Effect.fail(
        ToolError.validation(toolName, `URL must use http:// or https:// (got ${parsed.protocol})`),
      );
    }
    return parsed;
  });

/**
 * 私有/保留 IP 同步检测（迁移自 Python codepilot_security.ssrf.is_private_ip）。
 * 覆盖: IPv4 私有段 + loopback + link-local + IPv6 loopback + 主机名形式。
 *
 * 用于重定向校验等无法走异步 PinnedDnsService 的场景（如 web_fetch 重定向 Location 头解析）。
 * 异步场景应优先使用 `@codepilot/security` 的 `isPrivateHost`（异步版本）。
 */
export function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  // 主机名形式
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h === '0.0.0.0' || h === '::' || h === '::1') return true;
  // IPv4
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [parseInt(v4[1], 10), parseInt(v4[2], 10)];
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast/reserved
  }
  // IPv6 ULA
  if (h.startsWith('fc') || h.startsWith('fd')) return true;
  if (h.startsWith('fe80')) return true;
  return false;
}

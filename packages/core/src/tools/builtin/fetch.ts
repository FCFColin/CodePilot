import { Effect, Schema } from 'effect';
import { FetchInput } from '../../tool-framework';
import { WebFetchInput } from '../../schema';
import { Tool, ToolContext, ToolError, ToolResult, textResult } from '../../tool-framework';
import { decodeInput as makeDecoder } from '../../tool-framework';
import { decodeInput as makeDecoderWf } from '../../utils';
import type { ToolV2 } from '../../tool-framework';
import { PinnedDnsService, isPrivateHost as isPrivateHostAsync } from '@codepilot/security';
import { htmlToMarkdown } from './html-to-markdown';
import { assertHttpUrl, isPrivateHost } from '../_ssrf';

export { htmlToMarkdown } from './html-to-markdown';

/**
 * Fetch tools — fetch + web_fetch 合并实现（Task P2-5）。
 *
 * 设计原则：
 * - 单文件包含两个工具定义（FetchTool + WebFetchTool），保持对外 API 不变
 *   （工具名 `fetch` / `web_fetch`、参数 schema FetchInput / WebFetchInput、
 *   返回格式均不变）
 * - fetch: 通用 HTTP/HTTPS 抓取，返回 text/markdown/html，5MB 上限，30s 超时
 * - web_fetch: 安全网页抓取，返回 text，端口限制 80/443，50KB 默认上限，15s 超时，
 *   含重定向 SSRF 校验 + 元数据头
 * - 共享 htmlToMarkdown（fetch markdown 格式）+ htmlToText（web_fetch 内联）
 *
 * 历史背景：原 `builtin/fetch.ts`（170 行）+ `tools/web_fetch.ts`（275 行）
 * 含 ~100 行 URL/SSRF/fetch 样板重复，合并后 ~340 行（净减 ~105 行）。
 */

// ============================================================================
// fetch 工具 — HTTP/HTTPS fetch，返回 text/markdown/html
// ============================================================================

export const fetchName = 'fetch';
const FETCH_DEFAULT_TIMEOUT_SECONDS = 30;
const FETCH_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

export const fetchDescription = `Fetch content from an HTTP or HTTPS URL and return it as text, markdown, or HTML. Read-only. Large responses may be truncated at the ${FETCH_MAX_RESPONSE_BYTES} byte safety limit.`;

const decodeFetchInput = makeDecoder(fetchName, FetchInput);

const convertFetch = (
  content: string,
  contentType: string,
  format: 'text' | 'markdown' | 'html',
): string => {
  // Strip HTML tags for plain text / markdown formats (very minimal).
  const isHtml = contentType.includes('text/html');
  if (!isHtml) return content;
  if (format === 'html') return content;
  if (format === 'markdown') return htmlToMarkdown(content);
  // text format: naive tag stripping (no markdown syntax)
  return content
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s{2,}/g, '\n')
    .trim();
};

function executeFetch(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, PinnedDnsService> {
  return Effect.gen(function* () {
    const input = yield* decodeFetchInput(rawInput);
    const url = yield* assertHttpUrl(input.url, fetchName);
    const format = input.format ?? 'markdown';
    const timeoutSeconds = input.timeout ?? FETCH_DEFAULT_TIMEOUT_SECONDS;

    const isPrivate = yield* Effect.tryPromise({
      try: () => isPrivateHostAsync(url.hostname),
      catch: () => true as unknown as never,
    });
    if (isPrivate) {
      return yield* Effect.fail(
        ToolError.permission(fetchName, `Access to private/internal host blocked: ${url.hostname}`),
      );
    }

    // Task 1.4 (S7): DNS-pinning SSRF 防护。PinnedDnsService 为强依赖（不再 serviceOption 降级）。
    const dns = yield* PinnedDnsService;
    yield* dns
      .validateUrlAgainstSsrf(url.toString())
      .pipe(Effect.mapError((e) => ToolError.permission(fetchName, e.message)));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutSeconds * 1000);

    const response = yield* Effect.tryPromise({
      try: () =>
        fetch(url.toString(), {
          signal: controller.signal,
          headers: {
            'User-Agent': 'codepilot/0.1',
            Accept: format === 'html' ? 'text/html,*/*;q=0.1' : 'text/plain,text/html,*/*;q=0.1',
          },
        }),
      catch: (err) => {
        if (err instanceof Error && err.name === 'AbortError') {
          return ToolError.execution(fetchName, `Request timed out after ${timeoutSeconds}s`, err);
        }
        return ToolError.execution(fetchName, `Unable to fetch ${input.url}: ${String(err)}`, err);
      },
    });

    clearTimeout(timer);

    if (!response.ok) {
      return textResult(`HTTP ${response.status} ${response.statusText} for ${input.url}`, {
        isError: true,
        metadata: { status: response.status, url: input.url },
      });
    }

    const contentType = response.headers.get('content-type') ?? 'application/octet-stream';
    const buf = yield* Effect.tryPromise({
      try: () => response.arrayBuffer(),
      catch: (err) =>
        ToolError.execution(fetchName, `Unable to read response body: ${String(err)}`, err),
    });

    const bytes = new Uint8Array(buf);
    const truncated = bytes.length > FETCH_MAX_RESPONSE_BYTES;
    const slice = truncated ? bytes.slice(0, FETCH_MAX_RESPONSE_BYTES) : bytes;
    const content = new TextDecoder('utf-8').decode(slice);
    const output = convertFetch(content, contentType, format);

    const notice = truncated ? '\n\n[response truncated at the in-memory safety limit]' : '';
    return textResult(output + notice, {
      metadata: {
        url: input.url,
        status: response.status,
        contentType,
        format,
        bytes: bytes.length,
        truncated,
      },
    });
  });
}

// ============================================================================
// web_fetch 工具 — HTTP/HTTPS fetch，返回 text，含端口限制 + 重定向处理
// ============================================================================

/**
 * web_fetch tool — 抓取网页内容（迁移自 Python codepilot_tools/_impl/web_fetch.py）。
 *
 * 设计要点（与 Python 版对齐）:
 * - URL 校验: 必须以 http:// 或 https:// 开头
 * - 端口限制: 仅允许 80/443（Python: _ssrf_resolve 中检查）
 * - SSRF 防护: 拒绝私有 IP 地址（127.x/10.x/172.16-31.x/192.168.x/169.254.x/::1 等）
 * - 内容大小限制: 默认 50KB（Python: _MAX_CONTENT_SIZE = 50 * 1024）
 * - 请求超时: 默认 15s（Python: _REQUEST_TIMEOUT = 15）
 * - HTML 转 text: 简单标签剥离（Python 用 markdownify，TS 用正则剥离）
 * - 元数据头: URL/Status/Content-Type/Size（Python: meta 变量）
 *
 * 与 Python 版差异:
 * - Python 使用 httpx + 自定义 _PinnedDNSResolver（pin 到预解析 IP）；TS 使用 fetch API
 * - Python 使用 markdownify 库；TS 使用简化标签剥离（与 builtin/fetch.ts 一致）
 * - Python 集成 codepilot_security.ssrf 的 is_private_ip；TS 内联私有 IP 检测
 * - Python 集成 circuit breaker；TS 暂不实现熔断（可后续添加）
 */

export const name = 'web_fetch';
const WEB_FETCH_DEFAULT_MAX_BYTES = 50 * 1024;
const WEB_FETCH_DEFAULT_TIMEOUT_SECONDS = 15;
const WEB_FETCH_MAX_URL_LENGTH = 2048;

type WebFetchInputType = typeof WebFetchInput.Type;

export const webFetchDescription = `Fetch content from a URL and return as text. HTTP/HTTPS only, ports 80/443 only. Private/internal IPs are blocked (SSRF protection). HTML is stripped to plain text. Response capped at ${WEB_FETCH_DEFAULT_MAX_BYTES} bytes by default (max 1MB).`;

const decodeInput = makeDecoderWf(name, WebFetchInput);

function validateUrl(url: string): Effect.Effect<URL, ToolError, PinnedDnsService> {
  return Effect.gen(function* () {
    if (url.length > WEB_FETCH_MAX_URL_LENGTH) {
      return yield* Effect.fail(
        ToolError.validation(name, `URL too long (max ${WEB_FETCH_MAX_URL_LENGTH} chars)`),
      );
    }
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      return yield* Effect.fail(
        ToolError.validation(name, `URL must start with http:// or https:// (got: ${url})`),
      );
    }
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch (err) {
      return yield* Effect.fail(ToolError.validation(name, `Invalid URL: ${String(err)}`));
    }
    const port = parsed.port ? parseInt(parsed.port, 10) : parsed.protocol === 'https:' ? 443 : 80;
    if (port !== 80 && port !== 443) {
      return yield* Effect.fail(
        ToolError.validation(name, `Disallowed port: ${port} (only 80/443 allowed)`),
      );
    }
    const hostname = parsed.hostname;
    if (isPrivateHost(hostname)) {
      return yield* Effect.fail(
        ToolError.permission(name, `Access to private/internal host blocked: ${hostname}`),
      );
    }
    // Task 1.4 (S7): DNS-resolve SSRF check. PinnedDnsService 为强依赖（不再 serviceOption 降级）。
    const dns = yield* PinnedDnsService;
    yield* dns
      .validateUrlAgainstSsrf(url)
      .pipe(Effect.mapError((e) => ToolError.permission(name, e.message)));
    return parsed;
  });
}

function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function processResponse(
  response: Response,
  sourceUrl: string,
  maxBytes: number,
  redirectUrl?: URL,
): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    if (!response.ok) {
      const suffix = redirectUrl ? ` (redirected to ${redirectUrl})` : '';
      return textResult(
        `HTTP ${response.status} ${response.statusText} for ${sourceUrl}${suffix}`,
        { isError: true, metadata: { status: response.status, url: sourceUrl } },
      );
    }
    const contentType = response.headers.get('content-type') ?? 'application/octet-stream';
    const buf = yield* Effect.tryPromise({
      try: () => response.arrayBuffer(),
      catch: (err) =>
        ToolError.execution(name, `Unable to read response body: ${String(err)}`, err),
    });
    const bytes = new Uint8Array(buf);
    const slice = bytes.length > maxBytes ? bytes.slice(0, maxBytes) : bytes;
    const raw = new TextDecoder('utf-8').decode(slice);
    const isHtml = contentType.includes('text/html') || /<html|<!doctype/i.test(raw);
    const output = isHtml ? htmlToText(raw) : raw;
    const truncated = bytes.length > maxBytes;
    const urlDisplay = redirectUrl ? `${sourceUrl} (redirected to ${redirectUrl})` : sourceUrl;
    const meta =
      `URL: ${urlDisplay}\n` +
      `Status: ${response.status}\n` +
      `Content-Type: ${contentType}\n` +
      `Size: ${output.length} chars\n\n---\n\n`;
    return textResult(meta + output + (truncated ? '\n\n[content truncated]' : ''), {
      metadata: {
        url: sourceUrl,
        status: response.status,
        contentType,
        bytes: bytes.length,
        truncated,
      },
    });
  });
}

const FETCH_OPTIONS = {
  headers: {
    'User-Agent': 'CodePilot/0.2.0 (AI Coding Agent)',
    Accept: 'text/html,text/plain,application/json,*/*;q=0.1',
  },
} as const;

function makeFetch(url: string, signal: AbortSignal): Promise<Response> {
  return fetch(url, { method: 'GET', signal, redirect: 'manual', ...FETCH_OPTIONS });
}

export function execute(
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, PinnedDnsService> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput);
    const url = yield* validateUrl(input.url);
    const maxBytes = input.maxLength ?? WEB_FETCH_DEFAULT_MAX_BYTES;
    const timeoutSeconds = input.timeoutSeconds ?? WEB_FETCH_DEFAULT_TIMEOUT_SECONDS;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutSeconds * 1000);

    const response = yield* Effect.tryPromise({
      try: () => makeFetch(url.toString(), controller.signal),
      catch: (err) => {
        clearTimeout(timer);
        if (err instanceof Error && err.name === 'AbortError') {
          return ToolError.execution(name, `Request timed out after ${timeoutSeconds}s`, err);
        }
        return ToolError.execution(name, `Fetch failed: ${String(err)}`, err);
      },
    });

    clearTimeout(timer);

    // Handle redirects with SSRF validation
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (location) {
        let redirectUrl: URL;
        try {
          redirectUrl = new URL(location, url);
        } catch {
          return textResult(`Invalid redirect Location header: ${location}`, {
            isError: true,
            metadata: { status: response.status, url: input.url },
          });
        }
        if (isPrivateHost(redirectUrl.hostname)) {
          return textResult(`Redirect to private/internal host blocked: ${redirectUrl.hostname}`, {
            isError: true,
            metadata: { status: response.status, url: input.url },
          });
        }
        // Task 1.4 (S7): PinnedDnsService 为强依赖（不再 serviceOption 降级）
        const dnsRedirect = yield* PinnedDnsService;
        const validated = yield* dnsRedirect.validateRedirectUrl(redirectUrl.toString()).pipe(
          Effect.mapError((e) => ToolError.permission(name, e.message)),
          Effect.catchAll(() => Effect.succeed(false)),
        );
        if (!validated) {
          return textResult(`Redirect SSRF validation failed: ${redirectUrl.hostname}`, {
            isError: true,
            metadata: { status: response.status, url: input.url },
          });
        }
        const redirectResponse = yield* Effect.tryPromise({
          try: () => makeFetch(redirectUrl.toString(), controller.signal),
          catch: (err) => {
            if (err instanceof Error && err.name === 'AbortError') {
              return ToolError.execution(
                name,
                `Redirect request timed out after ${timeoutSeconds}s`,
                err,
              );
            }
            return ToolError.execution(name, `Redirect fetch failed: ${String(err)}`, err);
          },
        });
        return yield* processResponse(redirectResponse, input.url, maxBytes, redirectUrl);
      }
    }

    return yield* processResponse(response, input.url, maxBytes);
  });
}

// ============================================================================
// V2 Tool Definitions（P2-C-1: 原生 Tool.make 构造，不再经 makeV2FromLegacy）
// ============================================================================

/**
 * Fetch tool V2 — 原生 Tool.make 构造的 opaque ToolV2。
 *
 * 原生 V2 实现：execute 接收已解码输入（FetchInput.Type）+ V2 ToolCallContext。
 * - 暂不集成 ManagedFiles（V2 原生 ManagedFiles API 待落地，参考 glob pilot 决策）；
 *   fetch 输出受 FETCH_MAX_RESPONSE_BYTES (5MB) 截断约束。
 *
 * legacy V1 `executeFetch` 仍保留（内部函数），向后兼容。
 */
export const FetchToolV2: ToolV2<typeof FetchInput.Type, unknown> = Tool.make({
  name: fetchName,
  description: fetchDescription,
  input: FetchInput,
  output: Schema.Unknown,
  execute: (input, _ctx) =>
    Effect.gen(function* () {
      const url = yield* assertHttpUrl(input.url, fetchName);
      const format = input.format ?? 'markdown';
      const timeoutSeconds = input.timeout ?? FETCH_DEFAULT_TIMEOUT_SECONDS;

      const isPrivate = yield* Effect.tryPromise({
        try: () => isPrivateHostAsync(url.hostname),
        catch: () => true as unknown as never,
      });
      if (isPrivate) {
        return yield* Effect.fail(
          ToolError.permission(fetchName, `Access to private/internal host blocked: ${url.hostname}`),
        );
      }

      const dns = yield* PinnedDnsService;
      yield* dns
        .validateUrlAgainstSsrf(url.toString())
        .pipe(Effect.mapError((e) => ToolError.permission(fetchName, e.message)));

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutSeconds * 1000);

      const response = yield* Effect.tryPromise({
        try: () =>
          fetch(url.toString(), {
            signal: controller.signal,
            headers: {
              'User-Agent': 'codepilot/0.1',
              Accept: format === 'html' ? 'text/html,*/*;q=0.1' : 'text/plain,text/html,*/*;q=0.1',
            },
          }),
        catch: (err) => {
          if (err instanceof Error && err.name === 'AbortError') {
            return ToolError.execution(fetchName, `Request timed out after ${timeoutSeconds}s`, err);
          }
          return ToolError.execution(fetchName, `Unable to fetch ${input.url}: ${String(err)}`, err);
        },
      });

      clearTimeout(timer);

      if (!response.ok) {
        return textResult(`HTTP ${response.status} ${response.statusText} for ${input.url}`, {
          isError: true,
          metadata: { status: response.status, url: input.url },
        });
      }

      const contentType = response.headers.get('content-type') ?? 'application/octet-stream';
      const buf = yield* Effect.tryPromise({
        try: () => response.arrayBuffer(),
        catch: (err) =>
          ToolError.execution(fetchName, `Unable to read response body: ${String(err)}`, err),
      });

      const bytes = new Uint8Array(buf);
      const truncated = bytes.length > FETCH_MAX_RESPONSE_BYTES;
      const slice = truncated ? bytes.slice(0, FETCH_MAX_RESPONSE_BYTES) : bytes;
      const content = new TextDecoder('utf-8').decode(slice);
      const output = convertFetch(content, contentType, format);

      const notice = truncated ? '\n\n[response truncated at the in-memory safety limit]' : '';
      return textResult(output + notice, {
        metadata: {
          url: input.url,
          status: response.status,
          contentType,
          format,
          bytes: bytes.length,
          truncated,
        },
      });
    }),
});

/**
 * web_fetch tool V2 — 原生 Tool.make 构造的 opaque ToolV2。
 *
 * 原生 V2 实现：execute 接收已解码输入（WebFetchInput.Type）+ V2 ToolCallContext。
 * - 暂不集成 ManagedFiles（V2 原生 ManagedFiles API 待落地）；输出受 maxBytes 上限约束。
 *
 * legacy V1 `execute` 仍导出，向后兼容。
 */
export const WebFetchToolV2: ToolV2<typeof WebFetchInput.Type, unknown> = Tool.make({
  name,
  description: webFetchDescription,
  input: WebFetchInput,
  output: Schema.Unknown,
  execute: (input, _ctx) =>
    Effect.gen(function* () {
      const url = yield* validateUrl(input.url);
      const maxBytes = input.maxLength ?? WEB_FETCH_DEFAULT_MAX_BYTES;
      const timeoutSeconds = input.timeoutSeconds ?? WEB_FETCH_DEFAULT_TIMEOUT_SECONDS;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutSeconds * 1000);

      const response = yield* Effect.tryPromise({
        try: () => makeFetch(url.toString(), controller.signal),
        catch: (err) => {
          clearTimeout(timer);
          if (err instanceof Error && err.name === 'AbortError') {
            return ToolError.execution(name, `Request timed out after ${timeoutSeconds}s`, err);
          }
          return ToolError.execution(name, `Fetch failed: ${String(err)}`, err);
        },
      });

      clearTimeout(timer);

      // Handle redirects with SSRF validation
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (location) {
          let redirectUrl: URL;
          try {
            redirectUrl = new URL(location, url);
          } catch {
            return textResult(`Invalid redirect Location header: ${location}`, {
              isError: true,
              metadata: { status: response.status, url: input.url },
            });
          }
          if (isPrivateHost(redirectUrl.hostname)) {
            return textResult(`Redirect to private/internal host blocked: ${redirectUrl.hostname}`, {
              isError: true,
              metadata: { status: response.status, url: input.url },
            });
          }
          const dnsRedirect = yield* PinnedDnsService;
          const validated = yield* dnsRedirect.validateRedirectUrl(redirectUrl.toString()).pipe(
            Effect.mapError((e) => ToolError.permission(name, e.message)),
            Effect.catchAll(() => Effect.succeed(false)),
          );
          if (!validated) {
            return textResult(`Redirect SSRF validation failed: ${redirectUrl.hostname}`, {
              isError: true,
              metadata: { status: response.status, url: input.url },
            });
          }
          const redirectResponse = yield* Effect.tryPromise({
            try: () => makeFetch(redirectUrl.toString(), controller.signal),
            catch: (err) => {
              if (err instanceof Error && err.name === 'AbortError') {
                return ToolError.execution(
                  name,
                  `Redirect request timed out after ${timeoutSeconds}s`,
                  err,
                );
              }
              return ToolError.execution(name, `Redirect fetch failed: ${String(err)}`, err);
            },
          });
          return yield* processResponse(redirectResponse, input.url, maxBytes, redirectUrl);
        }
      }

      return yield* processResponse(response, input.url, maxBytes);
    }),
});

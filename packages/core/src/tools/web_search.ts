import { Effect, Schema } from 'effect';
import { WebSearchInput } from '../schema';
import { Tool, ToolContext, ToolError, ToolResult, textResult } from '../tool-framework';
import { decodeInput as makeDecoder } from '../utils';
import type { ToolV2 } from '../tool-framework';
import { PinnedDnsService } from '@codepilot/security';

/**
 * web_search tool — 网页搜索（基础版）。
 *
 * 对应 Python: codepilot_tools/_impl/ 中无直接等价（Python 未实现 web_search）。
 * TS 版本使用 DuckDuckGo HTML 接口（无需 API key），解析简单结果列表。
 *
 * 设计要点:
 * - 无外部 API key 依赖，使用 https://html.duckduckgo.com/html/?q=<query>
 * - 解析 HTML 中的 result__a（标题+URL）与 result__snippet（摘要）
 * - 默认 5 条结果，最多 20 条
 * - 15s 超时，最长 60s
 * - SSRF 防护: 仅允许 http/https，禁止内网地址（基础校验）
 */

export const name = 'web_search';
const DEFAULT_MAX_RESULTS = 5;
const DEFAULT_TIMEOUT_SECONDS = 15;
const MAX_CONTENT_BYTES = 256 * 1024; // 256KB response cap

type WebSearchInputType = typeof WebSearchInput.Type;

export const description = `Search the web using DuckDuckGo (no API key required). Returns up to ${DEFAULT_MAX_RESULTS} results by default (max 20). Each result includes title, URL, and snippet. Useful for finding documentation, recent information, or answers beyond training cutoff.`;

const decodeInput = makeDecoder(name, WebSearchInput);

interface SearchResult {
  readonly title: string;
  readonly url: string;
  readonly snippet: string;
}

/**
 * 极简 HTML 结果解析 — 抽取 DuckDuckGo HTML 搜索结果。
 * DuckDuckGo HTML 端点返回 <a class="result__a" href="...">title</a>
 * 与 <a class="result__snippet">snippet</a>。
 */
function parseResults(html: string, max: number): SearchResult[] {
  const results: SearchResult[] = [];
  // 提取 result blocks: <div class="result ...">...</div>
  const blockRegex = /<div[^>]*class="result[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/g;
  const linkRegex = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/;
  const snippetRegex = /<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/;

  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(html)) !== null && results.length < max) {
    const block = match[1];
    const linkMatch = linkRegex.exec(block);
    if (!linkMatch) continue;
    // DuckDuckGo uses redirect URLs like //duckduckgo.com/l/?uddg=<encoded>
    let url = linkMatch[1];
    const uddgMatch = url.match(/[?&]uddg=([^&]+)/);
    if (uddgMatch) {
      try {
        url = decodeURIComponent(uddgMatch[1]);
      } catch {
        // keep original
      }
    }
    if (url.startsWith('//')) url = 'https:' + url;
    const title = stripTags(linkMatch[2]).trim();
    if (!title) continue;
    const snippetMatch = snippetRegex.exec(block);
    const snippet = snippetMatch ? stripTags(snippetMatch[1]).trim() : '';
    results.push({ title, url, snippet });
  }
  return results;
}

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ');
}

function formatResults(results: SearchResult[]): string {
  if (results.length === 0) return 'No results found.';
  return results
    .map((r, i) => {
      const lines = [`## ${i + 1}. ${r.title}`, `URL: ${r.url}`];
      if (r.snippet) lines.push(r.snippet);
      return lines.join('\n');
    })
    .join('\n\n---\n\n');
}

export function execute(
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, PinnedDnsService> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput);
    const maxResults = input.maxResults ?? DEFAULT_MAX_RESULTS;
    const timeoutSeconds = input.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS;

    const url =
      'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(input.query) + '&kp=-2&kl=us-en';

    // Task 1.4 (S7): SSRF 防护前置校验。PinnedDnsService 为强依赖（不再 serviceOption 降级）。
    const dns = yield* PinnedDnsService;
    const ssrfCheck = yield* dns.validateUrlAgainstSsrf(url).pipe(Effect.either);
    if (ssrfCheck._tag === 'Left') {
      return textResult(`Search blocked by SSRF protection: ${ssrfCheck.left.message}`, {
        isError: true,
        metadata: { query: input.query },
      });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutSeconds * 1000);

    const response = yield* Effect.tryPromise({
      try: () =>
        fetch(url, {
          method: 'GET',
          signal: controller.signal,
          redirect: 'manual',
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; CodePilot/0.1; +https://github.com/codepilot)',
            Accept: 'text/html,application/xhtml+xml,*/*;q=0.1',
          },
        }),
      catch: (err) => {
        if (err instanceof Error && err.name === 'AbortError') {
          return ToolError.execution(name, `Search timed out after ${timeoutSeconds}s`, err);
        }
        return ToolError.execution(name, `Search request failed: ${String(err)}`, err);
      },
    });

    clearTimeout(timer);

    if (!response.ok) {
      return textResult(`Search failed: HTTP ${response.status} ${response.statusText}`, {
        isError: true,
        metadata: { status: response.status, query: input.query },
      });
    }

    const buf = yield* Effect.tryPromise({
      try: () => response.arrayBuffer(),
      catch: (err) =>
        ToolError.execution(name, `Unable to read response body: ${String(err)}`, err),
    });

    const bytes = new Uint8Array(buf);
    const slice = bytes.length > MAX_CONTENT_BYTES ? bytes.slice(0, MAX_CONTENT_BYTES) : bytes;
    const html = new TextDecoder('utf-8').decode(slice);

    const results = parseResults(html, maxResults);
    const output = formatResults(results);

    return textResult(output, {
      metadata: {
        query: input.query,
        resultCount: results.length,
        truncated: bytes.length > MAX_CONTENT_BYTES,
      },
    });
  });
}

// ============================================================================
// V2 Tool Definition（P2-C-1: 原生 Tool.make 构造，不再经 makeV2FromLegacy）
// ============================================================================

/**
 * web_search tool V2 — 原生 Tool.make 构造的 opaque ToolV2。
 *
 * 原生 V2 实现：execute 接收已解码输入（WebSearchInput.Type）+ V2 ToolCallContext。
 * - 暂不集成 ManagedFiles（V2 原生 ManagedFiles API 待落地，参考 glob pilot 决策）；
 *   web_search 输出受 MAX_CONTENT_BYTES (256KB) 截断约束。
 *
 * legacy V1 `execute` 仍导出，向后兼容。
 */
export const WebSearchToolV2: ToolV2<typeof WebSearchInput.Type, unknown> = Tool.make({
  name,
  description,
  input: WebSearchInput,
  output: Schema.Unknown,
  execute: (input, _ctx) =>
    Effect.gen(function* () {
      const maxResults = input.maxResults ?? DEFAULT_MAX_RESULTS;
      const timeoutSeconds = input.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS;

      const url =
        'https://html.duckduckgo.com/html/?q=' +
        encodeURIComponent(input.query) +
        '&kp=-2&kl=us-en';

      // Task 1.4 (S7): SSRF 防护前置校验。PinnedDnsService 为强依赖。
      const dns = yield* PinnedDnsService;
      const ssrfCheck = yield* dns.validateUrlAgainstSsrf(url).pipe(Effect.either);
      if (ssrfCheck._tag === 'Left') {
        return textResult(`Search blocked by SSRF protection: ${ssrfCheck.left.message}`, {
          isError: true,
          metadata: { query: input.query },
        });
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutSeconds * 1000);

      const response = yield* Effect.tryPromise({
        try: () =>
          fetch(url, {
            method: 'GET',
            signal: controller.signal,
            redirect: 'manual',
            headers: {
              'User-Agent': 'Mozilla/5.0 (compatible; CodePilot/0.1; +https://github.com/codepilot)',
              Accept: 'text/html,application/xhtml+xml,*/*;q=0.1',
            },
          }),
        catch: (err) => {
          if (err instanceof Error && err.name === 'AbortError') {
            return ToolError.execution(name, `Search timed out after ${timeoutSeconds}s`, err);
          }
          return ToolError.execution(name, `Search request failed: ${String(err)}`, err);
        },
      });

      clearTimeout(timer);

      if (!response.ok) {
        return textResult(`Search failed: HTTP ${response.status} ${response.statusText}`, {
          isError: true,
          metadata: { status: response.status, query: input.query },
        });
      }

      const buf = yield* Effect.tryPromise({
        try: () => response.arrayBuffer(),
        catch: (err) =>
          ToolError.execution(name, `Unable to read response body: ${String(err)}`, err),
      });

      const bytes = new Uint8Array(buf);
      const slice = bytes.length > MAX_CONTENT_BYTES ? bytes.slice(0, MAX_CONTENT_BYTES) : bytes;
      const html = new TextDecoder('utf-8').decode(slice);

      const results = parseResults(html, maxResults);
      const output = formatResults(results);

      return textResult(output, {
        metadata: {
          query: input.query,
          resultCount: results.length,
          truncated: bytes.length > MAX_CONTENT_BYTES,
        },
      });
    }),
});

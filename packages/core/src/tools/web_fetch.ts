import { Effect } from "effect"
import { WebFetchInput, toInputSchema } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "@codepilot/tool"
import { decodeInput as makeDecoder } from "../utils"
import type { ToolV2 } from "@codepilot/tool"
import { PinnedDnsService } from "@codepilot/security"
import { makeV2FromLegacy } from "./registry/v2-bridge"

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

export const name = "web_fetch"
const DEFAULT_MAX_BYTES = 50 * 1024
const DEFAULT_TIMEOUT_SECONDS = 15
const MAX_URL_LENGTH = 2048

type WebFetchInputType = typeof WebFetchInput.Type

export const description = `Fetch content from a URL and return as text. HTTP/HTTPS only, ports 80/443 only. Private/internal IPs are blocked (SSRF protection). HTML is stripped to plain text. Response capped at ${DEFAULT_MAX_BYTES} bytes by default (max 1MB).`

const decodeInput = makeDecoder(name, WebFetchInput)

function validateUrl(url: string): Effect.Effect<URL, ToolError, PinnedDnsService> {
  return Effect.gen(function* () {
    if (url.length > MAX_URL_LENGTH) {
      return yield* Effect.fail(
        ToolError.validation(name, `URL too long (max ${MAX_URL_LENGTH} chars)`),
      )
    }
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
      return yield* Effect.fail(
        ToolError.validation(name, `URL must start with http:// or https:// (got: ${url})`),
      )
    }
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch (err) {
      return yield* Effect.fail(
        ToolError.validation(name, `Invalid URL: ${String(err)}`),
      )
    }
    const port = parsed.port ? parseInt(parsed.port, 10) : parsed.protocol === "https:" ? 443 : 80
    if (port !== 80 && port !== 443) {
      return yield* Effect.fail(
        ToolError.validation(name, `Disallowed port: ${port} (only 80/443 allowed)`),
      )
    }
    const hostname = parsed.hostname
    if (isPrivateHost(hostname)) {
      return yield* Effect.fail(
        ToolError.permission(
          name,
          `Access to private/internal host blocked: ${hostname}`,
        ),
      )
    }
    // Task 1.4 (S7): DNS-resolve SSRF check. PinnedDnsService 为强依赖（不再 serviceOption 降级）。
    const dns = yield* PinnedDnsService
    yield* dns.validateUrlAgainstSsrf(url).pipe(
      Effect.mapError((e) => ToolError.permission(name, e.message)),
    )
    return parsed
  })
}

/**
 * 私有/保留 IP 检测（迁移自 Python codepilot_security.ssrf.is_private_ip）。
 * 覆盖: IPv4 私有段 + loopback + link-local + IPv6 loopback + 主机名形式。
 */
function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "")
  // 主机名形式
  if (h === "localhost" || h.endsWith(".localhost")) return true
  if (h === "0.0.0.0" || h === "::" || h === "::1") return true
  // IPv4
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (v4) {
    const [a, b] = [parseInt(v4[1], 10), parseInt(v4[2], 10)]
    if (a === 10) return true
    if (a === 127) return true
    if (a === 0) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true // CGNAT
    if (a >= 224) return true // multicast/reserved
  }
  // IPv6 ULA
  if (h.startsWith("fc") || h.startsWith("fd")) return true
  if (h.startsWith("fe80")) return true
  return false
}

function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
}

function processResponse(
  response: Response,
  sourceUrl: string,
  maxBytes: number,
  redirectUrl?: URL,
): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    if (!response.ok) {
      const suffix = redirectUrl ? ` (redirected to ${redirectUrl})` : ""
      return textResult(
        `HTTP ${response.status} ${response.statusText} for ${sourceUrl}${suffix}`,
        { isError: true, metadata: { status: response.status, url: sourceUrl } },
      )
    }
    const contentType = response.headers.get("content-type") ?? "application/octet-stream"
    const buf = yield* Effect.tryPromise({
      try: () => response.arrayBuffer(),
      catch: (err) =>
        ToolError.execution(name, `Unable to read response body: ${String(err)}`, err),
    })
    const bytes = new Uint8Array(buf)
    const slice = bytes.length > maxBytes ? bytes.slice(0, maxBytes) : bytes
    const raw = new TextDecoder("utf-8").decode(slice)
    const isHtml = contentType.includes("text/html") || /<html|<!doctype/i.test(raw)
    const output = isHtml ? htmlToText(raw) : raw
    const truncated = bytes.length > maxBytes
    const urlDisplay = redirectUrl ? `${sourceUrl} (redirected to ${redirectUrl})` : sourceUrl
    const meta =
      `URL: ${urlDisplay}\n` +
      `Status: ${response.status}\n` +
      `Content-Type: ${contentType}\n` +
      `Size: ${output.length} chars\n\n---\n\n`
    return textResult(meta + output + (truncated ? "\n\n[content truncated]" : ""), {
      metadata: {
        url: sourceUrl,
        status: response.status,
        contentType,
        bytes: bytes.length,
        truncated,
      },
    })
  })
}

const FETCH_OPTIONS = {
  headers: {
    "User-Agent": "CodePilot/0.2.0 (AI Coding Agent)",
    Accept: "text/html,text/plain,application/json,*/*;q=0.1",
  },
} as const

function makeFetch(url: string, signal: AbortSignal): Promise<Response> {
  return fetch(url, { method: "GET", signal, redirect: "manual", ...FETCH_OPTIONS })
}

export function execute(
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, PinnedDnsService> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput)
    const url = yield* validateUrl(input.url)
    const maxBytes = input.maxLength ?? DEFAULT_MAX_BYTES
    const timeoutSeconds = input.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutSeconds * 1000)

    const response = yield* Effect.tryPromise({
      try: () => makeFetch(url.toString(), controller.signal),
      catch: (err) => {
        clearTimeout(timer)
        if (err instanceof Error && err.name === "AbortError") {
          return ToolError.execution(name, `Request timed out after ${timeoutSeconds}s`, err)
        }
        return ToolError.execution(name, `Fetch failed: ${String(err)}`, err)
      },
    })

    clearTimeout(timer)

    // Handle redirects with SSRF validation
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location")
      if (location) {
        let redirectUrl: URL
        try {
          redirectUrl = new URL(location, url)
        } catch {
          return textResult(
            `Invalid redirect Location header: ${location}`,
            { isError: true, metadata: { status: response.status, url: input.url } },
          )
        }
        if (isPrivateHost(redirectUrl.hostname)) {
          return textResult(
            `Redirect to private/internal host blocked: ${redirectUrl.hostname}`,
            { isError: true, metadata: { status: response.status, url: input.url } },
          )
        }
        // Task 1.4 (S7): PinnedDnsService 为强依赖（不再 serviceOption 降级）
        const dnsRedirect = yield* PinnedDnsService
        const validated = yield* dnsRedirect.validateRedirectUrl(redirectUrl.toString()).pipe(
          Effect.mapError((e) => ToolError.permission(name, e.message)),
          Effect.catchAll(() => Effect.succeed(false)),
        )
        if (!validated) {
          return textResult(
            `Redirect SSRF validation failed: ${redirectUrl.hostname}`,
            { isError: true, metadata: { status: response.status, url: input.url } },
          )
        }
        const redirectResponse = yield* Effect.tryPromise({
          try: () => makeFetch(redirectUrl.toString(), controller.signal),
          catch: (err) => {
            if (err instanceof Error && err.name === "AbortError") {
              return ToolError.execution(name, `Redirect request timed out after ${timeoutSeconds}s`, err)
            }
            return ToolError.execution(name, `Redirect fetch failed: ${String(err)}`, err)
          },
        })
        return yield* processResponse(redirectResponse, input.url, maxBytes, redirectUrl)
      }
    }

    return yield* processResponse(response, input.url, maxBytes)
  })
}

export const WebFetchTool: ToolDefinition = { name, description, inputSchema: toInputSchema(WebFetchInput), execute }

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * web_fetch tool V2 — 通过 Tool.make 构造的 opaque ToolV2。
 *
 * 集成 ManagedFiles（managedFiles: true）：大响应时，若 output 超过 100KB 阈值，
 * 写入 Managed File 并返回 `managed://<id>` URI（maxBytes 最大 1MB 可能超阈值）。
 */
export const WebFetchToolV2: ToolV2<typeof WebFetchInput.Type, unknown> = makeV2FromLegacy({
  name,
  description,
  input: WebFetchInput,
  execute,
  managedFiles: true,
})

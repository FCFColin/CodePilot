// WebContextProvider — Web 上下文提供者
// 提供：URL 内容抓取与网页摘要
// 全盘 Effect-TS（ADR-024）：Context.Tag Service + 工厂函数
// 使用 fetch API（Bun/Node 18+ 内置）
import { Context, Effect, Layer } from "effect"
import { ContextError, type SystemContextProvider } from "../../types"
import { truncateChars, truncateLines, tryPromise } from "../helpers"
import { PinnedDnsService } from "../../../security/ssrf"

// ============================================================================
// 选项与服务接口
// ============================================================================

export interface WebUrlEntry {
  /** 目标 URL。 */
  readonly url: string
  /** 自定义标题（可选，默认使用 URL）。 */
  readonly title?: string
}

export interface WebProviderOptions {
  /** 要抓取的 URL 列表。 */
  readonly urls: ReadonlyArray<WebUrlEntry | string>
  /** 单个 URL 最大内容字符数，默认 4000。 */
  readonly maxCharsPerUrl?: number
  /** 请求超时（毫秒），默认 10000。 */
  readonly timeoutMs?: number
  /** 自定义请求头。 */
  readonly headers?: Readonly<Record<string, string>>
  /** 是否提取纯文本（剥离 HTML 标签），默认 true。 */
  readonly stripHtml?: boolean
  /** 输出最大行数，默认 200。 */
  readonly maxLines?: number
}

/**
 * WebContextProvider — Effect Context.Tag Service。
 *
 * 抓取指定 URL 的网页内容，由 SystemContext 聚合渲染。
 * 使用 fetch API（Bun/Node 18+ 内置）。
 */
export class WebContextProvider extends Context.Tag("WebContextProvider")<
  WebContextProvider,
  {
    readonly getContent: () => Effect.Effect<string, ContextError>
    readonly shouldRefresh: () => Effect.Effect<boolean, ContextError>
  }
>() {}

// ============================================================================
// 内部实现
// ============================================================================

const normalizeUrls = (
  urls: ReadonlyArray<WebUrlEntry | string>,
): ReadonlyArray<WebUrlEntry> =>
  urls.map((u) => (typeof u === "string" ? { url: u } : u))

/** 简易 HTML 标签剥离 + 实体解码（不依赖外部 DOM 库）。 */
const stripHtmlTags = (html: string): string => {
  // 移除 script/style 块
  const noScript = html.replace(/<script[\s\S]*?<\/script>/gi, "")
  const noStyle = noScript.replace(/<style[\s\S]*?<\/style>/gi, "")
  // 移除标签
  const noTags = noStyle.replace(/<[^>]+>/g, " ")
  // 解码常见 HTML 实体
  const decoded = noTags
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
  // 压缩空白
  return decoded.replace(/\s+/g, " ").trim()
}

const fetchUrl = async (
  entry: WebUrlEntry,
  timeoutMs: number,
  headers: Readonly<Record<string, string>> | undefined,
): Promise<{ ok: boolean; status: number; text: string; contentType: string }> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(entry.url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "CodePilot/1.0 ContextProvider",
        ...headers,
      },
    })
    const contentType = res.headers.get("content-type") ?? ""
    const text = await res.text()
    return { ok: res.ok, status: res.status, text, contentType }
  } finally {
    clearTimeout(timer)
  }
}

const makeWebProviderService = (options: WebProviderOptions) => {
  const {
    urls,
    maxCharsPerUrl = 4000,
    timeoutMs = 10000,
    headers,
    stripHtml: shouldStrip = true,
    maxLines = 200,
  } = options
  const normalized = normalizeUrls(urls)

  return {
    getContent: (): Effect.Effect<string, ContextError> =>
      Effect.gen(function* () {
        if (normalized.length === 0) return ""
        const sections: string[] = ["## Web Content"]
        for (const entry of normalized) {
          // Task 3.1.2 (S7): SSRF 防护前置校验。PinnedDnsService 未装配时
          // 跳过校验、降级为原生 fetch（graceful degradation）。
          const dnsOpt = yield* Effect.serviceOption(PinnedDnsService)
          if (dnsOpt._tag === "Some") {
            const ssrfCheck = yield* dnsOpt.value
              .validateUrlAgainstSsrf(entry.url)
              .pipe(Effect.either)
            if (ssrfCheck._tag === "Left") {
              sections.push(
                `### ${entry.title ?? entry.url}\n[SSRF blocked: ${ssrfCheck.left.message}]`,
              )
              continue
            }
          }

          const result = yield* tryPromise(
            () => fetchUrl(entry, timeoutMs, headers),
            `抓取失败: ${entry.url}`,
          ).pipe(Effect.catchAll(() => Effect.succeed(null)))
          if (result === null) {
            sections.push(`### ${entry.title ?? entry.url}\n[fetch failed]`)
            continue
          }
          if (!result.ok) {
            sections.push(
              `### ${entry.title ?? entry.url}\n[HTTP ${result.status}]`,
            )
            continue
          }
          const isHtml =
            result.contentType.includes("text/html") ||
            result.text.trimStart().startsWith("<")
          const body = isHtml && shouldStrip
            ? stripHtmlTags(result.text)
            : result.text
          const truncated = truncateChars(body, maxCharsPerUrl)
          const title = entry.title ?? entry.url
          sections.push(`### ${title}\nURL: ${entry.url}\n\`\`\`\n${truncated}\n\`\`\``)
        }
        return truncateLines(sections.join("\n\n"), maxLines)
      }),
    shouldRefresh: () => Effect.succeed(false), // Web 内容缓存，不频繁刷新
  }
}

// ============================================================================
// Layer + 工厂
// ============================================================================

export const WebProviderLive = (
  options: WebProviderOptions,
): Layer.Layer<WebContextProvider> =>
  Layer.succeed(WebContextProvider, makeWebProviderService(options))

export const makeWebProvider = (
  options: WebProviderOptions,
): SystemContextProvider => {
  const service = makeWebProviderService(options)
  return {
    name: "web",
    description: "Web URL content (fetched and summarized)",
    getContent: service.getContent,
    shouldRefresh: service.shouldRefresh,
  }
}

import { Effect, Schema } from "effect"
import { FetchInput, toInputSchema } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "../types"
import { isPrivateHost, PinnedDnsService } from "../../security"

/**
 * Fetch tool — fetch content from an HTTP/HTTPS URL and return it as text,
 * markdown, or HTML. Uses the global fetch (Bun / Node 18+). Markdown
 * conversion is intentionally a no-op placeholder (HTML passthrough) until a
 * Turndown dependency is wired in.
 */

export const name = "fetch"
const DEFAULT_TIMEOUT_SECONDS = 30
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024

type FetchInputType = typeof FetchInput.Type

export const description = `Fetch content from an HTTP or HTTPS URL and return it as text, markdown, or HTML. Read-only. Large responses may be truncated at the ${MAX_RESPONSE_BYTES} byte safety limit.`

const decodeInput = (raw: unknown): Effect.Effect<FetchInputType, ToolError> =>
  Effect.try({
    try: () => Schema.decodeUnknownSync(FetchInput)(raw),
    catch: (err) => ToolError.validation(name, `Invalid fetch input: ${String(err)}`),
  })

const assertHttpUrl = (url: string): Effect.Effect<URL, ToolError> =>
  Effect.gen(function* () {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch (err) {
      return yield* Effect.fail(ToolError.validation(name, `Invalid URL: ${String(err)}`))
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return yield* Effect.fail(
        ToolError.validation(name, `URL must use http:// or https:// (got ${parsed.protocol})`),
      )
    }
    return parsed
  })

const convert = (content: string, contentType: string, format: "text" | "markdown" | "html"): string => {
  // Strip HTML tags for plain text / markdown formats (very minimal).
  const isHtml = contentType.includes("text/html")
  if (!isHtml) return content
  if (format === "html") return content
  if (format === "markdown") return htmlToMarkdown(content)
  // text format: naive tag stripping (no markdown syntax)
  return content
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s{2,}/g, "\n")
    .trim()
}

// ============================================================================
// htmlToMarkdown — 真实 HTML→Markdown 转换（T4.3 #90）
//
// 基于 regex 的轻量转换，覆盖常见 HTML 元素：
// - 标题 h1-h6 → #-######
// - 段落 p → 双换行，br → 单换行，div → 换行
// - strong/b → **bold**，em/i → *italic*，del/s/strike → ~~struck~~
// - code (行内) → `code`，pre → 囃栏代码块 ```
// - a[href] → [text](url)，img[src] → ![alt](src)
// - ul/li → - item，ol/li → 1. item
// - blockquote → > quote，hr → ---，table → Markdown 表格
// - HTML 实体解码（&nbsp; &quot; &lt; &gt; &amp; &#39; &#x27;）
// - 移除 script/style/head/comment 内容
// ============================================================================

/** 移除所有 HTML 标签（保留纯文本内容）。 */
function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, "")
}

/** 解码常见 HTML 实体（命名 + 数字 + 十六进制）。 */
function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#34;/g, '"')
    .replace(/&#x22;/g, '"')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, "&") // 最后解码避免双重解码
}

/** 将 <table> 转换为 Markdown 表格。 */
function convertTables(s: string): string {
  return s.replace(/<table[^>]*>([\s\S]*?)<\/table>/gi, (_tableMatch, tableContent: string) => {
    const rows: string[][] = []
    const rowMatches = tableContent.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || []
    for (const rowHtml of rowMatches) {
      const cells: string[] = []
      const cellMatches = rowHtml.match(/<t[hd][^>]*>[\s\S]*?<\/t[hd]>/gi) || []
      for (const cellHtml of cellMatches) {
        const content = cellHtml.replace(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/i, "$1")
        cells.push(stripTags(content).trim())
      }
      if (cells.length) rows.push(cells)
    }
    if (rows.length === 0) return ""
    const header = rows[0]!
    const separator = header.map(() => "---")
    const lines = [
      "| " + header.join(" | ") + " |",
      "| " + separator.join(" | ") + " |",
      ...rows.slice(1).map((r) => "| " + r.join(" | ") + " |"),
    ]
    return "\n" + lines.join("\n") + "\n"
  })
}

/** 将 <ul>/<ol> 列表转换为 Markdown 列表（inline 格式已在之前步骤转换）。 */
function convertLists(s: string): string {
  // ul → - item
  s = s.replace(/<ul[^>]*>([\s\S]*?)<\/ul>/gi, (_m, content: string) => {
    const items = content.match(/<li[^>]*>[\s\S]*?<\/li>/gi) || []
    const lines = items.map((item) => {
      const text = item.replace(/<li[^>]*>([\s\S]*?)<\/li>/i, "$1").trim()
      return "- " + text
    })
    return "\n" + lines.join("\n") + "\n"
  })
  // ol → 1. item
  s = s.replace(/<ol[^>]*>([\s\S]*?)<\/ol>/gi, (_m, content: string) => {
    const items = content.match(/<li[^>]*>[\s\S]*?<\/li>/gi) || []
    const lines = items.map((item, i) => {
      const text = item.replace(/<li[^>]*>([\s\S]*?)<\/li>/i, "$1").trim()
      return `${i + 1}. ` + text
    })
    return "\n" + lines.join("\n") + "\n"
  })
  return s
}

/**
 * 将 HTML 转换为 Markdown（T4.3 #90）。
 *
 * 覆盖常见 HTML 元素，基于 regex 的轻量实现（无 DOM 依赖）。
 * 处理顺序：移除 script/style/head/comment → 表格 → pre → 行内元素（a/img/strong/em/del/code）
 *           → 块级元素（h/p/br/blockquote/hr/div）→ 列表 → 移除剩余标签 → 实体解码 → 清理空白。
 */
export function htmlToMarkdown(html: string): string {
  if (!html) return ""

  let s = html

  // 1. 移除 script/style/head/comment 内容 + DOCTYPE/html/body 标签
  s = s.replace(/<script[\s\S]*?<\/script>/gi, "")
  s = s.replace(/<style[\s\S]*?<\/style>/gi, "")
  s = s.replace(/<head[\s\S]*?<\/head>/gi, "")
  s = s.replace(/<!--[\s\S]*?-->/g, "")
  s = s.replace(/<!DOCTYPE[^>]*>/gi, "")
  s = s.replace(/<\/?(html|body)[^>]*>/gi, "")

  // 2. 表格（在通用标签处理之前，避免单元格内容被破坏）
  s = convertTables(s)

  // 3. pre 代码块（stripTags 内部内容，保留纯文本）
  s = s.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_m, content: string) => {
    return "\n```\n" + stripTags(content).trim() + "\n```\n"
  })

  // 4. 行内元素（按依赖顺序：a 先于 strong，避免 a 内 strong 被先转换）
  // a[href] → [text](url)（stripTags 内部标签，仅保留文本）
  s = s.replace(/<a[^>]*href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, content: string) => {
    return `[${stripTags(content).trim()}](${href})`
  })
  // img[src alt] → ![alt](src)（兼容 src/alt 顺序 + 无 alt）
  s = s.replace(/<img[^>]*src=["']([^"']*)["'][^>]*alt=["']([^"']*)["'][^>]*>/gi, (_m, src: string, alt: string) => `![${alt}](${src})`)
  s = s.replace(/<img[^>]*alt=["']([^"']*)["'][^>]*src=["']([^"']*)["'][^>]*>/gi, (_m, alt: string, src: string) => `![${alt}](${src})`)
  s = s.replace(/<img[^>]*src=["']([^"']*)["'][^>]*>/gi, (_m, src: string) => `![](${src})`)
  // strong/b → **bold**
  s = s.replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _tag: string, content: string) => `**${stripTags(content).trim()}**`)
  // em/i → *italic*
  s = s.replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _tag: string, content: string) => `*${stripTags(content).trim()}*`)
  // del/s/strike → ~~struck~~
  s = s.replace(/<(del|s|strike)[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _tag: string, content: string) => `~~${stripTags(content).trim()}~~`)
  // inline code → `code`
  s = s.replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (_m, content: string) => "`" + stripTags(content) + "`")

  // 5. 块级元素
  // 标题 h1-h6
  s = s.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level: string, content: string) => {
    return "\n" + "#".repeat(Number(level)) + " " + stripTags(content).trim() + "\n"
  })
  // 段落 p → 双换行分隔
  s = s.replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, (_m, content: string) => "\n" + content.trim() + "\n\n")
  // br → 换行
  s = s.replace(/<br\s*\/?>/gi, "\n")
  // blockquote → > 引用
  s = s.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, content: string) => {
    return "\n> " + stripTags(content).trim().replace(/\n/g, "\n> ") + "\n"
  })
  // hr → ---
  s = s.replace(/<hr\s*\/?>/gi, "\n---\n")
  // div → 换行
  s = s.replace(/<\/?div[^>]*>/gi, "\n")

  // 6. 列表（ul/ol → markdown 列表，li 内容已含 inline 转换）
  s = convertLists(s)

  // 7. 移除剩余未知标签（保留内容）
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, "")

  // 8. 解码 HTML 实体
  s = decodeEntities(s)

  // 9. 清理多余空白（3+ 换行 → 2 换行，trim 首尾）
  s = s.replace(/\n{3,}/g, "\n\n").replace(/[ \t]+\n/g, "\n").trim()

  return s
}

export function execute(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput)
    const url = yield* assertHttpUrl(input.url)
    const format = input.format ?? "markdown"
    const timeoutSeconds = input.timeout ?? DEFAULT_TIMEOUT_SECONDS

    const isPrivate = yield* Effect.tryPromise({
      try: () => isPrivateHost(url.hostname),
      catch: () => true as unknown as never,
    })
    if (isPrivate) {
      return yield* Effect.fail(
        ToolError.permission(name, `Access to private/internal host blocked: ${url.hostname}`),
      )
    }

    // Task 5.2 (P2-D9.5.2): DNS-pinning SSRF 防护。PinnedDnsService 未装配时
    // 跳过校验、降级为原生 fetch（graceful degradation，与 web.ts 一致）。
    const dnsOpt = yield* Effect.serviceOption(PinnedDnsService)
    if (dnsOpt._tag === "Some") {
      yield* dnsOpt.value.validateUrlAgainstSsrf(url.toString()).pipe(
        Effect.mapError((e) => ToolError.permission(name, e.message)),
      )
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutSeconds * 1000)

    const response = yield* Effect.tryPromise({
      try: () => fetch(url.toString(), {
        signal: controller.signal,
        headers: {
          "User-Agent": "codepilot/0.1",
          Accept: format === "html" ? "text/html,*/*;q=0.1" : "text/plain,text/html,*/*;q=0.1",
        },
      }),
      catch: (err) => {
        if (err instanceof Error && err.name === "AbortError") {
          return ToolError.execution(name, `Request timed out after ${timeoutSeconds}s`, err)
        }
        return ToolError.execution(name, `Unable to fetch ${input.url}: ${String(err)}`, err)
      },
    })

    clearTimeout(timer)

    if (!response.ok) {
      return textResult(
        `HTTP ${response.status} ${response.statusText} for ${input.url}`,
        { isError: true, metadata: { status: response.status, url: input.url } },
      )
    }

    const contentType = response.headers.get("content-type") ?? "application/octet-stream"
    const buf = yield* Effect.tryPromise({
      try: () => response.arrayBuffer(),
      catch: (err) => ToolError.execution(name, `Unable to read response body: ${String(err)}`, err),
    })

    const bytes = new Uint8Array(buf)
    const truncated = bytes.length > MAX_RESPONSE_BYTES
    const slice = truncated ? bytes.slice(0, MAX_RESPONSE_BYTES) : bytes
    const content = new TextDecoder("utf-8").decode(slice)
    const output = convert(content, contentType, format)

    const notice = truncated ? "\n\n[response truncated at the in-memory safety limit]" : ""
    return textResult(output + notice, {
      metadata: {
        url: input.url,
        status: response.status,
        contentType,
        format,
        bytes: bytes.length,
        truncated,
      },
    })
  })
}

export const FetchTool: ToolDefinition = { name, description, inputSchema: toInputSchema(FetchInput), execute }
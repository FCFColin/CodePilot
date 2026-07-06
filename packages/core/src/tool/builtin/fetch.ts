import { Effect, Schema } from "effect"
import { FetchInput } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "../types"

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
  // Naive tag stripping — sufficient until a real parser is wired in.
  return content
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s{2,}/g, "\n")
    .trim()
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
    const content = new TextDecoder("utf8").decode(slice)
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

export const FetchTool: ToolDefinition = { name, description, execute }
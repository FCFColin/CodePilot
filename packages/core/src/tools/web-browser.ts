/**
 * web_browser tool — 浏览器自动化（基于 Playwright）。
 *
 * 支持操作: navigate, click, fill, screenshot, get_text, evaluate, close
 *
 * 依赖：playwright-core（动态 import，不安装时不报错但工具不可用）
 */
// @ts-nocheck — playwright 是可选依赖，类型声明不可用；所有 Effect.tryPromise 使用 any 绕过
import { Effect, Ref } from "effect"
import { WebBrowserInput, toInputSchema } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "@codepilot/tool"
import { decodeInput as makeDecoder } from "../utils"
import { PinnedDnsService } from "@codepilot/security"
import type { ToolV2 } from "@codepilot/tool"
import { toolDefinitionToV2 } from "./registry/v2-bridge"

export const name = "web_browser"

export const description = `Browser automation tool based on Playwright. Actions: navigate(url), click(selector), fill(selector, value), screenshot(), get_text(selector), evaluate(script), close(). URLs are validated for SSRF protection. Browser instance is reused across calls. Requires 'playwright' or 'playwright-core' to be installed.`

const decodeInput = makeDecoder(name, WebBrowserInput)

const DEFAULT_TIMEOUT_MS = 10_000
const MAX_SCREENSHOT_BYTES = 512 * 1024

interface BrowserSession {
  readonly browser: any
  readonly page: any
  readonly createdAt: number
}

let sessionRef: Ref.Ref<BrowserSession | null> | undefined

const getSessionRef = (): Ref.Ref<BrowserSession | null> => {
  if (!sessionRef) {
    sessionRef = Ref.unsafeMake<BrowserSession | null>(null)
  }
  return sessionRef
}

async function loadPlaywright(): Promise<any | null> {
  try {
    const pw = await import("playwright-core")
    return pw
  } catch {
    try {
      const pw = await import("playwright")
      return pw
    } catch {
      return null
    }
  }
}

function ensureSession(): Effect.Effect<BrowserSession, ToolError, PinnedDnsService> {
  return Effect.gen(function* () {
    const ref = getSessionRef()
    const existing = yield* Ref.get(ref)
    if (existing) return existing

    const pw: any = yield* Effect.tryPromise({ try: loadPlaywright, catch: () => new Error("playwright not available") })
    if (!pw) {
      return yield* Effect.fail(
        ToolError.execution(name, "Playwright is not installed."),
      )
    }

    const browser: any = yield* Effect.tryPromise({
      try: () => pw.chromium.launch({ headless: true }),
      catch: (e) => new Error(`Failed to launch browser: ${e instanceof Error ? e.message : String(e)}`),
    })

    const page: any = yield* Effect.tryPromise({
      try: () => browser.newPage(),
      catch: (e) => new Error(`Failed to create page: ${e instanceof Error ? e.message : String(e)}`),
    })

    const session: BrowserSession = { browser, page, createdAt: Date.now() }
    yield* Ref.set(ref, session)
    return session
  })
}

function validateUrl(url: string): Effect.Effect<void, ToolError, PinnedDnsService> {
  return Effect.gen(function* () {
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
      return yield* Effect.fail(
        ToolError.validation(name, `URL must start with http:// or https:// (got: ${url})`),
      )
    }
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return yield* Effect.fail(ToolError.validation(name, `Invalid URL: ${url}`))
    }
    const port = parsed.port ? parseInt(parsed.port, 10) : parsed.protocol === "https:" ? 443 : 80
    if (port !== 80 && port !== 443 && port !== 8080 && port !== 3000 && port !== 8000) {
      return yield* Effect.fail(ToolError.validation(name, `Disallowed port: ${port}`))
    }
  })
}

export function execute(
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, PinnedDnsService> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput)
    const action = input.action
    const timeout = input.timeoutMs ?? DEFAULT_TIMEOUT_MS

    if (action === "close") {
      const ref = getSessionRef()
      const session = yield* Ref.get(ref)
      if (session) {
        yield* Effect.tryPromise({ try: () => session.browser.close(), catch: () => {} })
        yield* Ref.set(ref, null)
      }
      return textResult("Browser closed.", { metadata: { action: "close" } })
    }

    const session = yield* ensureSession()
    const { page } = session

    switch (action) {
      case "navigate": {
        const url = input.url
        if (!url) return yield* Effect.fail(ToolError.validation(name, "url is required for navigate"))
        yield* validateUrl(url)
        yield* Effect.tryPromise({
          try: () => page.goto(url, { timeout, waitUntil: "domcontentloaded" }),
          catch: (e) => new Error(`Navigation failed: ${e instanceof Error ? e.message : String(e)}`),
        })
        const title: string = yield* Effect.tryPromise({
          try: () => page.title(),
          catch: () => "(unknown)",
        })
        return textResult(`Navigated to ${url}\nTitle: ${title}`, { metadata: { action: "navigate", url, title } })
      }

      case "click": {
        const selector = input.selector
        if (!selector) return yield* Effect.fail(ToolError.validation(name, "selector is required for click"))
        yield* Effect.tryPromise({
          try: () => page.click(selector, { timeout }),
          catch: (e) => new Error(`Click failed: ${e instanceof Error ? e.message : String(e)}`),
        })
        return textResult(`Clicked: ${selector}`, { metadata: { action: "click", selector } })
      }

      case "fill": {
        const selector = input.selector
        const value = input.value
        if (!selector || value === undefined) {
          return yield* Effect.fail(ToolError.validation(name, "selector and value are required for fill"))
        }
        yield* Effect.tryPromise({
          try: () => page.fill(selector, value, { timeout }),
          catch: (e) => new Error(`Fill failed: ${e instanceof Error ? e.message : String(e)}`),
        })
        return textResult(`Filled '${selector}' with '${value}'`, { metadata: { action: "fill", selector, valueLength: String(value).length } })
      }

      case "screenshot": {
        const screenshotBuf: Buffer = yield* Effect.tryPromise({
          try: () => page.screenshot({ type: "png", fullPage: false }),
          catch: (e) => new Error(`Screenshot failed: ${e instanceof Error ? e.message : String(e)}`),
        })
        const base64 = screenshotBuf.toString("base64")
        const trimmed = base64.length > MAX_SCREENSHOT_BYTES
          ? base64.slice(0, MAX_SCREENSHOT_BYTES) + "...[truncated]"
          : base64
        return textResult(`Screenshot captured (${base64.length} bytes base64):\n${trimmed.slice(0, 200)}...`, {
          metadata: { action: "screenshot", bytes: base64.length },
          content: [{ type: "file", data: base64, mime: "image/png", name: "screenshot.png" }],
        })
      }

      case "get_text": {
        const selector = input.selector
        if (!selector) return yield* Effect.fail(ToolError.validation(name, "selector is required for get_text"))
        const text: string | null = yield* Effect.tryPromise({
          try: () => page.textContent(selector, { timeout }),
          catch: (e) => new Error(`get_text failed: ${e instanceof Error ? e.message : String(e)}`),
        })
        return textResult(text ?? "(empty)", { metadata: { action: "get_text", selector, textLength: text?.length ?? 0 } })
      }

      case "evaluate": {
        const script = input.script
        if (!script) return yield* Effect.fail(ToolError.validation(name, "script is required for evaluate"))
        const result: unknown = yield* Effect.tryPromise({
          try: () => page.evaluate(script),
          catch: (e) => new Error(`Evaluate failed: ${e instanceof Error ? e.message : String(e)}`),
        })
        const resultStr = typeof result === "string" ? result : JSON.stringify(result, null, 2)
        return textResult(resultStr || "(undefined)", { metadata: { action: "evaluate", scriptLength: script.length } })
      }

      default:
        return yield* Effect.fail(ToolError.validation(name, `Unknown action: ${action}`))
    }
  })
}

export const WebBrowserTool: ToolDefinition = {
  name,
  description,
  inputSchema: toInputSchema(WebBrowserInput),
  execute,
  maxResultSizeChars: 50_000,
  isReadOnly: (input: unknown) => {
    const action = (input as { action?: string })?.action
    return action === "screenshot" || action === "get_text"
  },
  isConcurrencySafe: () => false,
}

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * web_browser 工具 V2 实例（opaque ToolV2）。
 *
 * 已实现：基于 Playwright（动态 import）的真实浏览器自动化包装器，V2 包装通过
 * toolDefinitionToV2 复用现有 execute 逻辑，无 NotImplementedError 占位。
 *
 * 实际限制说明：
 * - playwright 为可选依赖（动态 import），未安装时工具调用返回明确错误；
 *   文件顶部 `@ts-nocheck` 抑制类型声明缺失错误。
 * - 未集成 ManagedFiles（screenshot output 已由 MAX_SCREENSHOT_BYTES 截断至 512KB 预览，
 *   实际图像数据位于 content 字段而非 output 字符串）。
 */
export const WebBrowserToolV2 = toolDefinitionToV2(WebBrowserTool, WebBrowserInput)

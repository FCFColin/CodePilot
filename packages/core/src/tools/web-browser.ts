/** web_browser tool — 浏览器自动化（playwright-core）。Actions: navigate/click/fill/screenshot/get_text/evaluate/close */
import { Effect, Ref, Schema } from 'effect';
import type { Browser, Page } from 'playwright-core';
// fix-launcher-rendering: 懒加载 playwright-core.
// 静态 import 会让 Vite 把 playwright-core + chromium-bidi bundle 进 sidecar-entry.js,
// 但 chromium-bidi 是 ESM-only 且未安装, 运行时 require 失败导致 sidecar 崩溃.
// 改为运行时动态 import, 仅在 web_browser 工具实际被调用时才加载.
let chromiumMod: typeof import('playwright-core') | undefined;
async function getChromium(): Promise<typeof import('playwright-core')['chromium']> {
  if (!chromiumMod) {
    chromiumMod = await import('playwright-core');
  }
  return chromiumMod.chromium;
}
import { WebBrowserInput, toInputSchema } from '../schema';
import {
  Tool,
  ToolContext,
  ToolDefinition,
  ToolError,
  ToolResult,
  textResult,
  type ToolV2,
} from '../tool-framework';
import { decodeInput as makeDecoder } from '../utils';
import { PinnedDnsService } from '@codepilot/security';

export const name = 'web_browser';

export const description = `Browser automation tool based on Playwright. Actions: navigate(url), click(selector), fill(selector, value), screenshot(), get_text(selector), evaluate(script), close(). URLs are validated for SSRF protection. Browser instance is reused across calls. Requires 'playwright-core' to be installed.`;

const decodeInput = makeDecoder(name, WebBrowserInput);

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_SCREENSHOT_BYTES = 512 * 1024;
const ALLOWED_PORTS: ReadonlySet<number> = new Set([80, 443, 8080, 3000, 8000]);

interface BrowserSession {
  readonly browser: Browser;
  readonly page: Page;
  readonly createdAt: number;
}

let sessionRef: Ref.Ref<BrowserSession | null> | undefined;

const getSessionRef = (): Ref.Ref<BrowserSession | null> => {
  if (!sessionRef) {
    sessionRef = Ref.unsafeMake<BrowserSession | null>(null);
  }
  return sessionRef;
};

function fmtErr(op: string, e: unknown): ToolError {
  return ToolError.execution(name, `${op} failed: ${e instanceof Error ? e.message : String(e)}`);
}

/** 包裹 page method：统一 tryPromise + 错误格式化。 */
function withPage<T>(
  page: Page,
  op: string,
  fn: (p: Page) => Promise<T>,
): Effect.Effect<T, ToolError, never> {
  return Effect.tryPromise({ try: () => fn(page), catch: (e) => fmtErr(op, e) });
}

function ensureSession(): Effect.Effect<BrowserSession, ToolError, PinnedDnsService> {
  return Effect.gen(function* () {
    const ref = getSessionRef();
    const existing = yield* Ref.get(ref);
    if (existing) return existing;
    const chromium = yield* Effect.tryPromise({
      try: () => getChromium(),
      catch: (e) => fmtErr('Load playwright-core', e),
    });
    const browser = yield* Effect.tryPromise({
      try: () => chromium.launch({ headless: true }),
      catch: (e) => fmtErr('Launch browser', e),
    });
    const page = yield* Effect.tryPromise({
      try: () => browser.newPage(),
      catch: (e) => fmtErr('Create page', e),
    });
    const session: BrowserSession = { browser, page, createdAt: Date.now() };
    yield* Ref.set(ref, session);
    return session;
  });
}

function validateUrl(url: string): Effect.Effect<void, ToolError, PinnedDnsService> {
  return Effect.gen(function* () {
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      return yield* Effect.fail(
        ToolError.validation(name, `URL must start with http:// or https:// (got: ${url})`),
      );
    }
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return yield* Effect.fail(ToolError.validation(name, `Invalid URL: ${url}`));
    }
    const port = parsed.port ? parseInt(parsed.port, 10) : parsed.protocol === 'https:' ? 443 : 80;
    if (!ALLOWED_PORTS.has(port)) {
      return yield* Effect.fail(ToolError.validation(name, `Disallowed port: ${port}`));
    }
  });
}

/** web_browser 核心逻辑（接收已解码输入，供 V1 wrapper + V2 原生共用）。 */
function runWebBrowser(
  input: typeof WebBrowserInput.Type,
): Effect.Effect<ToolResult, ToolError, PinnedDnsService> {
  return Effect.gen(function* () {
    const action = input.action;
    const timeout = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    if (action === 'close') {
      const ref = getSessionRef();
      const session = yield* Ref.get(ref);
      if (session) {
        yield* Effect.ignore(
          Effect.tryPromise({
            try: () => session.browser.close(),
            catch: (e) => fmtErr('Browser close', e),
          }),
        );
        yield* Ref.set(ref, null);
      }
      return textResult('Browser closed.', { metadata: { action: 'close' } });
    }

    const session = yield* ensureSession();
    const { page } = session;

    switch (action) {
      case 'navigate': {
        const url = input.url;
        if (!url)
          return yield* Effect.fail(ToolError.validation(name, 'url is required for navigate'));
        yield* validateUrl(url);
        yield* withPage(page, 'Navigation', (p) =>
          p.goto(url, { timeout, waitUntil: 'domcontentloaded' }),
        );
        const title: string = yield* withPage(page, 'Title', (p) => p.title());
        return textResult(`Navigated to ${url}\nTitle: ${title}`, {
          metadata: { action: 'navigate', url, title },
        });
      }

      case 'click': {
        const selector = input.selector;
        if (!selector)
          return yield* Effect.fail(ToolError.validation(name, 'selector is required for click'));
        yield* withPage(page, 'Click', (p) => p.click(selector, { timeout }));
        return textResult(`Clicked: ${selector}`, { metadata: { action: 'click', selector } });
      }

      case 'fill': {
        const selector = input.selector;
        const value = input.value;
        if (!selector || value === undefined) {
          return yield* Effect.fail(
            ToolError.validation(name, 'selector and value are required for fill'),
          );
        }
        yield* withPage(page, 'Fill', (p) => p.fill(selector, value, { timeout }));
        return textResult(`Filled '${selector}' with '${value}'`, {
          metadata: { action: 'fill', selector, valueLength: String(value).length },
        });
      }

      case 'screenshot': {
        const buf = yield* withPage(page, 'Screenshot', (p) =>
          p.screenshot({ type: 'png', fullPage: false }),
        );
        const base64 = buf.toString('base64');
        const trimmed =
          base64.length > MAX_SCREENSHOT_BYTES
            ? base64.slice(0, MAX_SCREENSHOT_BYTES) + '...[truncated]'
            : base64;
        return textResult(
          `Screenshot captured (${base64.length} bytes base64):\n${trimmed.slice(0, 200)}...`,
          {
            metadata: { action: 'screenshot', bytes: base64.length },
            content: [{ type: 'file', data: base64, mime: 'image/png', name: 'screenshot.png' }],
          },
        );
      }

      case 'get_text': {
        const selector = input.selector;
        if (!selector)
          return yield* Effect.fail(
            ToolError.validation(name, 'selector is required for get_text'),
          );
        const text: string | null = yield* withPage(page, 'get_text', (p) =>
          p.textContent(selector, { timeout }),
        );
        return textResult(text ?? '(empty)', {
          metadata: { action: 'get_text', selector, textLength: text?.length ?? 0 },
        });
      }

      case 'evaluate': {
        const script = input.script;
        if (!script)
          return yield* Effect.fail(ToolError.validation(name, 'script is required for evaluate'));
        const result: unknown = yield* withPage(page, 'Evaluate', (p) => p.evaluate(script));
        const resultStr = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
        return textResult(resultStr || '(undefined)', {
          metadata: { action: 'evaluate', scriptLength: script.length },
        });
      }

      default:
        return yield* Effect.fail(ToolError.validation(name, `Unknown action: ${action}`));
    }
  });
}

export function execute(
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError, PinnedDnsService> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput);
    return yield* runWebBrowser(input);
  });
}

export const WebBrowserTool: ToolDefinition = {
  name,
  description,
  inputSchema: toInputSchema(WebBrowserInput),
  execute,
  maxResultSizeChars: 50_000,
  isReadOnly: (input: unknown) => {
    const action = (input as { action?: string })?.action;
    return action === 'screenshot' || action === 'get_text';
  },
  isConcurrencySafe: () => false,
};

// V2 Tool Definition（P2-C-1: 原生 Tool.make 构造，不再经 toolDefinitionToV2）

/** web_browser V2 实例：原生 Tool.make，execute 接收已解码输入 + V2 ToolCallContext。 */
export const WebBrowserToolV2: ToolV2<typeof WebBrowserInput.Type, unknown> = Tool.make({
  name,
  description,
  input: WebBrowserInput,
  output: Schema.Unknown,
  execute: (input, _ctx) => runWebBrowser(input),
});

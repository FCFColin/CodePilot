// MCP Elicitation 处理 — JSON-RPC -32042 错误检测 + URL 弹窗 + 自动重试
//
// 对标 langcli services/mcp/elicitationHandler.ts。
// MCP 服务器在需要用户交互式确认 (elicitation) 时返回 JSON-RPC error code -32042，
// error.data 中携带用户需访问的 URL。本模块:
// 1. 从 MCP 调用错误中提取 -32042 elicitation URL
// 2. 通过可注入的 McpElicitationService 呈现 URL (CLI: console + 浏览器; Desktop: Electron)
// 3. withElicitationRetry 包装 MCP 调用，遇到 -32042 自动弹窗并重试
import { Context, Effect, Layer, Schema } from 'effect';
import { spawn } from 'node:child_process';

// ---------------------------------------------------------------------------
// 跨平台浏览器打开 (内联实现，原 oauth.ts 已删除)
// ---------------------------------------------------------------------------

/**
 * 跨平台打开浏览器到指定 URL。
 * Windows: cmd /c start; macOS: open; Linux: xdg-open。
 * 仅允许 http/https 协议。返回是否成功启动。
 */
function openBrowser(url: string): Effect.Effect<boolean, never> {
  return Effect.gen(function* () {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    } catch {
      return false;
    }
    const platform = process.platform;
    const cmd = platform === 'win32' ? 'cmd' : platform === 'darwin' ? 'open' : 'xdg-open';
    const args = platform === 'win32' ? ['/c', 'start', '', url] : [url];
    return yield* Effect.async<boolean, never>((resume) => {
      let settled = false;
      const done = (v: boolean) => {
        if (settled) return;
        settled = true;
        resume(Effect.succeed(v));
      };
      try {
        const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
        child.on('error', () => done(false));
        child.on('exit', (code) => done(code === 0));
        child.unref();
        // start/open/xdg-open 通常立即返回；兜底 1s 后视为成功
        setTimeout(() => done(true), 1000).unref?.();
      } catch {
        done(false);
      }
    });
  });
}

// ---------------------------------------------------------------------------
// 错误类型
// ---------------------------------------------------------------------------

export class McpElicitationError extends Schema.TaggedError<McpElicitationError>()(
  'McpElicitationError',
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  },
) {}

// ---------------------------------------------------------------------------
// 常量与类型
// ---------------------------------------------------------------------------

/**
 * MCP JSON-RPC elicitation required 错误码。
 * 服务器要求用户完成交互式确认后方可继续。
 */
export const ELICITATION_ERROR_CODE = -32042;

/** 从 -32042 错误中提取的 elicitation 请求。 */
export interface ElicitationUrl {
  readonly url: string;
  readonly message?: string;
}

// ---------------------------------------------------------------------------
// URL 提取
// ---------------------------------------------------------------------------

/** 从字符串中尝试提取 http/https URL。 */
function tryExtractUrl(s: string): string | undefined {
  const trimmed = s.trim();
  try {
    new URL(trimmed);
    return trimmed;
  } catch {
    const match = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
    return match?.[0];
  }
}

interface ErrorLike {
  readonly code?: unknown;
  readonly data?: unknown;
  readonly cause?: unknown;
}

/**
 * 从错误 (含 cause 链) 中提取 -32042 elicitation URL。
 * MCP SDK 错误通常带 `code` 与 `data`；项目内 McpError 把原始错误放在 `cause`。
 * 返回 null 表示不是 -32042 或未携带 URL。
 */
export function extractElicitationUrl(error: unknown): ElicitationUrl | null {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let i = 0; i < 10 && current && typeof current === 'object' && !seen.has(current); i++) {
    seen.add(current);
    const e = current as ErrorLike;
    if (e.code === ELICITATION_ERROR_CODE || e.code === String(ELICITATION_ERROR_CODE)) {
      const { url, message } = extractFromData(e.data);
      if (url) return { url, message };
      // -32042 但无 URL — 无法通过弹窗处理，返回 null 让原始错误传播
      return null;
    }
    current = e.cause;
  }
  return null;
}

function extractFromData(data: unknown): { readonly url?: string; readonly message?: string } {
  if (typeof data === 'string') {
    return { url: tryExtractUrl(data) };
  }
  if (data && typeof data === 'object') {
    const d = data as Record<string, unknown>;
    let url: string | undefined;
    if (typeof d.url === 'string') url = tryExtractUrl(d.url);
    else if (typeof d.uri === 'string') url = tryExtractUrl(d.uri);
    else if (typeof d.message === 'string') {
      // data.message 本身可能是一个 URL 或包含 URL
      const extracted = tryExtractUrl(d.message);
      if (extracted) url = extracted;
    }
    let message: string | undefined;
    if (typeof d.message === 'string' && d.message !== url) message = d.message;
    else if (typeof d.error_description === 'string') message = d.error_description;
    else if (typeof d.description === 'string') message = d.description;
    return { url, message };
  }
  return {};
}

// ---------------------------------------------------------------------------
// McpElicitationService — 可注入的 elicitation 呈现层
// ---------------------------------------------------------------------------

export interface McpElicitationInterface {
  /**
   * 向用户呈现 elicitation URL 并阻塞直至用户完成 (CLI: 等待 Enter;
   * Desktop: 显示 BrowserWindow 直至关闭)。
   */
  readonly handleElicitation: (req: ElicitationUrl) => Effect.Effect<void, McpElicitationError>;
}

export class McpElicitationService extends Context.Tag('McpElicitationService')<
  McpElicitationService,
  McpElicitationInterface
>() {}

export interface McpElicitationOptions {
  readonly browserOpener?: (url: string) => Effect.Effect<boolean, never>;
  readonly log?: (msg: string) => Effect.Effect<void, never>;
  /** 用户完成确认信号；默认 TTY 下等待 Enter，非 TTY 立即返回。 */
  readonly waitForCompletion?: () => Effect.Effect<void, McpElicitationError>;
}

/** 默认 CLI Layer: console 输出 + 打开浏览器 + (TTY) 等待 Enter。 */
export const McpElicitationDefaultLive = (
  options?: McpElicitationOptions,
): Layer.Layer<McpElicitationService> =>
  Layer.sync(McpElicitationService, () => {
    const open = options?.browserOpener ?? openBrowser;
    const log = options?.log ?? ((msg: string) => Effect.sync(() => console.log(msg)));
    const waitForCompletion = options?.waitForCompletion ?? defaultWaitForEnter;

    return McpElicitationService.of({
      handleElicitation: (req) =>
        Effect.gen(function* () {
          yield* log(
            `\n[MCP] Elicitation required: ${req.message ?? 'please complete the action in your browser'}`,
          );
          yield* log(`[MCP] Opening: ${req.url}`);
          yield* open(req.url).pipe(Effect.catchAll(() => Effect.succeed(false)));
          yield* log('[MCP] Waiting for you to complete the elicitation...');
          yield* waitForCompletion();
        }),
    });
  });

/** 静默 Layer (测试/无交互环境) — 不弹窗立即返回。 */
export const McpElicitationSilentLive = (
  onElicitation?: (req: ElicitationUrl) => void,
): Layer.Layer<McpElicitationService> =>
  Layer.sync(McpElicitationService, () =>
    McpElicitationService.of({
      handleElicitation: (req) =>
        Effect.sync(() => {
          onElicitation?.(req);
        }),
    }),
  );

/** 默认等待用户按 Enter (仅 TTY)；非 TTY 立即返回并记录提示。 */
function defaultWaitForEnter(): Effect.Effect<void, McpElicitationError> {
  return Effect.gen(function* () {
    if (!process.stdin.isTTY) {
      yield* Effect.sync(() =>
        console.log('[MCP] Non-interactive environment; retrying immediately.'),
      );
      return;
    }
    yield* Effect.sync(() => console.log('[MCP] Press Enter when done to retry...'));
    yield* Effect.async<void, McpElicitationError>((resume) => {
      const onData = (data: Buffer): void => {
        const s = data.toString();
        if (s.includes('\n') || s.includes('\r') || s === '\u0003') {
          process.stdin.removeListener('data', onData);
          process.stdin.setRawMode?.(false);
          process.stdin.pause();
          resume(Effect.void);
        }
      };
      process.stdin.setRawMode?.(false);
      process.stdin.resume();
      process.stdin.on('data', onData);
    });
  });
}

// ---------------------------------------------------------------------------
// withElicitationRetry — 包装 MCP 调用，自动处理 -32042
// ---------------------------------------------------------------------------

export interface ElicitationRetryOptions {
  /** 最大重试次数 (默认 1)。重试次数耗尽后传播 McpElicitationError。 */
  readonly maxRetries?: number;
}

/**
 * 包装一个 Effect 调用 (通常是 MCP callTool)，检测 -32042 elicitation 错误。
 * 遇到 -32042 且能提取 URL 时，调用 McpElicitationService.handleElicitation
 * 呈现 URL，等待用户完成后重试。非 -32042 错误原样传播。
 *
 * 用法:
 *   yield* withElicitationRetry(() => mcpClient.callTool("srv__tool", args))
 */
export const withElicitationRetry = <A, E>(
  call: () => Effect.Effect<A, E>,
  options?: ElicitationRetryOptions,
): Effect.Effect<A, E | McpElicitationError, McpElicitationService> =>
  Effect.gen(function* () {
    const handler = yield* McpElicitationService;
    const maxRetries = options?.maxRetries ?? 1;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const result = yield* Effect.either(call());
      if (result._tag === 'Right') return result.right;
      const err = result.left as E;
      const elicitation = extractElicitationUrl(err);
      if (!elicitation) {
        // 非 elicitation 错误，原样传播
        return yield* Effect.fail(err);
      }
      if (attempt >= maxRetries) {
        return yield* Effect.fail(
          new McpElicitationError({
            message: `Elicitation required but retries exhausted (${maxRetries})`,
            cause: err,
          }),
        );
      }
      // 呈现 URL，等待用户完成后重试
      yield* handler.handleElicitation(elicitation);
    }
    // 不可达: 循环内每个 attempt 终结于 return 或 fail
    return yield* Effect.fail(
      new McpElicitationError({ message: 'withElicitationRetry: unreachable' }),
    );
  });

/**
 * 轻量级 HTTP 录制/回放器（替代 @opencode-ai/http-recorder）。
 *
 * 背景：
 * - `@opencode-ai/http-recorder` 是 kilocode(opencode) 的内部包，npm 上不存在公开版本
 *   （`bun pm view @opencode-ai/http-recorder` 返回 404 Not Found）
 * - Python 端使用 vcrpy（`legacy/python/codepilot/testing/vcr.py`），但从未实际录制任何
 *   cassette 文件（仅 VCRManager 框架）
 * - 本模块提供等价能力：基于 `globalThis.fetch` monkey-patch 的 record/replay/passthrough 三态
 *
 * 设计参考：
 * - kilocode `packages/http-recorder/src/recorder.ts`（resolveAutoMode / ReplayState）
 * - Python `codepilot/testing/vcr.py`（record/playback/none 三态）
 * - VCR.py 语义：record_mode="new_episodes"（录制新请求）/ record_mode="none"（仅回放）
 *
 * 用法：
 * ```ts
 * const recorder = createHttpRecorder({ mode: "auto", cassetteDir: "..." })
 * await recorder.start("my-cassette")     // 进入回放/录制
 * await fetch("https://example.test/echo") // 拦截
 * const log = await recorder.stop()        // 返回交互日志
 * ```
 */

import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

type FetchInput = Parameters<typeof globalThis.fetch>[0];
type FetchInit = NonNullable<Parameters<typeof globalThis.fetch>[1]>;

// ---------------------------------------------------------------------------
// 类型定义（与 recorded-tests.ts Cassette 一致）
// ---------------------------------------------------------------------------

export interface CassetteInteraction {
  readonly request: {
    readonly method: string;
    readonly url: string;
    readonly headers?: Record<string, string>;
    readonly body?: unknown;
  };
  readonly response: {
    readonly status: number;
    readonly headers?: Record<string, string>;
    readonly body?: unknown;
    readonly bodyEncoding?: 'text' | 'base64';
  };
}

export interface Cassette {
  readonly version?: number;
  readonly metadata?: {
    readonly provider?: string;
    readonly protocol?: string;
    readonly tags?: ReadonlyArray<string>;
    readonly recordedAt?: string;
  };
  readonly interactions: ReadonlyArray<CassetteInteraction>;
}

export type RecorderMode = 'record' | 'replay' | 'passthrough' | 'auto';

export interface RecorderOptions {
  /** 录制模式（auto 时根据 cassette 是否存在决定 record/replay，CI 环境强制 replay） */
  readonly mode?: RecorderMode;
  /** cassette 目录（默认 packages/core/test/fixtures/recordings/） */
  readonly cassetteDir?: string;
  /** 录制时过滤的请求头（不写入 cassette，默认 authorization/x-api-key） */
  readonly filterHeaders?: ReadonlyArray<string>;
  /**
   * strict 模式（T8.3 / #57 修复 vcrpy 语义偏差）：
   * - `false`（默认，向后兼容）：replay 未匹配时 console.warn + 回退真实 fetch
   * - `true`（对齐 vcrpy "none" 模式）：replay 未匹配时抛出 `CassetteMissMatchError`，
   *   拒绝回退真实 fetch，避免测试无意中调用真实网络
   *
   * 严格模式适用于 CI 或回归测试场景，确保所有 HTTP 交互均来自 cassette。
   */
  readonly strict?: boolean;
}

/**
 * Cassette 未匹配错误（strict 模式下抛出）。
 *
 * 对齐 Python vcrpy "none" record_mode 语义：replay 模式下未匹配时失败而非回退。
 */
export class CassetteMissMatchError extends Error {
  readonly method: string;
  readonly url: string;
  readonly cassetteName: string;
  constructor(method: string, url: string, cassetteName: string) {
    super(
      `[http-recorder] strict 模式：cassette "${cassetteName}" 未匹配 ${method} ${url}，` +
        `拒绝回退真实 fetch（对齐 vcrpy "none" 语义）。` +
        ` 请检查 cassette 是否完整或设置 strict=false 启用宽松回退。`,
    );
    this.name = 'CassetteMissMatchError';
    this.method = method;
    this.url = url;
    this.cassetteName = cassetteName;
  }
}

export interface RecordedInteraction {
  readonly method: string;
  readonly url: string;
  readonly status: number;
  readonly durationMs: number;
}

// ---------------------------------------------------------------------------
// 工具：URL 匹配（忽略查询参数顺序）
// ---------------------------------------------------------------------------

const normalizeUrl = (url: string): string => {
  try {
    const u = new URL(url);
    // 排序查询参数（保证 ?a=1&b=2 与 ?b=2&a=1 等价）
    const params = Array.from(u.searchParams.entries()).sort(([a], [c]) => a.localeCompare(c));
    const search = params
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
    return `${u.origin}${u.pathname}${search ? '?' + search : ''}`;
  } catch {
    return url;
  }
};

const isCI = (): boolean => {
  const v = process.env.CI;
  return v !== undefined && v !== '' && v !== 'false' && v !== '0';
};

// ---------------------------------------------------------------------------
// 默认 cassette 目录
// ---------------------------------------------------------------------------

const __dirname = nodePath.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_CASSETTE_DIR = nodePath.resolve(
  __dirname,
  '..',
  'test',
  'fixtures',
  'recordings',
);

// ---------------------------------------------------------------------------
// HTTP Recorder 实现
// ---------------------------------------------------------------------------

export interface HttpRecorder {
  readonly start: (cassetteName: string) => Promise<boolean>;
  readonly stop: () => Promise<ReadonlyArray<RecordedInteraction>>;
  readonly isActive: () => boolean;
  readonly getMode: () => RecorderMode;
}

const stripHeaders = (
  headers: Record<string, string> | undefined,
  filterList: ReadonlyArray<string>,
): Record<string, string> | undefined => {
  if (!headers) return undefined;
  const filtered: Record<string, string> = {};
  const lower = filterList.map((h) => h.toLowerCase());
  for (const [k, v] of Object.entries(headers)) {
    if (!lower.includes(k.toLowerCase())) filtered[k] = v;
  }
  return Object.keys(filtered).length ? filtered : undefined;
};

export const createHttpRecorder = (options: RecorderOptions = {}): HttpRecorder => {
  const cassetteDir = options.cassetteDir ?? DEFAULT_CASSETTE_DIR;
  const filterHeaders = options.filterHeaders ?? ['authorization', 'x-api-key'];
  const requestedMode = options.mode ?? 'auto';
  const strict = options.strict ?? false;

  let active = false;
  let currentMode: RecorderMode = requestedMode;
  let currentCassette: Cassette | null = null;
  let cassettePath: string | null = null;
  let currentCassetteName: string | null = null;
  let newInteractions: CassetteInteraction[] = [];
  let replayLog: RecordedInteraction[] = [];
  let originalFetch: typeof globalThis.fetch | null = null;

  const resolveCassettePath = (name: string): string => {
    const fileName = name.endsWith('.json') ? name : `${name}.json`;
    return nodePath.join(cassetteDir, fileName);
  };

  const resolveAutoMode = async (name: string): Promise<'record' | 'replay'> => {
    if (isCI()) return 'replay';
    const filePath = resolveCassettePath(name);
    try {
      await nodeFs.access(filePath);
      return 'replay';
    } catch {
      return 'record';
    }
  };

  const loadCassette = async (name: string): Promise<Cassette | null> => {
    const filePath = resolveCassettePath(name);
    try {
      const content = await nodeFs.readFile(filePath, 'utf-8');
      return JSON.parse(content) as Cassette;
    } catch {
      return null;
    }
  };

  const findReplayMatch = (
    interactions: ReadonlyArray<CassetteInteraction>,
    method: string,
    url: string,
    cursor: number,
  ): { interaction: CassetteInteraction; nextCursor: number } | null => {
    const normalizedUrl = normalizeUrl(url);
    // 严格匹配（method + url）
    for (let i = cursor; i < interactions.length; i++) {
      const it = interactions[i];
      if (
        it.request.method.toUpperCase() === method.toUpperCase() &&
        normalizeUrl(it.request.url) === normalizedUrl
      ) {
        return { interaction: it, nextCursor: i + 1 };
      }
    }
    // 退化匹配（仅 method + URL 前缀，处理查询参数差异）
    for (let i = cursor; i < interactions.length; i++) {
      const it = interactions[i];
      if (it.request.method.toUpperCase() === method.toUpperCase()) {
        const recorded = normalizeUrl(it.request.url).split('?')[0];
        const requested = normalizedUrl.split('?')[0];
        if (recorded === requested) return { interaction: it, nextCursor: i + 1 };
      }
    }
    return null;
  };

  const buildResponse = async (
    interaction: CassetteInteraction,
    originalInit: RequestInit | undefined,
  ): Promise<Response> => {
    const status = interaction.response.status || 200;
    const headers = new Headers(interaction.response.headers ?? {});
    const body = interaction.response.body;
    let bodyText = '';

    if (typeof body === 'string') {
      bodyText = body;
    } else if (body !== undefined && body !== null) {
      bodyText = JSON.stringify(body);
    }

    // 流式响应支持（SSE）：若 content-type 为 text/event-stream，构造 ReadableStream
    const contentType = headers.get('content-type') ?? '';
    if (contentType.includes('text/event-stream') && bodyText) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(bodyText));
          controller.close();
        },
      });
      return new Response(stream, { status, headers });
    }

    return new Response(bodyText, { status, headers });
  };

  const installInterceptor = (): void => {
    if (originalFetch !== null) return;
    originalFetch = globalThis.fetch;
    const replayCursor = { current: 0 };

    globalThis.fetch = (async (input: FetchInput | URL, init?: FetchInit) => {
      // passthrough 模式直接走原始 fetch
      if (currentMode === 'passthrough') {
        return originalFetch!.call(globalThis, input, init);
      }

      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (
        init?.method ??
        (typeof input !== 'string' && !(input instanceof URL) ? input.method : 'GET')
      ).toUpperCase();

      // replay 模式：从 cassette 查找匹配
      if (currentMode === 'replay' && currentCassette) {
        const start = Date.now();
        const match = findReplayMatch(
          currentCassette.interactions,
          method,
          url,
          replayCursor.current,
        );
        if (match) {
          replayCursor.current = match.nextCursor;
          const response = await buildResponse(match.interaction, init);
          replayLog.push({
            method,
            url,
            status: match.interaction.response.status,
            durationMs: Date.now() - start,
          });
          return response;
        }
        // 未匹配到：strict 模式抛错（对齐 vcrpy "none"），非 strict 回退真实 fetch（向后兼容）
        if (strict) {
          throw new CassetteMissMatchError(method, url, currentCassetteName ?? '(unknown)');
        }
        // 非 strict 模式：回退到真实 fetch（vcrpy "none" 模式不允许，但本实现宽松处理）
        console.warn(
          `[http-recorder] replay 未匹配 ${method} ${url}，回退到真实 fetch（strict=false）`,
        );
        const fallbackResp = await originalFetch!.call(globalThis, input, init);
        replayLog.push({
          method,
          url,
          status: fallbackResp.status,
          durationMs: Date.now() - start,
        });
        return fallbackResp;
      }

      // record 模式：调用真实 fetch 并记录
      if (currentMode === 'record') {
        const start = Date.now();
        try {
          const response = await originalFetch!.call(globalThis, input, init);
          const cloned = response.clone();
          const respHeaders: Record<string, string> = {};
          cloned.headers.forEach((v, k) => {
            respHeaders[k] = v;
          });
          const respBody = await cloned.text();

          const reqHeaders: Record<string, string> = {};
          if (init?.headers) {
            const h = new Headers(init.headers);
            h.forEach((v, k) => {
              reqHeaders[k] = v;
            });
          }

          newInteractions.push({
            request: {
              method,
              url,
              headers: stripHeaders(reqHeaders, filterHeaders),
              body: init?.body ? String(init.body) : undefined,
            },
            response: {
              status: response.status,
              headers: stripHeaders(respHeaders, filterHeaders),
              body: respBody,
              bodyEncoding: 'text',
            },
          });

          replayLog.push({
            method,
            url,
            status: response.status,
            durationMs: Date.now() - start,
          });
          return response;
        } catch (err) {
          const durationMs = Date.now() - start;
          replayLog.push({ method, url, status: 0, durationMs });
          throw err;
        }
      }

      // 兜底
      return originalFetch!.call(globalThis, input, init);
    }) as typeof globalThis.fetch;
  };

  const restoreInterceptor = (): void => {
    if (originalFetch !== null) {
      globalThis.fetch = originalFetch;
      originalFetch = null;
    }
  };

  const start = async (cassetteName: string): Promise<boolean> => {
    if (active) {
      console.warn(`[http-recorder] 已有 cassette 活动中（${cassettePath}），请先 stop()`);
      return false;
    }

    cassettePath = resolveCassettePath(cassetteName);
    currentCassetteName = cassetteName;
    currentMode = requestedMode;
    if (currentMode === 'auto') {
      currentMode = await resolveAutoMode(cassetteName);
    }

    if (currentMode === 'replay') {
      currentCassette = await loadCassette(cassetteName);
      if (!currentCassette) {
        if (strict) {
          // strict 模式下 cassette 不存在直接抛错（不降级 passthrough）
          throw new CassetteMissMatchError(
            '(load)',
            `(cassette ${cassetteName}.json 不存在)`,
            cassetteName,
          );
        }
        console.warn(`[http-recorder] cassette 不存在: ${cassettePath}，降级为 passthrough`);
        currentMode = 'passthrough';
      }
    } else if (currentMode === 'record') {
      await nodeFs.mkdir(cassetteDir, { recursive: true });
      currentCassette = null;
      newInteractions = [];
    }

    replayLog = [];
    installInterceptor();
    active = true;
    return true;
  };

  const stop = async (): Promise<ReadonlyArray<RecordedInteraction>> => {
    if (!active) return [];

    restoreInterceptor();

    if (currentMode === 'record' && cassettePath && newInteractions.length > 0) {
      const cassette: Cassette = {
        version: 1,
        metadata: {
          recordedAt: new Date().toISOString(),
        },
        interactions: newInteractions,
      };
      try {
        await nodeFs.writeFile(cassettePath, JSON.stringify(cassette, null, 2), 'utf-8');
      } catch (err) {
        console.warn(`[http-recorder] 写入 cassette 失败: ${cassettePath}`, err);
      }
    }

    const log = replayLog;
    active = false;
    currentCassette = null;
    cassettePath = null;
    currentCassetteName = null;
    newInteractions = [];
    replayLog = [];
    return log;
  };

  return {
    start,
    stop,
    isActive: () => active,
    getMode: () => currentMode,
  };
};

// ---------------------------------------------------------------------------
// 便捷：单次回放
// ---------------------------------------------------------------------------

export interface ReplayResult<T> {
  readonly result: T;
  readonly interactions: ReadonlyArray<RecordedInteraction>;
}

/**
 * 在 cassette 回放模式下运行异步函数。
 *
 * 用法：
 * ```ts
 * const { result, interactions } = await withReplay(
 *   "my-cassette",
 *   async () => await fetch("https://example.test").then(r => r.json()),
 * )
 * ```
 *
 * strict 模式（T8.3 / #57）：
 * ```ts
 * const { result } = await withReplay("my-cassette", async () => ..., {
 *   strict: true, // 未匹配时抛 CassetteMissMatchError 而非回退真实 fetch
 * })
 * ```
 */
export const withReplay = async <T>(
  cassetteName: string,
  fn: () => Promise<T>,
  options?: { readonly cassetteDir?: string; readonly strict?: boolean },
): Promise<ReplayResult<T>> => {
  const recorder = createHttpRecorder({
    mode: 'replay',
    cassetteDir: options?.cassetteDir,
    strict: options?.strict,
  });
  await recorder.start(cassetteName);
  try {
    const result = await fn();
    const interactions = await recorder.stop();
    return { result, interactions };
  } catch (err) {
    await recorder.stop();
    throw err;
  }
};

/**
 * 在录制模式下运行异步函数（用于生成新 cassette）。
 * 设置 RECORD=true 环境变量时启用，否则跳过。
 */
export const withRecord = async <T>(
  cassetteName: string,
  fn: () => Promise<T>,
  options?: { readonly cassetteDir?: string },
): Promise<ReplayResult<T>> => {
  const recordingEnabled = process.env.RECORD === 'true' || process.env.RECORD === '1';
  if (!recordingEnabled) {
    // 非录制模式：直接运行（不拦截）
    const result = await fn();
    return { result, interactions: [] };
  }
  const recorder = createHttpRecorder({
    mode: 'record',
    cassetteDir: options?.cassetteDir,
  });
  await recorder.start(cassetteName);
  try {
    const result = await fn();
    const interactions = await recorder.stop();
    return { result, interactions };
  } catch (err) {
    await recorder.stop();
    throw err;
  }
};

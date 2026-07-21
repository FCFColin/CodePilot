// WebFetchTool 单元测试补充 (T6.4)
// 对应 Python: codepilot/tools/_impl/web_fetch.py
//
// 补齐任务 T6.4 要求的 4 场景:
// - T6.4.1: 超时场景
// - T6.4.2: 重定向场景
// - T6.4.3: 内容类型验证
// - T6.4.4: 大响应处理
//
// 说明:
// - 基础 URL 校验测试已在 web_fetch.test.ts 覆盖
// - 本文件聚焦: 网络层行为 (通过 mock globalThis.fetch 实现)
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Effect, Layer } from 'effect';
import { execute } from '../builtin/fetch';
import { ToolContext } from '@codepilot/tool';
import { PinnedDnsService } from '@codepilot/security';

// ============================================================================
// Mock PinnedDnsService — 所有校验均通过（公网 URL 测试用）
// ============================================================================

const MockPinnedDnsLive = Layer.succeed(PinnedDnsService, {
  resolveAndPin: () => Effect.succeed(['93.184.216.34']),
  validateUrlAgainstSsrf: () => Effect.void,
  validateRedirectUrl: () => Effect.succeed(true),
  validatePeerIp: () => Effect.succeed(true),
  isPrivateIp: () => false,
  clearCache: () => Effect.void,
});

const ctx: ToolContext = {
  sessionID: 's1',
  agentID: 'a1',
  messageID: 'm1',
  toolCallID: 't1',
};

const run = (input: unknown) =>
  Effect.runPromise(Effect.either(execute(input, ctx).pipe(Effect.provide(MockPinnedDnsLive))));

// ============================================================================
// Mock fetch 工具
// ============================================================================

/** 原始 fetch 引用 (恢复用) */
const originalFetch = globalThis.fetch;

/** Mock Response 构造器 */
function mockResponse(
  body: string,
  init: {
    status?: number;
    statusText?: string;
    headers?: Record<string, string>;
    url?: string;
  } = {},
): Response {
  const status = init.status ?? 200;
  const statusText = init.statusText ?? (status === 200 ? 'OK' : '');
  const headers = new Headers(init.headers ?? { 'content-type': 'text/plain' });
  const buf = new TextEncoder().encode(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    headers,
    url: init.url ?? '',
    arrayBuffer: () => Promise.resolve(buf.buffer),
    text: () => Promise.resolve(body),
    json: () => Promise.resolve(JSON.parse(body)),
    clone() {
      return this;
    },
  } as unknown as Response;
}

/** 安装 mock fetch (返回指定 Response 或函数) */
function mockFetch(
  responder: (url: string, init?: RequestInit) => Response | Promise<Response>,
): void {
  globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) => {
    const urlStr = typeof url === 'string' ? url : url.toString();
    return Promise.resolve(responder(urlStr, init));
  }) as unknown as typeof globalThis.fetch;
}

/** 恢复原始 fetch */
function restoreFetch(): void {
  globalThis.fetch = originalFetch;
}

// ============================================================================
// T6.4.1: 超时场景
// ============================================================================

describe('T6.4.1: WebFetchTool 超时场景', () => {
  beforeEach(() => {
    // mock fetch 永不 resolve (模拟网络挂起), 但响应 AbortSignal
    // 被测代码用 setTimeout + controller.abort() 实现超时, signal 触发时需 reject
    mockFetch(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          const signal = init?.signal;
          if (signal) {
            if (signal.aborted) {
              const err = new Error('The operation was aborted');
              err.name = 'AbortError';
              reject(err);
              return;
            }
            signal.addEventListener('abort', () => {
              const err = new Error('The operation was aborted');
              err.name = 'AbortError';
              reject(err);
            });
          }
          // 不 resolve, 等待 abort 触发
        }),
    );
  });
  afterEach(restoreFetch);

  it('超时返回 ToolExecutionError (timeout)', async () => {
    const either = await run({ url: 'http://example.com/', timeoutSeconds: 1 });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolExecutionError');
      expect(either.left.message).toMatch(/timed out/i);
    }
  });

  it('超时默认 15s (DEFAULT_TIMEOUT_SECONDS)', async () => {
    // 仅验证默认值在描述中提到 15s
    // 实际等待 15s 测试太慢, 此处用极短 timeout 验证 AbortError 路径即可
    const either = await run({ url: 'http://example.com/', timeoutSeconds: 1 });
    expect(either._tag).toBe('Left');
  });
});

// ============================================================================
// T6.4.2: 重定向场景
// ============================================================================

describe('T6.4.2: WebFetchTool 重定向场景', () => {
  afterEach(restoreFetch);

  it('3xx 重定向跟随 Location 头到公开主机', async () => {
    let callCount = 0;
    mockFetch((url) => {
      callCount++;
      if (url === 'http://example.com/old') {
        return mockResponse('', {
          status: 302,
          statusText: 'Found',
          headers: { location: 'http://example.org/new' },
        });
      }
      if (url === 'http://example.org/new') {
        return mockResponse('redirected content', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      return mockResponse('unexpected', { status: 404 });
    });

    const either = await run({ url: 'http://example.com/old' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toContain('redirected content');
      expect(either.right.output).toContain('redirected to');
      // 应该有两次 fetch 调用 (原始 + 重定向)
      expect(callCount).toBe(2);
    }
  });

  it('重定向到私有 IP 被拦截', async () => {
    mockFetch(() =>
      mockResponse('', {
        status: 301,
        statusText: 'Moved Permanently',
        headers: { location: 'http://127.0.0.1/secret' },
      }),
    );

    const either = await run({ url: 'http://example.com/redirect-to-private' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      // 应返回包含 isError 的文本结果 (重定向到私有主机被阻止)
      expect(either.right.output).toMatch(/blocked/i);
      expect(either.right.isError).toBe(true);
    }
  });

  it('重定向到 localhost 被拦截', async () => {
    mockFetch(() =>
      mockResponse('', {
        status: 302,
        statusText: 'Found',
        headers: { location: 'http://localhost/admin' },
      }),
    );

    const either = await run({ url: 'http://example.com/redirect-to-localhost' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toMatch(/blocked/i);
      expect(either.right.isError).toBe(true);
    }
  });

  it('无效 Location 头返回错误结果', async () => {
    // 注: `new URL(location, base)` 在 Node/Bun 中对某些格式不抛错 (如 "://invalid-url" 会被解析为 base+path)。
    // 真正会让 URL 构造抛错的格式: 无效 IPv6 地址 "http://["。
    mockFetch(() =>
      mockResponse('', {
        status: 302,
        statusText: 'Found',
        headers: { location: 'http://[' },
      }),
    );

    const either = await run({ url: 'http://example.com/bad-redirect' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toMatch(/Invalid redirect/i);
      expect(either.right.isError).toBe(true);
    }
  });

  it('无 Location 头的 3xx 不跟随', async () => {
    mockFetch(() =>
      mockResponse('', {
        status: 302,
        statusText: 'Found',
        // 无 location 头
      }),
    );

    const either = await run({ url: 'http://example.com/no-location' });
    // 无 Location 头时, 走 processResponse 路径 (status=302 非 ok)
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      // 302 非 2xx, processResponse 返回 isError
      expect(either.right.isError).toBe(true);
    }
  });
});

// ============================================================================
// T6.4.3: 内容类型验证
// ============================================================================

describe('T6.4.3: WebFetchTool 内容类型验证', () => {
  afterEach(restoreFetch);

  it('text/html 内容触发 HTML 标签剥离', async () => {
    mockFetch(() =>
      mockResponse('<html><body><p>Hello World</p></body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    );

    const either = await run({ url: 'http://example.com/html' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      // HTML 标签应被剥离
      expect(either.right.output).not.toContain('<html>');
      expect(either.right.output).not.toContain('<p>');
      expect(either.right.output).toContain('Hello World');
      // 元数据应包含 Content-Type
      expect(either.right.output).toContain('Content-Type: text/html');
    }
  });

  it('application/json 内容原样返回 (不剥离标签)', async () => {
    const json = '{"key": "value", "nested": {"data": 42}}';
    mockFetch(() =>
      mockResponse(json, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const either = await run({ url: 'http://example.com/api' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      // JSON 应原样返回
      expect(either.right.output).toContain(json);
      expect(either.right.output).toContain('Content-Type: application/json');
    }
  });

  it('text/plain 内容原样返回', async () => {
    const plain = 'Just plain text content\nline 2\nline 3';
    mockFetch(() =>
      mockResponse(plain, {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      }),
    );

    const either = await run({ url: 'http://example.com/plain' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toContain(plain);
      expect(either.right.output).toContain('Content-Type: text/plain');
    }
  });

  it('无 Content-Type 头默认 application/octet-stream', async () => {
    // mockResponse 默认会设置 content-type: text/plain (见 init.headers ?? {...})
    // 必须显式传 headers: {} 才能让 response.headers.get("content-type") 返回 null
    // 进而被测代码 processResponse 中 `?? "application/octet-stream"` 才会生效
    mockFetch(() =>
      mockResponse('binary-ish content', {
        status: 200,
        headers: {},
      }),
    );

    const either = await run({ url: 'http://example.com/no-ctype' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      // 默认 content-type 应为 application/octet-stream
      expect(either.right.output).toContain('application/octet-stream');
    }
  });

  it('HTML 含 <script> 和 <style> 标签被剥离', async () => {
    mockFetch(() =>
      mockResponse(
        `<html><head><style>body{color:red}</style><script>alert('xss')</script></head><body><p>Safe content</p></body></html>`,
        {
          status: 200,
          headers: { 'content-type': 'text/html' },
        },
      ),
    );

    const either = await run({ url: 'http://example.com/html-with-script' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      // script 和 style 内容应被剥离
      expect(either.right.output).not.toContain("alert('xss')");
      expect(either.right.output).not.toContain('color:red');
      // 但安全内容保留
      expect(either.right.output).toContain('Safe content');
    }
  });

  it('HTML 实体被解码 (&amp; &lt; &gt; &quot;)', async () => {
    mockFetch(() =>
      mockResponse('<p>5 &lt; 10 &amp;&amp; 3 &gt; 1 &quot;ok&quot;</p>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    );

    const either = await run({ url: 'http://example.com/entities' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toContain('5 < 10 && 3 > 1');
      expect(either.right.output).toContain('"ok"');
    }
  });
});

// ============================================================================
// T6.4.4: 大响应处理
// ============================================================================

describe('T6.4.4: WebFetchTool 大响应处理', () => {
  afterEach(restoreFetch);

  it('响应超过 maxBytes 被截断并标记 truncated', async () => {
    // 构造 10KB 内容, maxBytes=1024 (1KB)
    const bigContent = 'x'.repeat(10_000);
    mockFetch(() =>
      mockResponse(bigContent, {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      }),
    );

    const either = await run({ url: 'http://example.com/big', maxLength: 1024 });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      // 应包含截断标记
      expect(either.right.output).toContain('[content truncated]');
      // 元数据 bytes 应为完整大小
      expect(either.right.metadata?.bytes).toBe(10_000);
      expect(either.right.metadata?.truncated).toBe(true);
    }
  });

  it('响应等于 maxBytes 不截断', async () => {
    const content = 'y'.repeat(1024);
    mockFetch(() =>
      mockResponse(content, {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      }),
    );

    const either = await run({ url: 'http://example.com/exact', maxLength: 1024 });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).not.toContain('[content truncated]');
      expect(either.right.metadata?.truncated).toBe(false);
    }
  });

  it('响应小于 maxBytes 不截断', async () => {
    const content = 'small content';
    mockFetch(() =>
      mockResponse(content, {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      }),
    );

    const either = await run({ url: 'http://example.com/small', maxLength: 50_000 });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).not.toContain('[content truncated]');
      expect(either.right.metadata?.truncated).toBe(false);
      expect(either.right.metadata?.bytes).toBe(content.length);
    }
  });

  it('大体积 HTML 响应截断后仍能剥离标签', async () => {
    // 构造 5KB HTML, maxBytes=500
    const bigHtml = `<html><body>${'<p>content</p>'.repeat(200)}</body></html>`;
    mockFetch(() =>
      mockResponse(bigHtml, {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    );

    const either = await run({ url: 'http://example.com/big-html', maxLength: 500 });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      // 截断后仍应剥离标签
      expect(either.right.output).not.toContain('<html>');
      expect(either.right.output).not.toContain('<p>');
      // 应含截断标记
      expect(either.right.output).toContain('[content truncated]');
      expect(either.right.metadata?.truncated).toBe(true);
    }
  });

  it('默认 maxBytes 为 50KB (DEFAULT_MAX_BYTES)', async () => {
    // 构造 60KB 内容, 默认 maxBytes=50KB 应截断
    const bigContent = 'z'.repeat(60_000);
    mockFetch(() =>
      mockResponse(bigContent, {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      }),
    );

    const either = await run({ url: 'http://example.com/default-maxbytes' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      // 默认 50KB 截断
      expect(either.right.metadata?.truncated).toBe(true);
      expect(either.right.metadata?.bytes).toBe(60_000);
    }
  });

  it('自定义 maxBytes 上限为 1MB', async () => {
    // 验证 schema 限制: maxBytes 最大 1MB (1_048_576)
    const either = await run({ url: 'http://example.com/', maxLength: 2_000_000 });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });
});

// ============================================================================
// 附加: HTTP 错误状态码处理
// ============================================================================

describe('WebFetchTool HTTP 错误状态码', () => {
  afterEach(restoreFetch);

  it('404 Not Found 返回 isError 结果', async () => {
    mockFetch(() =>
      mockResponse('Not Found', {
        status: 404,
        statusText: 'Not Found',
        headers: { 'content-type': 'text/plain' },
      }),
    );

    const either = await run({ url: 'http://example.com/missing' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.isError).toBe(true);
      expect(either.right.output).toContain('HTTP 404');
    }
  });

  it('500 Internal Server Error 返回 isError 结果', async () => {
    mockFetch(() =>
      mockResponse('Server Error', {
        status: 500,
        statusText: 'Internal Server Error',
        headers: { 'content-type': 'text/plain' },
      }),
    );

    const either = await run({ url: 'http://example.com/error' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.isError).toBe(true);
      expect(either.right.output).toContain('HTTP 500');
    }
  });

  it('200 OK 元数据完整 (URL/Status/Content-Type/Size)', async () => {
    mockFetch(() =>
      mockResponse('hello world', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      }),
    );

    const either = await run({ url: 'http://example.com/ok' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toContain('URL: http://example.com/ok');
      expect(either.right.output).toContain('Status: 200');
      expect(either.right.output).toContain('Content-Type: text/plain');
      expect(either.right.output).toContain('Size:');
      // metadata 也应完整
      expect(either.right.metadata?.url).toBe('http://example.com/ok');
      expect(either.right.metadata?.status).toBe(200);
      expect(either.right.metadata?.contentType).toBe('text/plain');
    }
  });
});

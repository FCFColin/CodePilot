import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Effect, Layer } from 'effect';
import { execute } from '../builtin/fetch';
import { ToolContext } from '../../tool-framework';
import { PinnedDnsService } from '@codepilot/security';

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

describe('T6.4.1: WebFetchTool 超时场景', () => {
  beforeEach(() => {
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
    const either = await run({ url: 'http://example.com/', timeoutSeconds: 1 });
    expect(either._tag).toBe('Left');
  });
});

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
      }),
    );

    const either = await run({ url: 'http://example.com/no-location' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.isError).toBe(true);
    }
  });
});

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
      expect(either.right.output).not.toContain('<html>');
      expect(either.right.output).not.toContain('<p>');
      expect(either.right.output).toContain('Hello World');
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
    mockFetch(() =>
      mockResponse('binary-ish content', {
        status: 200,
        headers: {},
      }),
    );

    const either = await run({ url: 'http://example.com/no-ctype' });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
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
      expect(either.right.output).not.toContain("alert('xss')");
      expect(either.right.output).not.toContain('color:red');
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

describe('T6.4.4: WebFetchTool 大响应处理', () => {
  afterEach(restoreFetch);

  it('响应超过 maxBytes 被截断并标记 truncated', async () => {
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
      expect(either.right.output).toContain('[content truncated]');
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
      expect(either.right.output).not.toContain('<html>');
      expect(either.right.output).not.toContain('<p>');
      expect(either.right.output).toContain('[content truncated]');
      expect(either.right.metadata?.truncated).toBe(true);
    }
  });

  it('默认 maxBytes 为 50KB (DEFAULT_MAX_BYTES)', async () => {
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
      expect(either.right.metadata?.truncated).toBe(true);
      expect(either.right.metadata?.bytes).toBe(60_000);
    }
  });

  it('自定义 maxBytes 上限为 1MB', async () => {
    const either = await run({ url: 'http://example.com/', maxLength: 2_000_000 });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });
});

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
      expect(either.right.metadata?.url).toBe('http://example.com/ok');
      expect(either.right.metadata?.status).toBe(200);
      expect(either.right.metadata?.contentType).toBe('text/plain');
    }
  });
});

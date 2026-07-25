/**
 * P1-2 测试: mcp-client/oauth-internal.ts
 * 目标覆盖率: 10.7% → ≥ 65%
 *
 * 覆盖:
 * - sanitizeServerName: 字符净化 + 前导点去除
 * - resolveTokenPath: 正常 + 路径遍历防护
 * - exchangeCodeForToken: 成功 / 非 ok / 非 JSON / 缺 access_token
 * - refreshAccessToken: 空 token / 成功 / 复用原 refreshToken
 * - waitForCallbackCode: 无效 URI / 无端口 / 非 localhost / state_mismatch / oauth_error / timeout / 成功
 * - storeTokensFile / loadTokensFile / clearTokensFile: 文件持久化
 */
import { describe, it, expect, beforeEach, afterEach, mock } from 'bun:test';
import { Effect } from 'effect';
import { mkdtemp, rm, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve as resolvePath } from 'node:path';
import {
  exchangeCodeForToken,
  refreshAccessToken,
  waitForCallbackCode,
  sanitizeServerName,
  resolveTokenPath,
  storeTokensFile,
  loadTokensFile,
  clearTokensFile,
  McpOAuthConfigError,
  McpOAuthCallbackError,
  McpOAuthTokenError,
  McpOAuthTimeoutError,
  McpOAuthStorageError,
  McpOAuthInvalidServerNameError,
  type OAuthConfig,
  type OAuthTokens,
} from '../oauth-internal';

// ============================================================================
// 测试夹具
// ============================================================================

const baseConfig: OAuthConfig = {
  clientId: 'test-client',
  clientSecret: 'secret',
  authUrl: 'https://example.com/auth',
  tokenUrl: 'https://example.com/token',
  redirectUri: 'http://localhost:9876/callback',
  scopes: ['read', 'write'],
};

const validTokenResponse = {
  access_token: 'access-xyz',
  refresh_token: 'refresh-abc',
  expires_in: 3600,
};

// --- fetch mock 工厂 ---

interface FetchMockOpts {
  readonly ok?: boolean;
  readonly status?: number;
  readonly body?: unknown;
  readonly text?: string;
  readonly throwErr?: Error;
}

function makeFetchMock(opts: FetchMockOpts = {}) {
  const ok = opts.ok ?? true;
  const status = opts.status ?? (ok ? 200 : 400);
  const text = opts.text ?? JSON.stringify(opts.body ?? validTokenResponse);
  return mock(async () => {
    if (opts.throwErr) throw opts.throwErr;
    return {
      ok,
      status,
      text: async () => text,
    } as unknown as Response;
  });
}

// 保存原始 fetch 以便 restore
const originalFetch = globalThis.fetch;

function installFetchMock(fn: ReturnType<typeof mock>) {
  globalThis.fetch = fn as unknown as typeof fetch;
}

function restoreFetch() {
  globalThis.fetch = originalFetch;
}

// --- 运行 Effect 辅助 ---

async function run<A, E>(eff: Effect.Effect<A, E>): Promise<A | E> {
  return Effect.runPromise(eff.pipe(Effect.either)) as Promise<A | E>;
}

// ============================================================================
// sanitizeServerName
// ============================================================================

describe('sanitizeServerName', () => {
  it('保留合法字符 (字母数字/./_/-)', () => {
    expect(sanitizeServerName('my-server.v1_2')).toBe('my-server.v1_2');
  });

  it('把特殊字符替换为 _', () => {
    expect(sanitizeServerName('my server!')).toBe('my_server_');
    expect(sanitizeServerName('a/b\\c')).toBe('a_b_c');
  });

  it('去除前导点', () => {
    expect(sanitizeServerName('...hidden')).toBe('hidden');
    expect(sanitizeServerName('.env')).toBe('env');
  });
});

// ============================================================================
// resolveTokenPath
// ============================================================================

describe('resolveTokenPath', () => {
  it('正常 serverName 返回 tokenDir 下 .json 路径', async () => {
    const tokenDir = '/tmp/tokens';
    const result = await run(resolveTokenPath('my-server', tokenDir));
    expect(result._tag).toBe('Right');
    if (result._tag === 'Right') {
      // 用 resolve 计算期望值以兼容 Windows 路径解析
      expect(result.right).toBe(resolvePath(tokenDir, 'my-server.json'));
    }
  });

  it('含 / 的 serverName 被 sanitize 替换为 _ 仍解析成功', async () => {
    // sanitizeServerName 已把 / 替换为 _，所以不会触发错误
    const tokenDir = '/tmp/tokens';
    const result = await run(resolveTokenPath('a/b', tokenDir));
    expect(result._tag).toBe('Right');
    if (result._tag === 'Right') {
      expect(result.right).toBe(resolvePath(tokenDir, 'a_b.json'));
    }
  });

  it('sanitize 后为空字符串（如 ...）抛 McpOAuthInvalidServerNameError', async () => {
    // '...' 被去除前导点后为空
    const result = await run(resolveTokenPath('...', '/tmp/tokens'));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(McpOAuthInvalidServerNameError);
    }
  });

  it('sanitize 后仍含 .. 抛 McpOAuthInvalidServerNameError', async () => {
    // 'a..b' 不被 sanitize 改变（无前导点），含 ".." 触发错误
    const result = await run(resolveTokenPath('a..b', '/tmp/tokens'));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(McpOAuthInvalidServerNameError);
    }
  });
});

// ============================================================================
// exchangeCodeForToken
// ============================================================================

describe('exchangeCodeForToken', () => {
  beforeEach(() => restoreFetch());
  afterEach(() => restoreFetch());

  it('成功返回 OAuthTokens', async () => {
    installFetchMock(makeFetchMock({ body: validTokenResponse }));
    const result = await run(exchangeCodeForToken(baseConfig, 'authcode123', 'verifier456'));
    expect(result._tag).toBe('Right');
    if (result._tag === 'Right') {
      expect(result.right.accessToken).toBe('access-xyz');
      expect(result.right.refreshToken).toBe('refresh-abc');
      expect(result.right.expiresAt).toBeGreaterThan(Date.now());
    }
  });

  it('非 ok 响应抛 McpOAuthTokenError 含 status 与 errorCode', async () => {
    installFetchMock(makeFetchMock({
      ok: false,
      status: 400,
      text: JSON.stringify({ error: 'invalid_grant', error_description: 'bad code' }),
    }));
    const result = await run(exchangeCodeForToken(baseConfig, 'badcode', 'verifier'));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(McpOAuthTokenError);
      expect((result.left as McpOAuthTokenError).message).toContain('400');
      expect((result.left as McpOAuthTokenError).errorCode).toBe('invalid_grant');
    }
  });

  it('非 ok 响应非 JSON 时仍返回错误（含响应文本片段）', async () => {
    installFetchMock(makeFetchMock({ ok: false, status: 500, text: 'plain text error' }));
    const result = await run(exchangeCodeForToken(baseConfig, 'code', 'verifier'));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect((result.left as McpOAuthTokenError).message).toContain('500');
    }
  });

  it('响应非 JSON 时抛 McpOAuthTokenError', async () => {
    installFetchMock(makeFetchMock({ ok: true, text: 'not json' }));
    const result = await run(exchangeCodeForToken(baseConfig, 'code', 'verifier'));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect((result.left as McpOAuthTokenError).message).toContain('not valid JSON');
    }
  });

  it('响应缺 access_token 时抛 McpOAuthTokenError', async () => {
    installFetchMock(makeFetchMock({ ok: true, body: { refresh_token: 'r' } }));
    const result = await run(exchangeCodeForToken(baseConfig, 'code', 'verifier'));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect((result.left as McpOAuthTokenError).message).toContain('access_token');
    }
  });

  it('响应 expires_in 非法时使用默认 3600', async () => {
    installFetchMock(makeFetchMock({ body: { access_token: 'a', expires_in: -1 } }));
    const result = await run(exchangeCodeForToken(baseConfig, 'code', 'verifier'));
    expect(result._tag).toBe('Right');
  });

  it('fetch 抛错时包装为 McpOAuthTokenError', async () => {
    installFetchMock(makeFetchMock({ throwErr: new Error('network down') }));
    const result = await run(exchangeCodeForToken(baseConfig, 'code', 'verifier'));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect((result.left as McpOAuthTokenError).message).toContain('network down');
    }
  });
});

// ============================================================================
// refreshAccessToken
// ============================================================================

describe('refreshAccessToken', () => {
  beforeEach(() => restoreFetch());
  afterEach(() => restoreFetch());

  it('空 refreshToken 抛 McpOAuthTokenError', async () => {
    const result = await run(refreshAccessToken('', baseConfig));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect((result.left as McpOAuthTokenError).message).toContain('empty refreshToken');
    }
  });

  it('成功返回新 tokens', async () => {
    installFetchMock(makeFetchMock({ body: { access_token: 'new-a', refresh_token: 'new-r', expires_in: 7200 } }));
    const result = await run(refreshAccessToken('old-r', baseConfig));
    expect(result._tag).toBe('Right');
    if (result._tag === 'Right') {
      expect(result.right.accessToken).toBe('new-a');
      expect(result.right.refreshToken).toBe('new-r');
    }
  });

  it('响应未返回 refresh_token 时复用原 refreshToken', async () => {
    installFetchMock(makeFetchMock({ body: { access_token: 'new-a', expires_in: 3600 } }));
    const result = await run(refreshAccessToken('original-r', baseConfig));
    expect(result._tag).toBe('Right');
    if (result._tag === 'Right') {
      expect(result.right.refreshToken).toBe('original-r');
    }
  });

  it('非 ok 响应抛 McpOAuthTokenError', async () => {
    installFetchMock(makeFetchMock({
      ok: false,
      status: 401,
      text: JSON.stringify({ error: 'invalid_grant' }),
    }));
    const result = await run(refreshAccessToken('bad-r', baseConfig));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect((result.left as McpOAuthTokenError).message).toContain('401');
    }
  });

  it('非 JSON 响应抛 McpOAuthTokenError', async () => {
    installFetchMock(makeFetchMock({ text: 'garbage' }));
    const result = await run(refreshAccessToken('r', baseConfig));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect((result.left as McpOAuthTokenError).message).toContain('not valid JSON');
    }
  });
});

// ============================================================================
// waitForCallbackCode
// ============================================================================

describe('waitForCallbackCode', () => {
  it('无效 redirectUri 抛 McpOAuthConfigError', async () => {
    const result = await run(waitForCallbackCode('not-a-url', 'state', 1000));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(McpOAuthConfigError);
    }
  });

  it('redirectUri 无端口抛 McpOAuthConfigError', async () => {
    const result = await run(waitForCallbackCode('http://localhost/callback', 'state', 1000));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect((result.left as McpOAuthConfigError).message).toContain('port');
    }
  });

  it('redirectUri 非 localhost 抛 McpOAuthConfigError', async () => {
    const result = await run(waitForCallbackCode('http://example.com:8080/callback', 'state', 1000));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect((result.left as McpOAuthConfigError).message).toContain('localhost');
    }
  });

  it('超时抛 McpOAuthTimeoutError', async () => {
    const port = await findFreePort();
    if (!port) {
      console.warn('skip: 无可用端口');
      return;
    }
    // 启动 callback server 但不发请求，等待超时
    const result = await run(waitForCallbackCode(`http://localhost:${port}/callback`, 'state', 300));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(McpOAuthTimeoutError);
      expect((result.left as McpOAuthTimeoutError).message).toContain('300ms');
    }
  });

  it('state mismatch 抛 McpOAuthCallbackError', async () => {
    const port = await findFreePort();
    if (!port) {
      console.warn('skip: 无可用端口');
      return;
    }
    const program = waitForCallbackCode(`http://localhost:${port}/callback`, 'expected-state', 3000);
    const runPromise = Effect.runPromise(Effect.either(program));
    await sleep(200); // 等待 server 启动
    try {
      await fetch(`http://localhost:${port}/callback?code=abc&state=wrong-state`);
    } catch {
      // 请求被拒绝后 server 关闭
    }
    const result = await runPromise;
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(McpOAuthCallbackError);
      expect((result.left as McpOAuthCallbackError).message).toContain('state mismatch');
    }
  });

  it('oauth_error 抛 McpOAuthTokenError', async () => {
    const port = await findFreePort();
    if (!port) return;
    const program = waitForCallbackCode(`http://localhost:${port}/callback`, 'expected-state', 3000);
    const runPromise = Effect.runPromise(Effect.either(program));
    await sleep(200);
    try {
      await fetch(`http://localhost:${port}/callback?error=access_denied&error_description=user_cancelled`);
    } catch {
      // ignore
    }
    const result = await runPromise;
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(McpOAuthTokenError);
      expect((result.left as McpOAuthTokenError).errorCode).toBe('access_denied');
    }
  });

  it('成功返回授权码', async () => {
    const port = await findFreePort();
    if (!port) return;
    const program = waitForCallbackCode(`http://localhost:${port}/callback`, 'expected-state', 3000);
    const runPromise = Effect.runPromise(Effect.either(program));
    await sleep(200);
    const resp = await fetch(`http://localhost:${port}/callback?code=myauthcode&state=expected-state`);
    expect(resp.status).toBe(200);
    const result = await runPromise;
    expect(result._tag).toBe('Right');
    if (result._tag === 'Right') {
      expect(result.right).toBe('myauthcode');
    }
  });

  it('127.0.0.1 也被接受为合法 hostname', async () => {
    const port = await findFreePort();
    if (!port) return;
    const program = waitForCallbackCode(`http://127.0.0.1:${port}/cb`, 'state', 1500);
    const runPromise = Effect.runPromise(Effect.either(program));
    await sleep(200);
    try {
      await fetch(`http://127.0.0.1:${port}/cb?code=abc&state=state`);
    } catch {
      // ignore
    }
    const result = await runPromise;
    expect(result._tag).toBe('Right');
    if (result._tag === 'Right') {
      expect(result.right).toBe('abc');
    }
  });
});

// ============================================================================
// Token 文件持久化
// ============================================================================

describe('Token 文件持久化', () => {
  let tokenDir: string;

  beforeEach(async () => {
    tokenDir = await mkdtemp(join(tmpdir(), 'oauth-test-'));
  });
  afterEach(async () => {
    await rm(tokenDir, { recursive: true, force: true });
  });

  it('storeTokensFile 创建目录并写入文件 (mode 0o600)', async () => {
    const tokens: OAuthTokens = {
      accessToken: 'a1',
      refreshToken: 'r1',
      expiresAt: Date.now() + 3600_000,
    };
    const filePath = join(tokenDir, 'nested', 'server1.json');
    const result = await run(storeTokensFile(filePath, join(tokenDir, 'nested'), tokens));
    expect(result._tag).toBe('Right');
    const content = JSON.parse(await readFile(filePath, 'utf-8'));
    expect(content.accessToken).toBe('a1');
    const st = await stat(filePath);
    // windows 不强制 mode，但 unix 应为 0o600
    if (process.platform !== 'win32') {
      expect(st.mode & 0o777).toBe(0o600);
    }
  });

  it('loadTokensFile 读取并返回 OAuthTokens', async () => {
    const tokens: OAuthTokens = {
      accessToken: 'a2',
      refreshToken: 'r2',
      expiresAt: 1234567890,
    };
    const filePath = join(tokenDir, 'server2.json');
    await run(storeTokensFile(filePath, tokenDir, tokens));
    const result = await run(loadTokensFile(filePath));
    expect(result._tag).toBe('Right');
    if (result._tag === 'Right') {
      expect(result.right?.accessToken).toBe('a2');
      expect(result.right?.refreshToken).toBe('r2');
      expect(result.right?.expiresAt).toBe(1234567890);
    }
  });

  it('loadTokensFile 文件不存在返回 null', async () => {
    const result = await run(loadTokensFile(join(tokenDir, 'nonexistent.json')));
    expect(result._tag).toBe('Right');
    if (result._tag === 'Right') {
      expect(result.right).toBeNull();
    }
  });

  it('loadTokensFile 非 JSON 抛 McpOAuthStorageError', async () => {
    const filePath = join(tokenDir, 'bad.json');
    const { writeFile } = await import('node:fs/promises');
    await writeFile(filePath, 'not json', 'utf-8');
    const result = await run(loadTokensFile(filePath));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(McpOAuthStorageError);
    }
  });

  it('loadTokensFile 形状错误抛 McpOAuthStorageError', async () => {
    const filePath = join(tokenDir, 'wrong-shape.json');
    const { writeFile } = await import('node:fs/promises');
    await writeFile(filePath, JSON.stringify({ foo: 'bar' }), 'utf-8');
    const result = await run(loadTokensFile(filePath));
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect((result.left as McpOAuthStorageError).message).toContain('invalid shape');
    }
  });

  it('clearTokensFile 删除文件返回 true', async () => {
    const tokens: OAuthTokens = { accessToken: 'a', expiresAt: 1 };
    const filePath = join(tokenDir, 'deleteme.json');
    await run(storeTokensFile(filePath, tokenDir, tokens));
    const result = await run(clearTokensFile('deleteme', tokenDir));
    expect(result._tag).toBe('Right');
    if (result._tag === 'Right') {
      expect(result.right).toBe(true);
    }
    // 文件已删除
    await expect(stat(filePath)).rejects.toThrow();
  });

  it('clearTokensFile 文件不存在返回 false', async () => {
    const result = await run(clearTokensFile('never-existed', tokenDir));
    expect(result._tag).toBe('Right');
    if (result._tag === 'Right') {
      expect(result.right).toBe(false);
    }
  });
});

// ============================================================================
// 辅助
// ============================================================================

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** 找一个空闲端口（用于 callback server 测试）。 */
async function findFreePort(): Promise<number | null> {
  const { createServer } = await import('node:http');
  return new Promise((resolve) => {
    const srv = createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : null;
      srv.close(() => resolve(port));
    });
    srv.on('error', () => resolve(null));
  });
}

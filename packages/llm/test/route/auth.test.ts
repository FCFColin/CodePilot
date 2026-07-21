// packages/llm/test/route/auth.test.ts
// Task 4.6 批次 2：V2 Route Auth 测试 — oauthAuth
//
// 验证点：
// - oauthAuth（完整实现）：
//   1. type === "oauth"
//   2. apply 通过 fetch 向 tokenEndpoint 发送 POST（client_credentials 流）
//   3. 请求体含 grant_type / client_id / client_secret / scope（如提供）
//   4. apply 注入 Authorization: Bearer <token> 头
//   5. token 缓存：连续调用不重复 fetch
//   6. token 过期后重新 fetch
//   7. fetch 抛错 → RouteAuthError
//   8. 响应缺少 access_token → RouteAuthError

import { describe, it, expect, beforeEach, afterEach, mock } from 'bun:test';
import { Effect } from 'effect';
import { oauthAuth, RouteAuthError } from '../../src/route/auth';

// ============================================================================
// oauthAuth 测试（完整实现）
// ============================================================================

describe('oauthAuth (完整实现)', () => {
  let originalFetch: typeof globalThis.fetch;
  let fetchMock: ReturnType<typeof mock>;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    fetchMock = mock(async (_input: unknown, _init?: unknown) => {
      return new Response(
        JSON.stringify({
          access_token: 'test-token-123',
          token_type: 'Bearer',
          expires_in: 3600,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("type === 'oauth'", () => {
    const auth = oauthAuth({
      tokenEndpoint: 'https://example.com/oauth/token',
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });
    expect(auth.type).toBe('oauth');
  });

  it('apply 通过 fetch 向 tokenEndpoint 发送 POST 请求', async () => {
    const auth = oauthAuth({
      tokenEndpoint: 'https://example.com/oauth/token',
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });
    await Effect.runPromise(auth.apply({}));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0];
    expect(call[0]).toBe('https://example.com/oauth/token');
    const init = call[1] as RequestInit;
    expect(init.method).toBe('POST');
  });

  it('请求体含 grant_type=client_credentials + client_id + client_secret', async () => {
    const auth = oauthAuth({
      tokenEndpoint: 'https://example.com/oauth/token',
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });
    await Effect.runPromise(auth.apply({}));

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    const body = String(init.body);
    expect(body).toContain('grant_type=client_credentials');
    expect(body).toContain('client_id=client-id');
    expect(body).toContain('client_secret=client-secret');
  });

  it('请求体含 scope（当 scope 提供时）', async () => {
    const auth = oauthAuth({
      tokenEndpoint: 'https://example.com/oauth/token',
      clientId: 'client-id',
      clientSecret: 'client-secret',
      scope: 'read:models',
    });
    await Effect.runPromise(auth.apply({}));

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    const body = String(init.body);
    expect(body).toContain('scope=read%3Amodels');
  });

  it('请求 Content-Type 为 application/x-www-form-urlencoded', async () => {
    const auth = oauthAuth({
      tokenEndpoint: 'https://example.com/oauth/token',
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });
    await Effect.runPromise(auth.apply({}));

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/x-www-form-urlencoded');
  });

  it('apply 注入 Authorization: Bearer <token> 头', async () => {
    const auth = oauthAuth({
      tokenEndpoint: 'https://example.com/oauth/token',
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });
    const headers = await Effect.runPromise(auth.apply({ 'Content-Type': 'application/json' }));
    expect(headers['Authorization']).toBe('Bearer test-token-123');
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('token 缓存：连续调用不重复 fetch', async () => {
    const auth = oauthAuth({
      tokenEndpoint: 'https://example.com/oauth/token',
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });
    await Effect.runPromise(auth.apply({}));
    await Effect.runPromise(auth.apply({}));
    await Effect.runPromise(auth.apply({}));

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('token 过期后重新 fetch', async () => {
    const auth = oauthAuth({
      tokenEndpoint: 'https://example.com/oauth/token',
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });
    // 第一次调用：fetch 拿到 token，expires_in=0（立即过期）
    fetchMock = mock(async () => {
      return new Response(
        JSON.stringify({
          access_token: 'tok-short-lived',
          expires_in: 0,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;

    await Effect.runPromise(auth.apply({}));
    // 等待 1ms 让 token 过期
    await new Promise((r) => setTimeout(r, 10));
    await Effect.runPromise(auth.apply({}));

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('fetch 抛错 → RouteAuthError', async () => {
    fetchMock = mock(async () => {
      throw new Error('network failure');
    });
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;

    const auth = oauthAuth({
      tokenEndpoint: 'https://example.com/oauth/token',
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });
    const either = await Effect.runPromise(Effect.either(auth.apply({})));
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left).toBeInstanceOf(RouteAuthError);
      expect(either.left.authType).toBe('oauth');
      expect(either.left.message).toContain('network failure');
    }
  });

  it('响应缺少 access_token → RouteAuthError', async () => {
    fetchMock = mock(async () => {
      return new Response(JSON.stringify({ error: 'invalid_client' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;

    const auth = oauthAuth({
      tokenEndpoint: 'https://example.com/oauth/token',
      clientId: 'client-id',
      clientSecret: 'client-secret',
    });
    const either = await Effect.runPromise(Effect.either(auth.apply({})));
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left).toBeInstanceOf(RouteAuthError);
      expect(either.left.authType).toBe('oauth');
      expect(either.left.message).toContain('access_token');
    }
  });
});

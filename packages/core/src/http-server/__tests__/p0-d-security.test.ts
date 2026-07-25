/**
 * P0-D2 / P0-D3 安全修复测试：
 * - D2: checkAuth 使用 timingSafeEqual 防止时序攻击（替代 === 直接比较）
 * - D3: SSE 响应头使用配置的 corsOrigin 而非硬编码 '*'
 */
import { describe, it, expect } from 'bun:test';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { checkAuth, createResponse } from '../server';

// ---------------------------------------------------------------------------
// 辅助：构造 mock IncomingMessage（仅需 headers.authorization）
// ---------------------------------------------------------------------------

function makeReq(authorization?: string): IncomingMessage {
  return {
    headers: authorization ? { authorization } : {},
  } as unknown as IncomingMessage;
}

function basicAuthHeader(user: string, pwd: string): string {
  const creds = Buffer.from(`${user}:${pwd}`, 'utf8').toString('base64');
  return `Basic ${creds}`;
}

// ---------------------------------------------------------------------------
// 辅助：构造 mock ServerResponse，捕获 writeHead 的 headers
// ---------------------------------------------------------------------------

interface CapturedResponse {
  status: number | undefined;
  headers: Record<string, string> | undefined;
  chunks: string[];
  ended: boolean;
}

function makeRes(): { res: ServerResponse; captured: CapturedResponse } {
  const captured: CapturedResponse = {
    status: undefined,
    headers: undefined,
    chunks: [],
    ended: false,
  };
  const res = {
    writeHead(status: number, headers?: Record<string, string>) {
      captured.status = status;
      captured.headers = headers;
    },
    write(data: string) {
      captured.chunks.push(data);
    },
    end() {
      captured.ended = true;
    },
  } as unknown as ServerResponse;
  return { res, captured };
}

// ---------------------------------------------------------------------------
// D2: checkAuth — timingSafeEqual
// ---------------------------------------------------------------------------

describe('checkAuth (D2 timingSafeEqual)', () => {
  it('未配置 password 时直接放行（鉴权关闭）', () => {
    expect(checkAuth(makeReq(), undefined)).toBe(true);
    expect(checkAuth(makeReq(basicAuthHeader('user', 'anything')), undefined)).toBe(true);
  });

  it('正确密码返回 true', () => {
    const password = 's3cret-pwd';
    expect(checkAuth(makeReq(basicAuthHeader('user', password)), password)).toBe(true);
  });

  it('错误密码返回 false（不抛异常）', () => {
    const password = 's3cret-pwd';
    expect(checkAuth(makeReq(basicAuthHeader('user', 'wrong-pwd')), password)).toBe(false);
  });

  it('密码长度不同返回 false（不抛异常，时序安全）', () => {
    const password = 's3cret-pwd';
    // 比目标密码长
    expect(
      checkAuth(makeReq(basicAuthHeader('user', 's3cret-pwd-with-extra')), password),
    ).toBe(false);
    // 比目标密码短
    expect(checkAuth(makeReq(basicAuthHeader('user', 'short')), password)).toBe(false);
  });

  it('配置了 password 但无 Authorization 头返回 false', () => {
    expect(checkAuth(makeReq(), 's3cret-pwd')).toBe(false);
  });

  it('配置了 password 但 Authorization 非 Basic 前缀返回 false', () => {
    expect(checkAuth(makeReq('Bearer some-token'), 's3cret-pwd')).toBe(false);
  });

  it('decoded 内容无冒号时 pwd 为 undefined，返回 false（不抛异常）', () => {
    // base64 of "nocolonstring" — split(':') 后第二个元素为 undefined
    const creds = Buffer.from('nocolonstring', 'utf8').toString('base64');
    expect(checkAuth(makeReq(`Basic ${creds}`), 's3cret-pwd')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// D3: createResponse — SSE 响应头使用 corsOrigin
// ---------------------------------------------------------------------------

describe('createResponse startSSE (D3 corsOrigin)', () => {
  it('SSE 响应头使用配置的 corsOrigin', () => {
    const { res, captured } = makeRes();
    const response = createResponse(res, 'https://example.com');
    response.startSSE();

    expect(captured.headers?.['access-control-allow-origin']).toBe('https://example.com');
    expect(captured.headers?.['content-type']).toBe('text/event-stream');
    expect(captured.headers?.['cache-control']).toBe('no-cache');
    expect(captured.headers?.['connection']).toBe('keep-alive');
  });

  it('未配置 corsOrigin 时默认为 "*"（对齐 createServer 中 corsOrigin ?? "*"）', () => {
    const { res, captured } = makeRes();
    const response = createResponse(res, '*');
    response.startSSE();

    expect(captured.headers?.['access-control-allow-origin']).toBe('*');
  });

  it('SSE write/close 正常工作', () => {
    const { res, captured } = makeRes();
    const response = createResponse(res, '*');
    const sse = response.startSSE();
    sse.write({ type: 'server.connected', data: { timestamp: 1 } });
    sse.close();

    expect(captured.chunks.length).toBeGreaterThan(0);
    expect(captured.ended).toBe(true);
  });

  it('json 响应可通过 header() 设置 corsOrigin', () => {
    const { res, captured } = makeRes();
    const response = createResponse(res, 'https://example.com');
    response.header('access-control-allow-origin', 'https://example.com');
    response.json({ ok: true });

    expect(captured.headers?.['access-control-allow-origin']).toBe('https://example.com');
    expect(captured.headers?.['content-type']).toBe('application/json');
  });
});

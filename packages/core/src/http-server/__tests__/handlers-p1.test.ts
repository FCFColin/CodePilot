/**
 * P1-2 测试: http-server/handlers.ts
 * 目标覆盖率: 12.1% → ≥ 70%
 *
 * 测试策略:
 * - 构造 mock HttpRequest/HttpResponse/HandlerContext
 * - 通过 Layer.succeed 注入 5 个 Server Service Tag 的 mock 实现
 * - 不依赖真实 HTTP socket，直接调用 handler 函数
 *
 * 覆盖:
 * - HealthHandlers.check / SessionHandlers (list/create/get/update/delete/messages + 失败)
 * - AgentHandlers (run SSE / prompt JSON + 失败)
 * - ConfigHandlers (get 含 key 路径 / set / reset + 失败)
 * - ProviderHandlers (list / setDefault / test + 失败)
 * - ToolHandlers.list + createHandlers 路由表完整性
 */
import { describe, it, expect } from 'bun:test';
import { Effect, Layer, Stream } from 'effect';
import { HealthHandlers, createHandlers } from '../handlers';
import {
  ServerSessionStore, ServerAgentRunner, ServerConfigStore,
  ServerProviderRegistry, ServerToolRegistry, ServerError,
  type ServerSessionInfo, type ServerProviderTestResult,
} from '../services';
import type { HttpRequest, HttpResponse } from '../types';
import type { ServerEvent } from '../events';

// ============================================================================
// Mock 辅助
// ============================================================================

interface CapturedResponse {
  statusCode: number | undefined;
  jsonBody: unknown;
  textBody: string | undefined;
  sseEvents: ServerEvent[];
  sseClosed: boolean;
}

function makeRes(c: CapturedResponse): HttpResponse {
  const res: Partial<HttpResponse> = {
    status: (code: number) => { c.statusCode = code; return res as HttpResponse; },
    header: () => res as HttpResponse,
    json: (data: unknown) => { c.jsonBody = data; },
    text: (data: string) => { c.textBody = data; },
    startSSE: () => ({
      write: (event: ServerEvent) => c.sseEvents.push(event),
      close: () => { c.sseClosed = true; },
    }),
  };
  return res as HttpResponse;
}

function makeReq(overrides: Partial<HttpRequest> = {}): HttpRequest {
  return {
    method: overrides.method ?? 'GET',
    path: overrides.path ?? '/',
    query: overrides.query ?? {},
    headers: overrides.headers ?? {},
    body: overrides.body,
    raw: {} as never,
  };
}

function newCaptured(): CapturedResponse {
  return { statusCode: undefined, jsonBody: undefined, textBody: undefined, sseEvents: [], sseClosed: false };
}

// --- Service mock 工厂 ---

type SessionFail = 'list' | 'create' | 'get' | 'update' | 'remove' | 'messages';

function sessionLayer(opts: {
  sessions?: ReadonlyArray<ServerSessionInfo>;
  messagesData?: ReadonlyArray<Record<string, unknown>>;
  createId?: string;
  fail?: SessionFail;
} = {}) {
  const sessions = opts.sessions ?? [];
  const messages = opts.messagesData ?? [];
  const createId = opts.createId ?? 'sess-new';
  const f = opts.fail;
  return Layer.succeed(ServerSessionStore, ServerSessionStore.of({
    list: () => f === 'list' ? Effect.fail(new ServerError({ message: 'list-failed' })) : Effect.succeed(sessions),
    create: () => f === 'create' ? Effect.fail(new ServerError({ message: 'create-failed' })) : Effect.succeed(createId),
    get: (id: string) => f === 'get' ? Effect.fail(new ServerError({ message: 'get-failed' })) : Effect.succeed(sessions.find((s) => s.id === id) ?? null),
    update: () => f === 'update' ? Effect.fail(new ServerError({ message: 'update-failed' })) : Effect.void,
    remove: () => f === 'remove' ? Effect.fail(new ServerError({ message: 'remove-failed' })) : Effect.void,
    messages: () => f === 'messages' ? Effect.fail(new ServerError({ message: 'messages-failed' })) : Effect.succeed(messages),
  }));
}

function agentLayer(opts: { events?: ReadonlyArray<unknown>; fail?: boolean } = {}) {
  const events = opts.events ?? [];
  return Layer.succeed(ServerAgentRunner, ServerAgentRunner.of({
    run: () => opts.fail
      ? Effect.fail(new ServerError({ message: 'run-failed' }))
      : Effect.succeed(Stream.fromIterable(events)),
  }));
}

function configLayer(opts: {
  config?: Record<string, unknown> | null;
  fail?: 'getCurrent' | 'set' | 'reload';
} = {}) {
  const config = opts.config ?? null;
  const f = opts.fail;
  return Layer.succeed(ServerConfigStore, ServerConfigStore.of({
    getCurrent: () => f === 'getCurrent' ? Effect.fail(new ServerError({ message: 'getCurrent-failed' })) : Effect.succeed(config as unknown),
    set: () => f === 'set' ? Effect.fail(new ServerError({ message: 'set-failed' })) : Effect.void,
    reload: () => f === 'reload' ? Effect.fail(new ServerError({ message: 'reload-failed' })) : Effect.void,
  }));
}

function providerLayer(opts: {
  names?: ReadonlyArray<string>;
  testResult?: ServerProviderTestResult;
  fail?: 'list' | 'test';
} = {}) {
  const names = opts.names ?? [];
  const testResult: ServerProviderTestResult = opts.testResult ?? { ok: true, provider: 'p1' };
  const f = opts.fail;
  return Layer.succeed(ServerProviderRegistry, ServerProviderRegistry.of({
    list: () => f === 'list' ? Effect.fail(new ServerError({ message: 'list-failed' })) : Effect.succeed(names),
    test: () => f === 'test' ? Effect.fail(new ServerError({ message: 'test-failed' })) : Effect.succeed(testResult),
  }));
}

function toolLayer(opts: { names?: ReadonlyArray<string>; fail?: boolean } = {}) {
  const names = opts.names ?? [];
  return Layer.succeed(ServerToolRegistry, ServerToolRegistry.of({
    list: () => opts.fail ? Effect.fail(new ServerError({ message: 'list-failed' })) : Effect.succeed(names),
  }));
}

interface LayerOpts {
  session?: Parameters<typeof sessionLayer>[0];
  agent?: Parameters<typeof agentLayer>[0];
  config?: Parameters<typeof configLayer>[0];
  provider?: Parameters<typeof providerLayer>[0];
  tool?: Parameters<typeof toolLayer>[0];
}

function buildLayer(opts: LayerOpts = {}) {
  return Layer.mergeAll(
    sessionLayer(opts.session),
    agentLayer(opts.agent),
    configLayer(opts.config),
    providerLayer(opts.provider),
    toolLayer(opts.tool),
  );
}

// 通过 createHandlers 调用指定路由（对齐生产路径）
async function invokeRoute(
  routeKey: string,
  opts: LayerOpts,
  req: HttpRequest = makeReq(),
  params: Record<string, string> = {},
): Promise<CapturedResponse> {
  const c = newCaptured();
  const fn = createHandlers(buildLayer(opts))[routeKey];
  if (!fn) throw new Error(`Unknown route: ${routeKey}`);
  await fn(req, makeRes(c), params);
  return c;
}

// ============================================================================
// HealthHandlers
// ============================================================================

describe('HealthHandlers', () => {
  it('check 返回 200 + status:ok + version + timestamp', async () => {
    const c = await invokeRoute('health.check', {});
    expect(c.statusCode).toBe(200);
    expect(c.jsonBody).toEqual({ status: 'ok', timestamp: expect.any(Number), version: '1.0.0' });
  });
});

// ============================================================================
// SessionHandlers
// ============================================================================

describe('SessionHandlers', () => {
  const sessions: ServerSessionInfo[] = [
    { id: 's1', title: 'T', createdAt: 1, updatedAt: 2 },
  ];

  it('list 返回 200 + data', async () => {
    const c = await invokeRoute('session.list', { session: { sessions } });
    expect(c.statusCode).toBe(200);
    expect(c.jsonBody).toEqual({ data: sessions });
  });

  it('list 失败时返回 500', async () => {
    const c = await invokeRoute('session.list', { session: { fail: 'list' } });
    expect(c.statusCode).toBe(500);
    expect((c.jsonBody as { error: string }).error).toContain('list-failed');
  });

  it('create 返回 201 + id', async () => {
    const c = await invokeRoute('session.create', { session: { createId: 'new-id' } });
    expect(c.statusCode).toBe(201);
    expect(c.jsonBody).toEqual({ id: 'new-id' });
  });

  it('create 失败时返回 500', async () => {
    const c = await invokeRoute('session.create', { session: { fail: 'create' } });
    expect(c.statusCode).toBe(500);
  });

  it('get 存在时返回 200 + data', async () => {
    const c = await invokeRoute('session.get', { session: { sessions } }, makeReq(), { id: 's1' });
    expect(c.statusCode).toBe(200);
    expect((c.jsonBody as { data: ServerSessionInfo }).data.id).toBe('s1');
  });

  it('get 不存在时返回 404', async () => {
    const c = await invokeRoute('session.get', {}, makeReq(), { id: 'missing' });
    expect(c.statusCode).toBe(404);
    expect((c.jsonBody as { error: string }).error).toContain('Session not found');
  });

  it('get 失败时返回 500', async () => {
    const c = await invokeRoute('session.get', { session: { fail: 'get' } }, makeReq(), { id: 'x' });
    expect(c.statusCode).toBe(500);
  });

  it('update 缺 title 时返回 400', async () => {
    const c = await invokeRoute('session.update', {}, makeReq({ body: {} }), { id: 's1' });
    expect(c.statusCode).toBe(400);
    expect((c.jsonBody as { error: string }).error).toContain('title is required');
  });

  it('update 成功返回 200 + ok:true', async () => {
    const c = await invokeRoute('session.update', {}, makeReq({ body: { title: 'T' } }), { id: 's1' });
    expect(c.statusCode).toBe(200);
    expect(c.jsonBody).toEqual({ ok: true });
  });

  it('update 失败时返回 500', async () => {
    const c = await invokeRoute('session.update', { session: { fail: 'update' } }, makeReq({ body: { title: 'T' } }), { id: 's1' });
    expect(c.statusCode).toBe(500);
  });

  it('delete 成功返回 200 + ok:true', async () => {
    const c = await invokeRoute('session.delete', {}, makeReq(), { id: 's1' });
    expect(c.statusCode).toBe(200);
    expect(c.jsonBody).toEqual({ ok: true });
  });

  it('delete 失败时返回 500', async () => {
    const c = await invokeRoute('session.delete', { session: { fail: 'remove' } }, makeReq(), { id: 's1' });
    expect(c.statusCode).toBe(500);
  });

  it('messages 返回 200 + data', async () => {
    const msgs = [{ seq: 1, content: 'hello' }];
    const c = await invokeRoute('session.messages', { session: { messagesData: msgs } }, makeReq(), { id: 's1' });
    expect(c.statusCode).toBe(200);
    expect(c.jsonBody).toEqual({ data: msgs });
  });

  it('messages 失败时返回 500', async () => {
    const c = await invokeRoute('session.messages', { session: { fail: 'messages' } }, makeReq(), { id: 's1' });
    expect(c.statusCode).toBe(500);
  });
});

// ============================================================================
// AgentHandlers
// ============================================================================

describe('AgentHandlers', () => {
  it('run 缺 prompt 返回 400', async () => {
    const c = await invokeRoute('agent.run', {}, makeReq({ body: {} }), { id: 's1' });
    expect(c.statusCode).toBe(400);
    expect((c.jsonBody as { error: string }).error).toContain('prompt is required');
  });

  it('run 成功推送 agent.delta + turn_end 事件并关闭 SSE', async () => {
    const c = await invokeRoute(
      'agent.run',
      { agent: { events: [{ type: 'text_delta' }, { type: 'tool_call' }] } },
      makeReq({ body: { prompt: 'hi' } }),
      { id: 's1' },
    );
    expect(c.sseClosed).toBe(true);
    const types = c.sseEvents.map((e) => e.type);
    expect(types.filter((t) => t === 'agent.delta')).toHaveLength(2);
    expect(types).toContain('agent.turn_end');
  });

  it('run runner 失败时推送 agent.error 事件', async () => {
    const c = await invokeRoute(
      'agent.run',
      { agent: { fail: true } },
      makeReq({ body: { prompt: 'hi' } }),
      { id: 's1' },
    );
    expect(c.sseClosed).toBe(true);
    expect(c.sseEvents.find((e) => e.type === 'agent.error')).toBeDefined();
  });

  it('prompt 成功返回 200 + events 数组', async () => {
    const c = await invokeRoute(
      'agent.prompt',
      { agent: { events: [{ type: 'text_delta' }] } },
      makeReq({ body: { prompt: 'hi' } }),
      { id: 's1' },
    );
    expect(c.statusCode).toBe(200);
    const body = c.jsonBody as { sessionId: string; events: unknown[] };
    expect(body.sessionId).toBe('s1');
    expect(body.events).toHaveLength(1);
  });

  it('prompt 缺 prompt 返回 400', async () => {
    const c = await invokeRoute('agent.prompt', {}, makeReq({ body: {} }), { id: 's1' });
    expect(c.statusCode).toBe(400);
  });

  it('prompt runner 失败时返回 500', async () => {
    const c = await invokeRoute(
      'agent.prompt',
      { agent: { fail: true } },
      makeReq({ body: { prompt: 'hi' } }),
      { id: 's1' },
    );
    expect(c.statusCode).toBe(500);
  });
});

// ============================================================================
// ConfigHandlers
// ============================================================================

describe('ConfigHandlers', () => {
  it('get 无配置时返回空对象', async () => {
    const c = await invokeRoute('config.get', { config: { config: null } });
    expect(c.statusCode).toBe(200);
    expect(c.jsonBody).toEqual({});
  });

  it('get 完整配置返回 200', async () => {
    const config = { provider: 'p1', model: 'm1' };
    const c = await invokeRoute('config.get', { config: { config } });
    expect(c.statusCode).toBe(200);
    expect(c.jsonBody).toEqual(config);
  });

  it('get 含 key 参数时返回对应值', async () => {
    const c = await invokeRoute(
      'config.get',
      { config: { config: { provider: 'p1', nested: { a: 'b' } } } },
      makeReq({ query: { key: 'provider' } }),
    );
    expect(c.jsonBody).toBe('p1');
  });

  it('get 含嵌套 key 时按点路径访问', async () => {
    const c = await invokeRoute(
      'config.get',
      { config: { config: { nested: { a: 'b' } } } },
      makeReq({ query: { key: 'nested.a' } }),
    );
    expect(c.jsonBody).toBe('b');
  });

  it('get key 不存在时返回 null', async () => {
    const c = await invokeRoute(
      'config.get',
      { config: { config: { a: 'b' } } },
      makeReq({ query: { key: 'missing' } }),
    );
    expect(c.jsonBody).toBeNull();
  });

  it('get key 但无配置时返回 null', async () => {
    const c = await invokeRoute(
      'config.get',
      { config: { config: null } },
      makeReq({ query: { key: 'provider' } }),
    );
    expect(c.jsonBody).toBeNull();
  });

  it('get getCurrent 失败时返回空对象（catchAll 兜底）', async () => {
    const c = await invokeRoute('config.get', { config: { fail: 'getCurrent' } });
    expect(c.statusCode).toBe(200);
    expect(c.jsonBody).toEqual({});
  });

  it('set 缺 key 返回 400', async () => {
    const c = await invokeRoute('config.set', {}, makeReq({ body: {} }));
    expect(c.statusCode).toBe(400);
  });

  it('set 成功返回 200 + ok:true', async () => {
    const c = await invokeRoute('config.set', {}, makeReq({ body: { key: 'provider', value: 'p2' } }));
    expect(c.statusCode).toBe(200);
    expect(c.jsonBody).toEqual({ ok: true });
  });

  it('set 失败时返回 500', async () => {
    const c = await invokeRoute('config.set', { config: { fail: 'set' } }, makeReq({ body: { key: 'k', value: 'v' } }));
    expect(c.statusCode).toBe(500);
  });

  it('reset 成功返回 200', async () => {
    const c = await invokeRoute('config.reset', {});
    expect(c.statusCode).toBe(200);
    expect(c.jsonBody).toEqual({ ok: true });
  });

  it('reset 失败时返回 500', async () => {
    const c = await invokeRoute('config.reset', { config: { fail: 'reload' } });
    expect(c.statusCode).toBe(500);
  });
});

// ============================================================================
// ProviderHandlers
// ============================================================================

describe('ProviderHandlers', () => {
  it('list 返回 200 + data', async () => {
    const c = await invokeRoute('provider.list', { provider: { names: ['p1', 'p2'] } });
    expect(c.statusCode).toBe(200);
    expect(c.jsonBody).toEqual({ data: ['p1', 'p2'] });
  });

  it('list 失败时返回 500', async () => {
    const c = await invokeRoute('provider.list', { provider: { fail: 'list' } });
    expect(c.statusCode).toBe(500);
  });

  it('setDefault 缺 provider 返回 400', async () => {
    const c = await invokeRoute('provider.setDefault', {}, makeReq({ body: {} }));
    expect(c.statusCode).toBe(400);
  });

  it('setDefault 成功返回 200 + provider', async () => {
    const c = await invokeRoute('provider.setDefault', {}, makeReq({ body: { provider: 'p1' } }));
    expect(c.statusCode).toBe(200);
    expect(c.jsonBody).toEqual({ ok: true, provider: 'p1' });
  });

  it('setDefault set 失败时返回 500', async () => {
    const c = await invokeRoute('provider.setDefault', { config: { fail: 'set' } }, makeReq({ body: { provider: 'p1' } }));
    expect(c.statusCode).toBe(500);
  });

  it('test 返回 200 + 测试结果', async () => {
    const testResult: ServerProviderTestResult = { ok: true, provider: 'p1' };
    const c = await invokeRoute('provider.test', { provider: { testResult } }, makeReq(), { id: 'p1' });
    expect(c.statusCode).toBe(200);
    expect(c.jsonBody).toEqual(testResult);
  });

  it('test 失败时返回 500', async () => {
    const c = await invokeRoute('provider.test', { provider: { fail: 'test' } }, makeReq(), { id: 'p1' });
    expect(c.statusCode).toBe(500);
  });
});

// ============================================================================
// ToolHandlers
// ============================================================================

describe('ToolHandlers', () => {
  it('list 返回 200 + data', async () => {
    const c = await invokeRoute('tool.list', { tool: { names: ['bash', 'edit'] } });
    expect(c.statusCode).toBe(200);
    expect(c.jsonBody).toEqual({ data: ['bash', 'edit'] });
  });

  it('list 失败时返回 500', async () => {
    const c = await invokeRoute('tool.list', { tool: { fail: true } });
    expect(c.statusCode).toBe(500);
  });
});

// ============================================================================
// createHandlers 路由表完整性
// ============================================================================

describe('createHandlers 路由表', () => {
  it('包含全部 16 个路由', () => {
    const handlers = createHandlers(buildLayer({}));
    const expected = [
      'health.check',
      'session.list', 'session.create', 'session.get', 'session.update', 'session.delete', 'session.messages',
      'agent.run', 'agent.prompt',
      'config.get', 'config.set', 'config.reset',
      'provider.list', 'provider.setDefault', 'provider.test',
      'tool.list',
    ];
    for (const route of expected) {
      expect(handlers[route]).toBeDefined();
    }
  });

  it('HealthHandlers.check 直接调用返回 200（不依赖 ctx）', async () => {
    const c = newCaptured();
    await HealthHandlers.check(makeReq(), makeRes(c), {});
    expect(c.statusCode).toBe(200);
    expect((c.jsonBody as { status: string }).status).toBe('ok');
  });
});

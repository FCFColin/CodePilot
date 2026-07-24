/**
 * Server Handlers — 各 API 端点的请求处理器。
 *
 * 每个 handler 接收 (req, res, params)，执行 Effect 并返回 JSON。
 *
 * 对齐 OpenCode server/handlers/ 的组织方式：
 * - SessionHandlers: 会话 CRUD
 * - AgentHandlers: Agent 运行（SSE 流式推送）
 * - ConfigHandlers: 配置读写
 * - ProviderHandlers: Provider 管理
 * - ToolHandlers: 工具列表
 * - EventHandlers: SSE 订阅
 * - HealthHandlers: 健康检查
 *
 * 解耦说明（server-decouple-pure-v1）：
 * - handlers 不再 import @codepilot/core / @codepilot/db 任何符号
 * - 所有业务能力通过本包 services.ts 定义的 Service Tag 消费
 * - 调用方负责构建适配 Layer 注入实现
 */
import { Effect, Layer, Stream } from 'effect';
import {
  ServerAgentRunner,
  ServerConfigStore,
  ServerError,
  ServerProviderRegistry,
  ServerSessionStore,
  ServerToolRegistry,
} from './services';
import type { HttpRequest, HttpResponse } from './server';

// ============================================================================
// HandlerContext — 共享的 Layer 上下文
// ============================================================================

export interface HandlerContext {
  readonly layer: Layer.Layer<any, any, never>;
}

// ============================================================================
// 辅助函数
// ============================================================================

function runEffect<A>(
  layer: Layer.Layer<any, any, never>,
  effect: Effect.Effect<A, any, any>,
): Promise<A> {
  return Effect.runPromise(Effect.provide(effect as Effect.Effect<A, never, never>, layer));
}

function jsonResponse(res: HttpResponse, status: number, data: unknown): void {
  res.status(status).json(data);
}

function errorResponse(res: HttpResponse, status: number, message: string): void {
  jsonResponse(res, status, { error: message });
}

/** 把任意错误转成 message 字符串。 */
function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// ============================================================================
// HealthHandlers
// ============================================================================

export const HealthHandlers = {
  async check(
    _req: HttpRequest,
    res: HttpResponse,
    _params: Record<string, string>,
  ): Promise<void> {
    jsonResponse(res, 200, {
      status: 'ok',
      timestamp: Date.now(),
      version: '1.0.0',
    });
  },
};

// ============================================================================
// SessionHandlers
// ============================================================================

export const SessionHandlers = {
  async list(
    _req: HttpRequest,
    res: HttpResponse,
    _params: Record<string, string>,
    ctx: HandlerContext,
  ): Promise<void> {
    try {
      const sessions = await runEffect(
        ctx.layer,
        Effect.gen(function* () {
          const store = yield* ServerSessionStore;
          return yield* store.list();
        }),
      );
      jsonResponse(res, 200, { data: sessions });
    } catch (err) {
      errorResponse(res, 500, errMsg(err));
    }
  },

  async create(
    _req: HttpRequest,
    res: HttpResponse,
    _params: Record<string, string>,
    ctx: HandlerContext,
  ): Promise<void> {
    try {
      const id = await runEffect(
        ctx.layer,
        Effect.gen(function* () {
          const store = yield* ServerSessionStore;
          return yield* store.create();
        }),
      );
      jsonResponse(res, 201, { id });
    } catch (err) {
      errorResponse(res, 500, errMsg(err));
    }
  },

  async get(
    _req: HttpRequest,
    res: HttpResponse,
    params: Record<string, string>,
    ctx: HandlerContext,
  ): Promise<void> {
    try {
      const id = params.id;
      const info = await runEffect(
        ctx.layer,
        Effect.gen(function* () {
          const store = yield* ServerSessionStore;
          return yield* store.get(id);
        }),
      );
      if (!info) {
        errorResponse(res, 404, `Session not found: ${id}`);
        return;
      }
      jsonResponse(res, 200, { data: info });
    } catch (err) {
      errorResponse(res, 500, errMsg(err));
    }
  },

  async update(
    req: HttpRequest,
    res: HttpResponse,
    params: Record<string, string>,
    ctx: HandlerContext,
  ): Promise<void> {
    try {
      const id = params.id;
      const body = req.body as { title?: string } | undefined;
      const title = body?.title;
      if (!title) {
        errorResponse(res, 400, 'title is required');
        return;
      }
      await runEffect(
        ctx.layer,
        Effect.gen(function* () {
          const store = yield* ServerSessionStore;
          yield* store.update(id, title);
        }),
      );
      jsonResponse(res, 200, { ok: true });
    } catch (err) {
      errorResponse(res, 500, errMsg(err));
    }
  },

  async delete(
    _req: HttpRequest,
    res: HttpResponse,
    params: Record<string, string>,
    ctx: HandlerContext,
  ): Promise<void> {
    try {
      const id = params.id;
      await runEffect(
        ctx.layer,
        Effect.gen(function* () {
          const store = yield* ServerSessionStore;
          yield* store.remove(id);
        }),
      );
      jsonResponse(res, 200, { ok: true });
    } catch (err) {
      errorResponse(res, 500, errMsg(err));
    }
  },

  async messages(
    _req: HttpRequest,
    res: HttpResponse,
    params: Record<string, string>,
    ctx: HandlerContext,
  ): Promise<void> {
    try {
      const id = params.id;
      const messages = await runEffect(
        ctx.layer,
        Effect.gen(function* () {
          const store = yield* ServerSessionStore;
          return yield* store.messages(id);
        }),
      );
      jsonResponse(res, 200, { data: messages });
    } catch (err) {
      errorResponse(res, 500, errMsg(err));
    }
  },
};

// ============================================================================
// AgentHandlers — Agent 运行，支持 SSE 流式推送
// ============================================================================

export const AgentHandlers = {
  async run(
    req: HttpRequest,
    res: HttpResponse,
    params: Record<string, string>,
    ctx: HandlerContext,
  ): Promise<void> {
    const sessionId = params.id;
    const body = req.body as { prompt?: string; goalMode?: boolean; goal?: string } | undefined;
    if (!body?.prompt) {
      errorResponse(res, 400, 'prompt is required');
      return;
    }

    // SSE 流式推送
    const sse = res.startSSE();

    try {
      await runEffect(
        ctx.layer,
        Effect.gen(function* () {
          const runner = yield* ServerAgentRunner;
          const stream = yield* runner.run({
            userInput: body.prompt!,
            sessionId,
            goalMode: body.goalMode,
            goal: body.goal,
          });

          yield* stream.pipe(
            Stream.runForEach((ev) =>
              Effect.sync(() => {
                sse.write({
                  type: 'agent.delta',
                  data: { sessionId, event: ev },
                });
              }),
            ),
          );
        }),
      );

      sse.write({ type: 'agent.turn_end', data: { sessionId } });
    } catch (err) {
      const message = errMsg(err);
      sse.write({ type: 'agent.error', data: { sessionId, error: message } });
    } finally {
      sse.close();
    }
  },

  async prompt(
    req: HttpRequest,
    res: HttpResponse,
    params: Record<string, string>,
    ctx: HandlerContext,
  ): Promise<void> {
    // prompt = run 但不使用 SSE，而是收集所有事件后返回 JSON
    const sessionId = params.id;
    const body = req.body as { prompt?: string; goalMode?: boolean; goal?: string } | undefined;
    if (!body?.prompt) {
      errorResponse(res, 400, 'prompt is required');
      return;
    }

    try {
      const events = await runEffect(
        ctx.layer,
        Effect.gen(function* () {
          const runner = yield* ServerAgentRunner;
          const stream = yield* runner.run({
            userInput: body.prompt!,
            sessionId,
            goalMode: body.goalMode,
            goal: body.goal,
          });
          const collected: unknown[] = [];
          yield* stream.pipe(Stream.runForEach((ev) => Effect.sync(() => collected.push(ev))));
          return collected;
        }),
      );
      jsonResponse(res, 200, { sessionId, events });
    } catch (err) {
      errorResponse(res, 500, errMsg(err));
    }
  },
};

// ============================================================================
// ConfigHandlers
// ============================================================================

export const ConfigHandlers = {
  async get(
    req: HttpRequest,
    res: HttpResponse,
    _params: Record<string, string>,
    ctx: HandlerContext,
  ): Promise<void> {
    try {
      const key = typeof req.query.key === 'string' ? req.query.key : undefined;
      const config = await runEffect(
        ctx.layer,
        Effect.gen(function* () {
          const cfg = yield* ServerConfigStore;
          return yield* cfg.getCurrent().pipe(Effect.catchAll(() => Effect.succeed(null)));
        }),
      );
      if (!config) {
        jsonResponse(res, 200, key ? null : {});
        return;
      }
      if (key) {
        const parts = key.split('.');
        let v: unknown = config;
        for (const p of parts) {
          v = (v as Record<string, unknown> | null | undefined)?.[p];
          if (v === undefined) break;
        }
        jsonResponse(res, 200, v ?? null);
        return;
      }
      jsonResponse(res, 200, config);
    } catch (err) {
      errorResponse(res, 500, errMsg(err));
    }
  },

  async set(
    req: HttpRequest,
    res: HttpResponse,
    _params: Record<string, string>,
    ctx: HandlerContext,
  ): Promise<void> {
    try {
      const body = req.body as { key?: string; value?: unknown } | undefined;
      if (!body?.key) {
        errorResponse(res, 400, 'key is required');
        return;
      }
      await runEffect(
        ctx.layer,
        Effect.gen(function* () {
          const cfg = yield* ServerConfigStore;
          yield* cfg.set(body.key!, body.value);
        }),
      );
      jsonResponse(res, 200, { ok: true });
    } catch (err) {
      errorResponse(res, 500, errMsg(err));
    }
  },

  async reset(
    _req: HttpRequest,
    res: HttpResponse,
    _params: Record<string, string>,
    ctx: HandlerContext,
  ): Promise<void> {
    try {
      await runEffect(
        ctx.layer,
        Effect.gen(function* () {
          const cfg = yield* ServerConfigStore;
          yield* cfg.reload();
        }),
      );
      jsonResponse(res, 200, { ok: true });
    } catch (err) {
      errorResponse(res, 500, errMsg(err));
    }
  },
};

// ============================================================================
// ProviderHandlers
// ============================================================================

export const ProviderHandlers = {
  async list(
    _req: HttpRequest,
    res: HttpResponse,
    _params: Record<string, string>,
    ctx: HandlerContext,
  ): Promise<void> {
    try {
      const names = await runEffect(
        ctx.layer,
        Effect.gen(function* () {
          const registry = yield* ServerProviderRegistry;
          return yield* registry.list();
        }),
      );
      jsonResponse(res, 200, { data: names });
    } catch (err) {
      errorResponse(res, 500, errMsg(err));
    }
  },

  async setDefault(
    req: HttpRequest,
    res: HttpResponse,
    _params: Record<string, string>,
    ctx: HandlerContext,
  ): Promise<void> {
    try {
      const body = req.body as { provider?: string } | undefined;
      if (!body?.provider) {
        errorResponse(res, 400, 'provider is required');
        return;
      }
      await runEffect(
        ctx.layer,
        Effect.gen(function* () {
          const cfg = yield* ServerConfigStore;
          yield* cfg.set('provider', body.provider);
        }),
      );
      jsonResponse(res, 200, { ok: true, provider: body.provider });
    } catch (err) {
      errorResponse(res, 500, errMsg(err));
    }
  },

  async test(
    req: HttpRequest,
    res: HttpResponse,
    params: Record<string, string>,
    ctx: HandlerContext,
  ): Promise<void> {
    try {
      const providerName = params.id;
      const result = await runEffect(
        ctx.layer,
        Effect.gen(function* () {
          const registry = yield* ServerProviderRegistry;
          return yield* registry.test(providerName);
        }),
      );
      jsonResponse(res, 200, result);
    } catch (err) {
      errorResponse(res, 500, errMsg(err));
    }
  },
};

// ============================================================================
// ToolHandlers
// ============================================================================

export const ToolHandlers = {
  async list(
    _req: HttpRequest,
    res: HttpResponse,
    _params: Record<string, string>,
    ctx: HandlerContext,
  ): Promise<void> {
    try {
      const names = await runEffect(
        ctx.layer,
        Effect.gen(function* () {
          const registry = yield* ServerToolRegistry;
          return yield* registry.list();
        }),
      );
      jsonResponse(res, 200, { data: names });
    } catch (err) {
      errorResponse(res, 500, errMsg(err));
    }
  },
};

// ============================================================================
// EventHandlers — SSE 订阅已在 server.ts 中处理
// ============================================================================

export const EventHandlers = {
  // SSE 订阅在 server.ts 的路由处理中直接实现
  // 这里仅为类型完整性
};

// ============================================================================
// createHandlers — 统一创建所有 handler
// ============================================================================

export function createHandlers(
  layer: Layer.Layer<any, any, never>,
): Record<
  string,
  (req: HttpRequest, res: HttpResponse, params: Record<string, string>) => Promise<void>
> {
  const ctx: HandlerContext = { layer };

  return {
    'health.check': (req, res, params) => HealthHandlers.check(req, res, params),

    'session.list': (req, res, params) => SessionHandlers.list(req, res, params, ctx),
    'session.create': (req, res, params) => SessionHandlers.create(req, res, params, ctx),
    'session.get': (req, res, params) => SessionHandlers.get(req, res, params, ctx),
    'session.update': (req, res, params) => SessionHandlers.update(req, res, params, ctx),
    'session.delete': (req, res, params) => SessionHandlers.delete(req, res, params, ctx),
    'session.messages': (req, res, params) => SessionHandlers.messages(req, res, params, ctx),

    'agent.run': (req, res, params) => AgentHandlers.run(req, res, params, ctx),
    'agent.prompt': (req, res, params) => AgentHandlers.prompt(req, res, params, ctx),

    'config.get': (req, res, params) => ConfigHandlers.get(req, res, params, ctx),
    'config.set': (req, res, params) => ConfigHandlers.set(req, res, params, ctx),
    'config.reset': (req, res, params) => ConfigHandlers.reset(req, res, params, ctx),

    'provider.list': (req, res, params) => ProviderHandlers.list(req, res, params, ctx),
    'provider.setDefault': (req, res, params) => ProviderHandlers.setDefault(req, res, params, ctx),
    'provider.test': (req, res, params) => ProviderHandlers.test(req, res, params, ctx),

    'tool.list': (req, res, params) => ToolHandlers.list(req, res, params, ctx),
  };
}

// 导出 ServerError 供调用方适配层使用
export { ServerError };

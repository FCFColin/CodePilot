// sidecar-handlers.ts — Sidecar RPC handler 集合
//
// P0-5: 7 个 RPC 全部接入真实服务（移除 TODO 降级）。
// - session:list/delete/update → agent.SessionStore 真实方法
// - config:reset → ConfigOverrideStore.clear + ConfigManager.load
// - provider:test → LLMProviderRegistry.get/getActive + generate 健康探测
// - provider:set-default → LLMProviderRegistry.setActive + ConfigManager.set
// - llm:complete → LLMProviderRegistry.getActive + generate 收集 TextDelta
//
// 错误协议: 失败返回 { ok: false, error: string }（与既有降级形态保持兼容）。
// Effect 模式: 所有 IO 用 Effect.gen，错误经 Effect.catchAll 降级为 ok:false 响应。

import { Context, Effect, Stream } from 'effect';
import {
  agent,
  provider,
  LocationRegistry,
  ConfigManager,
  ConfigOverrideStore,
  SessionStatusService,
  security,
} from '@codepilot/core';
import { Tool } from '@codepilot/tool';
import type { LLMEvent } from '@codepilot/llm';

import type { SidecarEvent } from './sidecar-client';
import { getParentPort } from './sidecar-entry'; // Task P2-9: 从 sidecar-entry.ts 导入（原 sidecar-entry-utils.ts 已合并）

type RpcHandler = (params: unknown) => Promise<unknown>;

/** 错误响应工厂（保持 { ok: false, error: string } 形态）。 */
function rpcError(message: string): { ok: false; error: string } {
  return { ok: false, error: message };
}

/** 提取对象参数中的 string 字段；缺失返回 undefined。 */
function pickString(params: unknown, key: string): string | undefined {
  if (typeof params !== 'object' || params === null) return undefined;
  const v = (params as Record<string, unknown>)[key];
  return typeof v === 'string' ? v : undefined;
}

/** 错误 → 消息字符串。 */
function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createSidecarHandlers(ctx: Context.Context<any>): Record<string, RpcHandler> {
  return {
    async ping(): Promise<unknown> {
      return { pong: true, timestamp: Date.now() };
    },

    // ─── session:* ───────────────────────────────────────────────

    async 'session:create'(): Promise<unknown> {
      return Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* agent.SessionStore;
          const id = yield* store.create();
          return { id };
        }).pipe(
          Effect.provide(ctx),
          Effect.mapError((err) => rpcError(`session:create failed: ${errMsg(err)}`)),
        ),
      );
    },

    async 'session:list'(): Promise<unknown> {
      return Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* agent.SessionStore;
          const sessions = yield* store.listSessions();
          return sessions.map((s) => ({
            id: s.id,
            title: s.title,
            createdAt: s.createdAt,
            updatedAt: s.updatedAt,
          }));
        }).pipe(
          Effect.provide(ctx),
          Effect.mapError((err) => rpcError(`session:list failed: ${errMsg(err)}`)),
        ),
      );
    },

    async 'session:delete'(params: unknown): Promise<unknown> {
      const id = pickString(params, 'id');
      if (!id) return rpcError('session:delete requires { id: string }');
      return Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* agent.SessionStore;
          yield* store.archive(agent.makeSessionId(id));
          return { ok: true };
        }).pipe(
          Effect.provide(ctx),
          Effect.mapError((err) => rpcError(`session:delete failed: ${errMsg(err)}`)),
        ),
      );
    },

    async 'session:update'(params: unknown): Promise<unknown> {
      const id = pickString(params, 'id');
      const title = pickString(params, 'title');
      if (!id || !title) return rpcError('session:update requires { id: string, title: string }');
      return Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* agent.SessionStore;
          yield* store.updateTitle(agent.makeSessionId(id), title);
          return { ok: true };
        }).pipe(
          Effect.provide(ctx),
          Effect.mapError((err) => rpcError(`session:update failed: ${errMsg(err)}`)),
        ),
      );
    },

    // ─── session:status:* ────────────────────────────────────────

    async 'session:status:get'(params: unknown): Promise<unknown> {
      const sessionId = pickString(params, 'sessionId');
      if (!sessionId) return rpcError('session:status:get requires { sessionId: string }');
      return Effect.runPromise(
        Effect.gen(function* () {
          const svc = yield* SessionStatusService;
          const status = yield* svc.getStatus(sessionId as never);
          return { sessionId, status };
        }).pipe(
          Effect.provide(ctx),
          Effect.mapError((err) => rpcError(`session:status:get failed: ${errMsg(err)}`)),
        ),
      );
    },

    async 'session:status:subscribe'(params: unknown): Promise<unknown> {
      const sessionId = pickString(params, 'sessionId');
      if (!sessionId) return rpcError('session:status:subscribe requires { sessionId: string }');
      const port = getParentPort();
      Effect.runPromise(
        Effect.gen(function* () {
          const svc = yield* SessionStatusService;
          yield* svc.subscribe(sessionId as never, (status) => {
            if (port) {
              try {
                port.postMessage({
                  event: 'session:status:change',
                  payload: { sessionId, status },
                } satisfies SidecarEvent);
              } catch {}
            }
          });
        }).pipe(Effect.provide(ctx)),
      ).catch(() => {});
      return { ok: true, subscribed: true };
    },

    // ─── config:* ────────────────────────────────────────────────

    async 'config:get'(params: unknown): Promise<unknown> {
      const key = typeof params === 'string' ? params : undefined;
      return Effect.runPromise(
        Effect.gen(function* () {
          const cfg = yield* ConfigManager;
          const config = yield* cfg
            .getCurrent()
            .pipe(Effect.catchAllCause(() => Effect.succeed(null)));
          if (config === null) return key ? null : {};
          if (key) {
            const parts = key.split('.');
            let v: unknown = config;
            for (const p of parts) {
              v = (v as Record<string, unknown> | null | undefined)?.[p];
              if (v === undefined) break;
            }
            return v ?? null;
          }
          return config;
        }).pipe(Effect.provide(ctx)),
      );
    },

    async 'config:set'(params: unknown): Promise<unknown> {
      const key = pickString(params, 'key');
      if (!key) return rpcError('config:set requires { key: string, value: unknown }');
      const value = (params as { value?: unknown } | undefined)?.value;
      return Effect.runPromise(
        Effect.gen(function* () {
          const cfg = yield* ConfigManager;
          yield* cfg.set(key, value);
          return { ok: true };
        }).pipe(
          Effect.provide(ctx),
          Effect.catchAll((err) => Effect.succeed(rpcError(`config:set failed: ${errMsg(err)}`))),
        ),
      );
    },

    async 'config:reset'(): Promise<unknown> {
      // 重置 = 清除所有运行时覆盖 + 重新加载配置文件/ENV
      return Effect.runPromise(
        Effect.gen(function* () {
          const overrideStore = yield* ConfigOverrideStore;
          yield* overrideStore.clear();
          const cfg = yield* ConfigManager;
          yield* cfg.load({ skipEnvFile: false });
          return { ok: true };
        }).pipe(
          Effect.provide(ctx),
          Effect.catchAll((err) => Effect.succeed(rpcError(`config:reset failed: ${errMsg(err)}`))),
        ),
      );
    },

    // ─── provider:* ──────────────────────────────────────────────

    async 'provider:list'(): Promise<unknown> {
      return Effect.runPromise(
        Effect.gen(function* () {
          const registry = yield* provider.LLMProviderRegistry;
          const names = yield* registry.list();
          return names.map((id) => ({ id, name: id, enabled: true }));
        }).pipe(
          Effect.provide(ctx),
          Effect.mapError((err) => rpcError(`provider:list failed: ${errMsg(err)}`)),
        ),
      );
    },

    async 'provider:test'(params: unknown): Promise<unknown> {
      // 优先用 params.provider 指定，否则用当前 active
      const providerName = pickString(params, 'provider') ?? pickString(params, 'name');
      return Effect.runPromise(
        Effect.gen(function* () {
          const registry = yield* provider.LLMProviderRegistry;
          const svc = providerName
            ? yield* registry.get(providerName)
            : yield* registry.getActive();
          const testRequest = {
            model: { provider: svc.id, model: 'test' },
            messages: [{ role: 'user' as const, content: 'ping' }],
            systemPrompt: '',
            tools: [],
            stream: true,
            maxTokens: 1,
            temperature: 0,
          };
          yield* svc.generate(testRequest);
          return { ok: true, provider: svc.id };
        }).pipe(
          Effect.provide(ctx),
          Effect.catchAll((err) =>
            Effect.succeed(rpcError(`provider:test failed: ${errMsg(err)}`)),
          ),
        ),
      );
    },

    async 'provider:set-default'(params: unknown): Promise<unknown> {
      const providerName = pickString(params, 'provider') ?? pickString(params, 'name');
      if (!providerName) return rpcError('provider:set-default requires { provider: string }');
      return Effect.runPromise(
        Effect.gen(function* () {
          const registry = yield* provider.LLMProviderRegistry;
          // 先校验 provider 已注册（未注册抛 ProviderUnavailableError）
          yield* registry.get(providerName);
          yield* registry.setActive(providerName);
          const cfg = yield* ConfigManager;
          yield* cfg
            .set('provider', providerName)
            .pipe(
              Effect.catchAll((err) =>
                Effect.logError('[sidecar] provider:set-default config update failed', err),
              ),
            );
          // Task 8: 写回配置文件，确保下次启动恢复上次选择的 Provider
          yield* cfg
            .save()
            .pipe(
              Effect.catchAll((err) =>
                Effect.logError('[sidecar] provider:set-default save failed', err),
              ),
            );
          return { ok: true, provider: providerName };
        }).pipe(
          Effect.provide(ctx),
          Effect.catchAll((err) =>
            Effect.succeed(rpcError(`provider:set-default failed: ${errMsg(err)}`)),
          ),
        ),
      );
    },

    // ─── Task 7: Provider 配置 CRUD ──────────────────────────────
    // provider:set          新增/更新 provider 配置（写回文件）
    // provider:delete       删除 provider 配置（写回文件，复用 ConfigManager.deleteProvider）
    // provider:list-configs 返回 config.providers 完整对象（含 api_key 等字段）

    async 'provider:set'(params: unknown): Promise<unknown> {
      const id = pickString(params, 'id');
      const configObj = (params as { config?: unknown } | null)?.config;
      if (!id) return rpcError('provider:set requires { id: string, config: ProviderConfig }');
      if (!configObj || typeof configObj !== 'object') {
        return rpcError('provider:set requires { id: string, config: ProviderConfig }');
      }
      return Effect.runPromise(
        Effect.gen(function* () {
          const cfg = yield* ConfigManager;
          // 确保 ConfigManager 已加载（若 getCurrent 失败则调用 load）
          yield* cfg
            .getCurrent()
            .pipe(Effect.catchAll(() => cfg.load({ skipEnvFile: true })));
          // update 会把 { providers: { [id]: config } } 扁平化为点路径覆盖
          yield* cfg.update({ providers: { [id]: configObj } });
          // 写回 ~/.config/codepilot/config.json
          yield* cfg.save();
          // 刷新内存注册表，使新 provider 立即可用（best-effort，失败不阻断）
          const registry = yield* provider.LLMProviderRegistry;
          yield* registry.reloadFromConfig().pipe(
            Effect.catchAll((err) =>
              Effect.logError('[sidecar] provider:set reloadFromConfig failed', err),
            ),
          );
          return { ok: true, id };
        }).pipe(
          Effect.provide(ctx),
          Effect.catchAll((err) =>
            Effect.succeed(rpcError(`provider:set failed: ${errMsg(err)}`)),
          ),
        ),
      );
    },

    async 'provider:delete'(params: unknown): Promise<unknown> {
      const id = pickString(params, 'id');
      if (!id) return rpcError('provider:delete requires { id: string }');
      return Effect.runPromise(
        Effect.gen(function* () {
          const cfg = yield* ConfigManager;
          yield* cfg
            .getCurrent()
            .pipe(Effect.catchAll(() => cfg.load({ skipEnvFile: true })));
          // deleteProvider 内部会清空 active（若被删的是 active）并 save() 写回文件
          yield* cfg.deleteProvider(id);
          // 刷新内存注册表，移除已删除的 provider（best-effort，失败不阻断）
          const registry = yield* provider.LLMProviderRegistry;
          yield* registry.reloadFromConfig().pipe(
            Effect.catchAll((err) =>
              Effect.logError('[sidecar] provider:delete reloadFromConfig failed', err),
            ),
          );
          return { ok: true, id };
        }).pipe(
          Effect.provide(ctx),
          Effect.catchAll((err) =>
            Effect.succeed(rpcError(`provider:delete failed: ${errMsg(err)}`)),
          ),
        ),
      );
    },

    async 'provider:list-configs'(): Promise<unknown> {
      return Effect.runPromise(
        Effect.gen(function* () {
          const cfg = yield* ConfigManager;
          const config = yield* cfg
            .getCurrent()
            .pipe(Effect.catchAll(() => cfg.load({ skipEnvFile: true })));
          // config.providers 的 api_key 为 SafeSecret，序列化时会变成 '[REDACTED]'。
          // 手动遍历 providers，用 getSecretValue 还原 api_key 为真实字符串，
          // 供 UI 编辑表单使用。
          const providers = (config.providers ?? {}) as unknown as Record<string, Record<string, unknown>>;
          const encoded: Record<string, unknown> = {};
          for (const [id, pc] of Object.entries(providers)) {
            encoded[id] = {
              ...pc,
              api_key: security.getSecretValue(
                pc.api_key as Parameters<typeof security.getSecretValue>[0],
              ),
            };
          }
          return encoded;
        }).pipe(
          Effect.provide(ctx),
          Effect.catchAll((err) =>
            Effect.succeed(rpcError(`provider:list-configs failed: ${errMsg(err)}`)),
          ),
        ),
      );
    },

    // ─── tool:* ──────────────────────────────────────────────────

    async 'tool:list'(): Promise<unknown> {
      return Effect.runPromise(
        Effect.gen(function* () {
          // Task 1.7 (codebase-deep-slim-v2): V1 ToolRegistryService 已无工具注册，
          // 改为从 LocationRegistry.list() 获取 V2 ToolV2[] 并提取 name。
          const registry = yield* LocationRegistry;
          const tools = yield* registry.list();
          return tools.map((t) => Tool.info(t).name);
        }).pipe(
          Effect.provide(ctx),
          Effect.mapError((err) => rpcError(`tool:list failed: ${errMsg(err)}`)),
        ),
      );
    },

    // ─── llm:* ───────────────────────────────────────────────────

    async 'llm:complete'(params: unknown): Promise<unknown> {
      const p = params as
        | {
            messages?: Array<{ role: string; content: string }>;
            systemPrompt?: string;
            maxTokens?: number;
            temperature?: number;
          }
        | undefined;
      if (!p || !Array.isArray(p.messages)) {
        return rpcError('llm:complete requires { messages: Array<{role, content}> }');
      }
      return Effect.runPromise(
        Effect.gen(function* () {
          const registry = yield* provider.LLMProviderRegistry;
          const svc = yield* registry.getActive();
          const activeModel = yield* registry
            .getModel()
            .pipe(Effect.catchAll(() => Effect.succeed('default')));
          const request = {
            model: { provider: svc.id, model: activeModel },
            messages: p.messages!.map((m) => ({
              role: m.role as 'user' | 'assistant' | 'system' | 'tool',
              content: m.content,
            })),
            systemPrompt: p.systemPrompt ?? '',
            tools: [],
            stream: true,
            maxTokens: p.maxTokens ?? 1024,
            temperature: p.temperature ?? 0.7,
          };
          const events = yield* svc.generate(request);
          const text = events
            .filter((e: LLMEvent) => e._tag === 'TextDelta')
            .map((e: LLMEvent) => (e as { text: string }).text)
            .join('');
          return { ok: true, text, events: events.length };
        }).pipe(
          Effect.provide(ctx),
          Effect.catchAll((err) => Effect.succeed(rpcError(`llm:complete failed: ${errMsg(err)}`))),
        ),
      );
    },

    // ─── agent:* ─────────────────────────────────────────────────

    async 'agent:run'(params: unknown): Promise<unknown> {
      const p = params as
        | {
            prompt?: string;
            sessionId?: string;
            goalMode?: boolean;
            goal?: string;
          }
        | undefined;
      if (!p || typeof p.prompt !== 'string' || typeof p.sessionId !== 'string') {
        return rpcError(
          'agent:run requires { prompt: string, sessionId: string, goalMode?: boolean, goal?: string }',
        );
      }
      const { prompt, sessionId, goalMode, goal } = p;
      const port = getParentPort();

      Effect.runPromise(
        Effect.gen(function* () {
          const statusSvc = yield* SessionStatusService;
          yield* statusSvc.setStatus(sessionId as never, 'running');
          const svc = yield* agent.AgentLoopService;
          const stream = yield* svc.run({ userInput: prompt, sessionId, goalMode, goal });
          yield* stream.pipe(
            Stream.runForEach((ev) =>
              Effect.sync(() => {
                if (port) {
                  try {
                    port.postMessage({ event: 'agent:delta', payload: ev } satisfies SidecarEvent);
                  } catch {}
                }
              }),
            ),
          );
          yield* statusSvc.setStatus(sessionId as never, 'idle');
        }).pipe(Effect.provide(ctx)),
      )
        .then(() => {
          if (port) {
            try {
              port.postMessage({ event: 'agent:end' } satisfies SidecarEvent);
            } catch {}
          }
        })
        .catch((err) => {
          Effect.runPromise(
            Effect.gen(function* () {
              const statusSvc = yield* SessionStatusService;
              yield* statusSvc.setStatus(sessionId as never, 'error');
            }).pipe(Effect.provide(ctx)),
          ).catch(() => {});
          if (port) {
            const message = errMsg(err);
            try {
              port.postMessage({
                event: 'agent:error',
                payload: { message },
              } satisfies SidecarEvent);
            } catch {}
          }
        });

      return { ok: true, streamStarted: true };
    },
  };
}

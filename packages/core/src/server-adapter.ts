/**
 * ServerAdapter — 把 core/db 的 Service 桥接到 HTTP Server 的 Service Tag。
 */
import { Effect, Layer, Stream } from 'effect';
import { desc, eq } from 'drizzle-orm';
import { DrizzleDbService, schema } from './database';
import { Tool } from './tool-framework';
import { LocationRegistry } from './tools/registry';
import {
  ServerAgentRunner,
  ServerConfigStore,
  ServerError,
  ServerProviderRegistry,
  ServerSessionStore,
  ServerToolRegistry,
  type ServerAgentRunInput,
  type ServerProviderTestResult,
  type ServerSessionInfo,
  type ServerSessionMessage,
} from './http-server';
import { AgentLoopService, SessionStore, makeSessionId, type SessionId } from './agent';
import { ConfigManager } from './config/service';
import { LLMProviderRegistry } from './provider/service';

// ============================================================================
// 辅助函数
// ============================================================================

/** 把任意错误转成 ServerError。 */
function toServerError(err: unknown): ServerError {
  return new ServerError({
    message: err instanceof Error ? err.message : String(err),
  });
}

/** 把 string 转成 SessionId（branded，无运行时开销）。 */
function toSessionId(id: string): SessionId {
  return makeSessionId(id);
}

// ============================================================================
// ServerSessionStoreLive — 桥接 SessionStore + DrizzleDbService
// ============================================================================

/**
 * session.list / update / remove 直接访问 db（保持原 handlers 行为，
 * 返回的 JSON 形状与原实现一致）。
 * session.create / get / messages 通过 SessionStore（保持原行为）。
 */
export const ServerSessionStoreLive = Layer.effect(
  ServerSessionStore,
  Effect.gen(function* () {
    const store = yield* SessionStore;
    const dbService = yield* DrizzleDbService;
    const db = dbService.db;

    return ServerSessionStore.of({
      list: () =>
        Effect.tryPromise({
          try: () =>
            db
              .select({
                id: schema.session.id,
                title: schema.session.title,
                updatedAt: schema.session.updatedAt,
                createdAt: schema.session.createdAt,
              })
              .from(schema.session)
              .orderBy(desc(schema.session.updatedAt))
              .all(),
          catch: (e) => toServerError(e),
        }),

      create: () => store.create().pipe(Effect.mapError(toServerError)),

      get: (id: string) =>
        store.get(toSessionId(id)).pipe(
          Effect.map((info) => (info ?? null) as ServerSessionInfo | null),
          Effect.mapError(toServerError),
        ),

      update: (id: string, title: string) =>
        Effect.tryPromise({
          try: () =>
            db.update(schema.session).set({ title }).where(eq(schema.session.id, id)).run(),
          catch: (e) => toServerError(e),
        }),

      remove: (id: string) =>
        Effect.tryPromise({
          try: () =>
            db.transaction(async (tx) => {
              await tx
                .delete(schema.sessionMessage)
                .where(eq(schema.sessionMessage.sessionId, id))
                .run();
              await tx.delete(schema.sessionFile).where(eq(schema.sessionFile.sessionId, id)).run();
              await tx
                .delete(schema.sessionPermission)
                .where(eq(schema.sessionPermission.sessionId, id))
                .run();
              await tx.delete(schema.toolCall).where(eq(schema.toolCall.sessionId, id)).run();
              await tx.delete(schema.session).where(eq(schema.session.id, id)).run();
            }),
          catch: (e) => toServerError(e),
        }),

      messages: (id: string) =>
        store.context(toSessionId(id)).pipe(
          Effect.map((msgs) => msgs as unknown as ReadonlyArray<ServerSessionMessage>),
          Effect.mapError(toServerError),
        ),
    });
  }),
);

// ============================================================================
// ServerAgentRunnerLive — 桥接 AgentLoopService
// ============================================================================

export const ServerAgentRunnerLive = Layer.effect(
  ServerAgentRunner,
  Effect.gen(function* () {
    const svc = yield* AgentLoopService;

    return ServerAgentRunner.of({
      // svc.run 返回 Effect<Stream<AgentEvent, never, ToolRequirements>, never,
      //   SessionStore | AgentEventBus | ToolRequirements>。
      // Stream 与 Effect 都带 R 依赖，但这些依赖在调用方 fullLayer 中已提供
      // （handler 通过 Effect.provide(effect, ctx.layer) 消费，ctx.layer 是 fullLayer）。
      // 此处做类型擦除让 server handler 类型对齐：R=never 是类型层的"谎"，
      // 运行时由 ctx.layer 提供真实依赖。
      run: (input: ServerAgentRunInput) =>
        svc.run({
          userInput: input.userInput,
          sessionId: input.sessionId,
          goalMode: input.goalMode,
          goal: input.goal,
        }) as unknown as Effect.Effect<Stream.Stream<unknown, never, never>, ServerError, never>,
    });
  }),
);

// ============================================================================
// ServerConfigStoreLive — 桥接 ConfigManager
// ============================================================================

export const ServerConfigStoreLive = Layer.effect(
  ServerConfigStore,
  Effect.gen(function* () {
    const cfg = yield* ConfigManager;

    return ServerConfigStore.of({
      getCurrent: () =>
        cfg.getCurrent().pipe(
          Effect.mapError(toServerError),
          Effect.catchAll(() => Effect.succeed(null)),
        ),

      set: (key: string, value: unknown) =>
        cfg.set(key, value).pipe(Effect.mapError(toServerError)),

      reload: () =>
        cfg.load({ skipEnvFile: false }).pipe(Effect.asVoid, Effect.mapError(toServerError)),
    });
  }),
);

// ============================================================================
// ServerProviderRegistryLive — 桥接 LLMProviderRegistry
// ============================================================================

export const ServerProviderRegistryLive = Layer.effect(
  ServerProviderRegistry,
  Effect.gen(function* () {
    const registry = yield* LLMProviderRegistry;

    return ServerProviderRegistry.of({
      list: () => registry.list().pipe(Effect.mapError(toServerError)),

      test: (name: string | undefined): Effect.Effect<ServerProviderTestResult, ServerError> =>
        Effect.gen(function* () {
          const svc = name
            ? yield* registry.get(name).pipe(Effect.mapError(toServerError))
            : yield* registry.getActive().pipe(Effect.mapError(toServerError));

          return yield* svc
            .generate({
              model: { provider: svc.id, model: 'test' },
              messages: [{ role: 'user', content: 'ping' }],
              systemPrompt: '',
              tools: [],
              stream: true,
              maxTokens: 1,
              temperature: 0,
            })
            .pipe(
              Effect.map((): ServerProviderTestResult => ({ ok: true, provider: svc.id })),
              Effect.mapError((err): ServerProviderTestResult => ({
                ok: false,
                provider: svc.id,
                error: err instanceof Error ? err.message : String(err),
              })),
              // 把 mapError 产生的"成功值"提升回成功通道
              Effect.catchAll((result) => Effect.succeed(result)),
            );
        }),
    });
  }),
);

// ============================================================================
// ServerToolRegistryLive — 桥接 LocationRegistry（V2）
// ============================================================================

// Task 1.7 (codebase-deep-slim-v2): V1 ToolRegistryService 已无工具注册（V1 Layer 已删除），
// 改为从 LocationRegistry.list() 获取 V2 ToolV2[] 并提取 name 返回工具名列表。
export const ServerToolRegistryLive = Layer.effect(
  ServerToolRegistry,
  Effect.gen(function* () {
    const registry = yield* LocationRegistry;

    return ServerToolRegistry.of({
      list: () =>
        Effect.gen(function* () {
          const tools = yield* registry.list();
          return tools.map((t) => Tool.info(t).name);
        }).pipe(Effect.mapError(toServerError)),
    });
  }),
);

// ============================================================================
// 聚合 Layer
// ============================================================================

/**
 * ServerAdapterLive — 5 个适配 Layer 的聚合。
 *
 * 依赖（构建时需要）：
 * - SessionStore, DrizzleDbService（ServerSessionStoreLive）
 * - AgentLoopService（ServerAgentRunnerLive）
 * - ConfigManager（ServerConfigStoreLive）
 * - LLMProviderRegistry（ServerProviderRegistryLive）
 * - LocationRegistry（ServerToolRegistryLive）
 *
 * 调用方（cli/desktop）在 fullLayer 中 merge 此 Layer 后，
 * server handler 即可通过 ctx.layer 解析到 5 个 server Service Tag。
 */
export const ServerAdapterLive = Layer.mergeAll(
  ServerSessionStoreLive,
  ServerAgentRunnerLive,
  ServerConfigStoreLive,
  ServerProviderRegistryLive,
  ServerToolRegistryLive,
);

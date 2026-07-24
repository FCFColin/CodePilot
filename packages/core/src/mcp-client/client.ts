// MCP 客户端服务 — Effect Service
//
// 关键行为:
// 1. 工具命名: {server}__{tool} (双下划线)
// 2. stdio / streamable_http 双传输
// 3. 每服务器独立熔断器 (3 fail / 30s reset)
// 4. 重试 2 次 (指数退避 1-5s)，仅重试 Timeout/ConnectionError
// 5. 单次调用 30s 超时
// 6. SSRF 校验 (HTTP 模式)

import { Context, Effect, Layer, Ref } from 'effect';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { PinnedDnsService } from '@codepilot/security';
import {
  McpError,
  isMcpError,
  type McpClientStatus,
  type McpServerConfig,
  type McpServerConfigMap,
  type McpToolInfo,
  type McpToolResult,
  parseMcpToolName,
} from './types';
import { createClientTransport, type McpSsrfValidator } from './transport';
import {
  validateToolList,
  makeBreakerStore,
  isRetryable,
  retrySchedule,
  DEFAULT_CALL_TIMEOUT_MS,
  CLIENT_NAME,
  CLIENT_VERSION,
  type BreakerStore,
} from './breaker';

// ─── 内部状态 ───────────────────────────────────────────────────

interface ServerState {
  readonly client: Client;
  readonly transport: Transport;
  readonly tools: ReadonlyArray<McpToolInfo>;
}

// ─── SSRF 适配器 ────────────────────────────────────────────────

const pinnedDnsToSsrfValidator = (dns: typeof PinnedDnsService.Service): McpSsrfValidator => ({
  validateUrl: (url, allowedPorts) =>
    dns.validateUrlAgainstSsrf(url, allowedPorts).pipe(Effect.mapError((e) => e as unknown)),
});

// ─── 服务接口 ───────────────────────────────────────────────────

export interface McpClientInterface {
  readonly connectAll: () => Effect.Effect<
    Readonly<Record<string, ReadonlyArray<McpToolInfo>>>,
    McpError
  >;
  readonly connectServer: (
    name: string,
    config: McpServerConfig,
  ) => Effect.Effect<ReadonlyArray<McpToolInfo>, McpError>;
  readonly callTool: (
    prefixedName: string,
    args: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<McpToolResult, McpError>;
  readonly listAllTools: () => Effect.Effect<ReadonlyArray<McpToolInfo>, never>;
  readonly getStatus: () => Effect.Effect<McpClientStatus, never>;
  readonly reconnect: (name: string) => Effect.Effect<boolean, McpError>;
  readonly reconnectAll: () => Effect.Effect<number, McpError>;
  readonly disconnect: (name: string) => Effect.Effect<boolean, McpError>;
  readonly addServer: (name: string, config: McpServerConfig) => Effect.Effect<boolean, McpError>;
  readonly removeServer: (name: string) => Effect.Effect<boolean, McpError>;
  readonly disconnectAll: () => Effect.Effect<void, McpError>;
}

export class McpClientService extends Context.Tag('McpClientService')<
  McpClientService,
  McpClientInterface
>() {}

// ─── Live Layer ─────────────────────────────────────────────────

export interface McpClientOptions {
  readonly serverConfigs: McpServerConfigMap;
  readonly callTimeoutMs?: number;
}

export const McpClientLive = (
  options: McpClientOptions,
): Layer.Layer<McpClientService, never, PinnedDnsService> =>
  Layer.scoped(
    McpClientService,
    Effect.gen(function* () {
      const dns = yield* PinnedDnsService;
      const ssrf = pinnedDnsToSsrfValidator(dns);
      const callTimeout = options.callTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS;

      const configsRef = yield* Ref.make<Map<string, McpServerConfig>>(
        new Map(Object.entries(options.serverConfigs)),
      );
      const sessionsRef = yield* Ref.make<Map<string, ServerState>>(new Map());
      const failedRef = yield* Ref.make<Set<string>>(new Set());
      const breaker: BreakerStore = yield* makeBreakerStore();

      const connectServerInner = (
        name: string,
        config: McpServerConfig,
      ): Effect.Effect<ReadonlyArray<McpToolInfo>, McpError> =>
        Effect.gen(function* () {
          const transport = yield* createClientTransport(config, ssrf);
          const client = new Client(
            { name: CLIENT_NAME, version: CLIENT_VERSION },
            { capabilities: {} },
          );
          yield* Effect.tryPromise({
            try: () => client.connect(transport),
            catch: (e) =>
              McpError.connection(
                name,
                `connect failed: ${e instanceof Error ? e.message : String(e)}`,
                e,
              ),
          });
          const toolsResult = yield* Effect.tryPromise({
            try: () => client.listTools(),
            catch: (e) =>
              McpError.connection(
                name,
                `listTools failed: ${e instanceof Error ? e.message : String(e)}`,
                e,
              ),
          });
          const validated = validateToolList(
            name,
            toolsResult.tools as Array<{
              name: string;
              description?: string;
              inputSchema?: unknown;
            }>,
          );
          yield* Ref.update(sessionsRef, (m) => {
            const next = new Map(m);
            next.set(name, { client, transport, tools: validated });
            return next;
          });
          return validated;
        });

      const disconnectInner = (name: string): Effect.Effect<void, McpError> =>
        Effect.gen(function* () {
          const m = yield* Ref.get(sessionsRef);
          const session = m.get(name);
          if (!session) return;
          yield* Effect.tryPromise({
            try: () => session.client.close(),
            catch: (e) =>
              McpError.connection(
                name,
                `close failed: ${e instanceof Error ? e.message : String(e)}`,
                e,
              ),
          }).pipe(
            Effect.catchAllCause((cause) =>
              Effect.logWarning('[McpClient] disconnect close failed', {
                server: name,
                cause,
              }).pipe(Effect.andThen(Effect.void)),
            ),
          );
          yield* Ref.update(sessionsRef, (mm) => {
            const next = new Map(mm);
            next.delete(name);
            return next;
          });
        });

      const disconnectAllEffect: Effect.Effect<void, McpError> = Effect.gen(function* () {
        const m = yield* Ref.get(sessionsRef);
        for (const [, st] of m) {
          yield* Effect.tryPromise({
            try: () => st.client.close(),
            catch: (e) => new Error(`close failed: ${e instanceof Error ? e.message : String(e)}`),
          }).pipe(
            Effect.catchAllCause((cause) =>
              Effect.logWarning('[McpClient] disconnectAll close failed', { cause }).pipe(
                Effect.andThen(Effect.void),
              ),
            ),
          );
        }
        yield* Ref.update(sessionsRef, () => new Map());
        yield* Ref.update(failedRef, () => new Set());
      });

      yield* Effect.addFinalizer(() =>
        disconnectAllEffect.pipe(Effect.catchAllCause(() => Effect.void)),
      );

      return McpClientService.of({
        connectAll: () =>
          Effect.gen(function* () {
            const configs = yield* Ref.get(configsRef);
            const failed = yield* Ref.get(failedRef);
            if (failed.size === 0 && (yield* Ref.get(sessionsRef)).size > 0) {
              const m = yield* Ref.get(sessionsRef);
              const out: Record<string, ReadonlyArray<McpToolInfo>> = {};
              for (const [k, v] of m) out[k] = v.tools;
              return out;
            }
            const toConnect: Array<[string, McpServerConfig]> =
              (yield* Ref.get(sessionsRef)).size === 0
                ? Array.from(configs.entries())
                : Array.from(configs.entries()).filter(([k]) => failed.has(k));
            const results = yield* Effect.all(
              toConnect.map(([name, cfg]) =>
                Effect.either(connectServerInner(name, cfg)).pipe(
                  Effect.map((either) => ({ name, either })),
                ),
              ),
              { concurrency: 'unbounded' },
            );
            for (const { name, either } of results) {
              if (either._tag === 'Right') {
                yield* Ref.update(failedRef, (s) => {
                  const n = new Set(s);
                  n.delete(name);
                  return n;
                });
              } else {
                yield* Ref.update(failedRef, (s) => {
                  const n = new Set(s);
                  n.add(name);
                  return n;
                });
              }
            }
            const m = yield* Ref.get(sessionsRef);
            const out: Record<string, ReadonlyArray<McpToolInfo>> = {};
            for (const [k, v] of m) out[k] = v.tools;
            return out;
          }),

        connectServer: (name, config) =>
          Effect.gen(function* () {
            const tools = yield* connectServerInner(name, config);
            yield* Ref.update(failedRef, (s) => {
              const n = new Set(s);
              n.delete(name);
              return n;
            });
            return tools;
          }),

        callTool: (prefixedName, args) =>
          Effect.gen(function* () {
            const parsed = parseMcpToolName(prefixedName);
            if (!parsed) return yield* Effect.fail(McpError.toolNotFound(prefixedName));
            const { server, originalName } = parsed;
            yield* breaker.checkOpen(server, prefixedName);
            const sessions = yield* Ref.get(sessionsRef);
            const state = sessions.get(server);
            if (!state) return yield* Effect.fail(McpError.toolNotFound(prefixedName));

            const callEffect = Effect.tryPromise({
              try: () =>
                state.client.callTool({
                  name: originalName,
                  arguments: { ...(args as Record<string, unknown>) },
                }),
              catch: (e) =>
                McpError.execution(prefixedName, e instanceof Error ? e.message : String(e), e),
            }).pipe(
              Effect.timeout(callTimeout),
              Effect.mapError((e) =>
                e._tag === 'TimeoutException'
                  ? McpError.timeout(prefixedName, callTimeout)
                  : (e as McpError),
              ),
            );

            const result = yield* callEffect.pipe(
              Effect.retry(retrySchedule),
              Effect.catchAll((e) =>
                Effect.gen(function* () {
                  const msg = e instanceof Error ? e.message : String(e);
                  yield* breaker.recordFailure(server, msg);
                  if (isMcpError(e) && isRetryable(e)) return yield* Effect.fail(e);
                  return yield* Effect.fail(e as McpError);
                }),
              ),
            );

            yield* breaker.recordSuccess(server);

            const callResult = result as { isError?: boolean; content?: ReadonlyArray<unknown> };
            const content = (callResult.content ?? []) as ReadonlyArray<{
              type?: string;
              text?: string;
            }>;
            const texts: string[] = [];
            for (const item of content) {
              if (item.type === 'text' && typeof item.text === 'string') texts.push(item.text);
            }
            const output =
              texts.length > 0 ? texts.join('\n') : 'Tool executed successfully (no output)';

            return {
              output,
              isError: callResult.isError ?? false,
              server,
              tool: originalName,
              content: callResult.content,
            } satisfies McpToolResult;
          }),

        listAllTools: () =>
          Effect.gen(function* () {
            const m = yield* Ref.get(sessionsRef);
            const all: McpToolInfo[] = [];
            for (const v of m.values()) all.push(...v.tools);
            return all;
          }),

        getStatus: () =>
          Effect.gen(function* () {
            const configs = yield* Ref.get(configsRef);
            const sessions = yield* Ref.get(sessionsRef);
            const failed = yield* Ref.get(failedRef);
            const servers: Record<
              string,
              { connected: boolean; tools: number; lastError?: string }
            > = {};
            for (const name of configs.keys()) {
              const session = sessions.get(name);
              servers[name] = { connected: !!session, tools: session?.tools.length ?? 0 };
              if (failed.has(name)) {
                const b = yield* breaker.get(name);
                servers[name].lastError = b.lastError;
              }
            }
            return { connected: sessions.size > 0, servers } satisfies McpClientStatus;
          }),

        reconnect: (name) =>
          Effect.gen(function* () {
            const failed = yield* Ref.get(failedRef);
            if (!failed.has(name)) return false;
            const configs = yield* Ref.get(configsRef);
            const cfg = configs.get(name);
            if (!cfg) return false;
            const either = yield* Effect.either(connectServerInner(name, cfg));
            if (either._tag === 'Left') {
              yield* Ref.update(failedRef, (s) => {
                const n = new Set(s);
                n.add(name);
                return n;
              });
              return false;
            }
            yield* Ref.update(failedRef, (s) => {
              const n = new Set(s);
              n.delete(name);
              return n;
            });
            return true;
          }),

        reconnectAll: () =>
          Effect.gen(function* () {
            const failed = yield* Ref.get(failedRef);
            if (failed.size === 0) return 0;
            const names = Array.from(failed);
            const configs = yield* Ref.get(configsRef);
            const results = yield* Effect.all(
              names.map((name) => {
                const cfg = configs.get(name);
                if (!cfg) return Effect.succeed({ name, ok: false });
                return Effect.either(connectServerInner(name, cfg)).pipe(
                  Effect.map((either) => ({ name, ok: either._tag === 'Right' })),
                );
              }),
              { concurrency: 'unbounded' },
            );
            let okCount = 0;
            for (const { name, ok } of results) {
              if (ok) {
                yield* Ref.update(failedRef, (s) => {
                  const n = new Set(s);
                  n.delete(name);
                  return n;
                });
                okCount++;
              }
            }
            return okCount;
          }),

        disconnect: (name) =>
          Effect.gen(function* () {
            const m = yield* Ref.get(sessionsRef);
            if (!m.has(name)) return false;
            yield* disconnectInner(name);
            yield* Ref.update(failedRef, (s) => {
              const n = new Set(s);
              n.delete(name);
              return n;
            });
            return true;
          }),

        addServer: (name, config) =>
          Effect.gen(function* () {
            yield* Ref.update(configsRef, (m) => {
              const n = new Map(m);
              n.set(name, config);
              return n;
            });
            const either = yield* Effect.either(connectServerInner(name, config));
            if (either._tag === 'Left') {
              yield* Ref.update(failedRef, (s) => {
                const n = new Set(s);
                n.add(name);
                return n;
              });
              return false;
            }
            return true;
          }),

        removeServer: (name) =>
          Effect.gen(function* () {
            yield* disconnectInner(name);
            yield* Ref.update(configsRef, (m) => {
              const n = new Map(m);
              n.delete(name);
              return n;
            });
            yield* Ref.update(failedRef, (s) => {
              const n = new Set(s);
              n.delete(name);
              return n;
            });
            return true;
          }),

        disconnectAll: () => disconnectAllEffect,
      });
    }),
  );

// ─── Test Layer ─────────────────────────────────────────────────

export const makeTestLayer = (
  tools: Readonly<Record<string, ReadonlyArray<McpToolInfo>>>,
  callImpl?: (
    server: string,
    originalName: string,
    args: Record<string, unknown>,
  ) => Effect.Effect<ReadonlyArray<{ type: string; text: string }>, McpError>,
): Layer.Layer<McpClientService> =>
  Layer.sync(McpClientService, () => {
    const sessions = new Map<string, ServerState>();
    for (const [name, list] of Object.entries(tools)) {
      sessions.set(name, {
        client: null as unknown as Client,
        transport: null as unknown as Transport,
        tools: list,
      });
    }
    return McpClientService.of({
      connectAll: () => Effect.succeed(tools as Record<string, ReadonlyArray<McpToolInfo>>),
      connectServer: (name) => Effect.succeed(tools[name] ?? []),
      callTool: (prefixed, args) =>
        Effect.gen(function* () {
          const parsed = parseMcpToolName(prefixed);
          if (!parsed) return yield* Effect.fail(McpError.toolNotFound(prefixed));
          const { server, originalName } = parsed;
          const list = tools[server];
          if (!list) return yield* Effect.fail(McpError.toolNotFound(prefixed));
          const found = list.find((t) => t.originalName === originalName);
          if (!found) return yield* Effect.fail(McpError.toolNotFound(prefixed));
          const content = callImpl
            ? yield* callImpl(server, originalName, { ...args })
            : [{ type: 'text', text: `ok:${originalName}` }];
          const text = content.map((c) => c.text).join('\n');
          return {
            output: text,
            isError: false,
            server,
            tool: originalName,
            content,
          } satisfies McpToolResult;
        }),
      listAllTools: () => Effect.succeed(Object.values(tools).flat()),
      getStatus: () =>
        Effect.succeed({
          connected: Object.keys(tools).length > 0,
          servers: Object.fromEntries(
            Object.entries(tools).map(([k, v]) => [k, { connected: true, tools: v.length }]),
          ),
        }),
      reconnect: () => Effect.succeed(true),
      reconnectAll: () => Effect.succeed(0),
      disconnect: () => Effect.succeed(true),
      addServer: () => Effect.succeed(true),
      removeServer: () => Effect.succeed(true),
      disconnectAll: () => Effect.void,
    });
  });

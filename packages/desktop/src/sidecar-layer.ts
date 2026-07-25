// sidecar-layer.ts — Sidecar Layer 构建 + ToolRegistry 桥接

import { Context, Effect, Layer, Scope } from 'effect';
import { makeDrizzleDbLive } from '@codepilot/core';
import { SecurityLive } from '@codepilot/security';
import {
  agent,
  provider,
  BuiltinToolsV2Layer,
  LocationRegistry,
  LocationRegistryLive,
  makeToolRegistryFromV2,
  ToolExecutorServiceLive,
  ToolRegistryLive,
  ToolRegistryService,
  ConfigManager,
  ConfigManagerLive,
  ConfigOverrideStoreLive,
  ServerSessionStoreLive,
  ServerAgentRunnerLive,
  ServerConfigStoreLive,
  ServerProviderRegistryLive,
  ServerToolRegistryLive,
  SessionStatusLive,
  TelemetryLive,
  TelemetryNoopLive,
  TelemetryOtlpLive,
  createAppBase,
  resolveDbUrl,
  type ToolContext,
} from '@codepilot/core';

import { makeChatAdapter } from './llm-adapter';

// ─── ToolRegistry 桥接 (Effect → 同步) ──────────────────────────

const EMPTY_TOOL_CONTEXT: ToolContext = {
  sessionID: '',
  agentID: '',
  messageID: '',
  toolCallID: '',
};

function makeSidecarToolRegistry(): {
  readonly registry: agent.ToolRegistry;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly init: (ctx: Context.Context<any>) => Effect.Effect<void, never, never>;
} {
  let cache: ReadonlyArray<agent.ToolDefinition> = [];

  const registry: agent.ToolRegistry = {
    list: () => cache,
    get: (name) => cache.find((t) => t.name === name),
    filterByPolicy: (opts) =>
      opts.readonly ? cache.filter((t) => t.isReadOnly?.({}) ?? false) : Array.from(cache),
    formatToolsForLLM: () =>
      cache.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema ?? { type: 'object', properties: {} },
      })),
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const init = (ctx: Context.Context<any>): Effect.Effect<void, never, never> =>
    Effect.gen(function* () {
      // Task 1.7 (codebase-deep-slim-v2): 从 LocationRegistry 获取 V2 ToolV2[],
      // 通过 makeToolRegistryFromV2 桥接为 V1 ToolDefinition stub 数组填充 cache。
      // baseLayer (createAppBase) 已装配 V2 Layer 到 LocationRegistry。
      const locationRegistry = yield* LocationRegistry;
      const v2Tools = yield* locationRegistry.list();
      const v1Registry = makeToolRegistryFromV2(v2Tools);
      cache = v1Registry.list();
      yield* Effect.log(`[sidecar] ToolRegistry bridged: ${cache.length} tools`);
    }).pipe(
      Effect.provide(ctx),
      Effect.catchAllCause((cause) => Effect.logError('[sidecar] ToolRegistry init failed', cause)),
    );

  return { registry, init };
}

let sidecarToolBundle: ReturnType<typeof makeSidecarToolRegistry> | null = null;

export async function initSidecarToolRegistry(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx: Context.Context<any>,
): Promise<void> {
  const bundle = sidecarToolBundle;
  if (!bundle) return;
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* bundle.init(ctx);
      // Task 1.5 修复：将 V2 桥接的 stub ToolDefinition 同步注册到 V1 ToolRegistryService，
      // 使 ToolExecutorServiceLive.execute 能按 name 找到工具（走 Tool.settle 路径）。
      const tools = bundle.registry.list();
      const registry = yield* ToolRegistryService;
      yield* Effect.forEach(tools, (tool) => registry.register(tool), { discard: true });
      yield* Effect.log(`[sidecar] ToolRegistryService filled: ${tools.length} tools`);
    }).pipe(Effect.provide(ctx)),
  );
}

function makeSidecarAgentLoopLayer() {
  sidecarToolBundle = makeSidecarToolRegistry();
  return agent.makeAgentLoopLive({
    provider: makeChatAdapter(),
    toolRegistry: sidecarToolBundle.registry,
    // P1-25d 修复: SessionRunner 要求 defaultModelId 非空，否则报
    // "No model is selected for this session" 并使 agent:run 流仅发出 error+turn_end。
    // 与 subagent/coordinator.ts 一致，使用 "deepseek-chat" 作为兜底默认模型；
    // 真实 provider/model 由 LLMProviderRegistry.getActive() 在 stream 时解析。
    modelId: 'deepseek-chat',
  });
}

// ─── DB path — 共享 resolveDbUrl (core/runtime.ts) ────────────────

// ─── V2 工具注册层 — 供 buildSidecarLayer / buildTestSidecarLayer 共用 ────

/**
 * V2 工具注册 Layer — 注册 BuiltinToolsV2 到 LocationRegistry。
 *
 * Task 8/11 (v2-cleanup-activate-v1): 接通 opaque Tool V2。
 * 与 legacy ToolRegistry 桥接并行，V2 工具通过 LocationRegistry 解析。
 */
function makeV2ToolsLayer() {
  return Layer.provideMerge(BuiltinToolsV2Layer, LocationRegistryLive);
}

// ─── Layer 构建 ─────────────────────────────────────────────────

// unify-entry-layer-v1: buildSidecarLayer 改用扩展后的 createAppBase，获得全部工具+服务。
// createAppBase 已装配: builtin V1+V2 + extended + advanced + 7 Service
// + LocationRegistry + SecurityLive + AuditLogService。
// desktop 仅保留特有装配: ConfigManager + LLMProviderRegistry + AgentLoop + SessionStatus + ServerAdapter。
//
// P1-4: otlp 选项条件注入 TelemetryOtlpLive（有 endpoint）或 TelemetryNoopLive（无）。
//   - TelemetryOtlpLive 提供 TelemetryBackendTag；TelemetryLive() 提供 TelemetryService（依赖 Backend）。
//   - 组合: Layer.provideMerge(TelemetryLive(), TelemetryOtlpLive(cfg)) → TelemetryService + Backend
//   - 未配置 endpoint 时回退 TelemetryNoopLive（直接提供 TelemetryService，no-op，零行为变化）。
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function buildSidecarLayer(options?: {
  readonly dbPath?: string;
  readonly otlp?: { readonly endpoint: string; readonly headers?: Readonly<Record<string, string>> };
}): Promise<Layer.Layer<any, any, never>> {
  // unify-db-v1: 与 CLI 共享 codepilot.db（schema 已由 drizzle-kit push 创建）。
  // 原 resolveDbUrl('sidecar.db') + skipMigrations: true 会创建 0 字节空文件无 schema,
  // 导致 session:list 查询失败。改用 codepilot.db, skipMigrations: true 保留（schema 已存在）。
  const dbUrl = options?.dbPath ? `file:${options.dbPath}` : resolveDbUrl('codepilot.db');

  // P1-4: 条件构建 telemetryLayer。endpoint 非空时装配 OTLP 后端，否则 no-op。
  // TelemetryLive() 提供 TelemetryService（依赖 TelemetryBackendTag），
  // TelemetryOtlpLive() 提供 TelemetryBackendTag；provideMerge 组合后 R=never。
  // TelemetryNoopLive 直接提供 TelemetryService（R=never）。
  // 注：Layer 第一个类型参数（provides）为逆变，Layer<TelemetryService> 不能直接赋值给
  // Layer<unknown>，故用 as unknown as 强制转换（与 createAppBase 内部 as AnyLayer 模式一致）。
  const telemetryLayer = options?.otlp?.endpoint
    ? Layer.provideMerge(
        TelemetryLive(),
        TelemetryOtlpLive({ endpoint: options.otlp.endpoint, headers: options.otlp.headers }),
      )
    : TelemetryNoopLive;

  // createAppBase 统一装配（subAgentProvider 用 makeChatAdapter 延迟解析 LLMProviderRegistry）
  const baseLayer = await createAppBase({
    dbUrl,
    skipMigrations: true,
    subAgentProvider: makeChatAdapter(),
    telemetryLayer: telemetryLayer as unknown as Layer.Layer<unknown>,
  });
  const configLayer = Layer.provide(ConfigManagerLive, ConfigOverrideStoreLive);
  // P0-5 fix: makeAgentLoopLive requires SessionStore | AgentEventBus | DrizzleDbService.
  // Wrap with Layer.provide to inject AgentEventBusLive (same as cli/app.ts line 198).
  const agentLoopLayer = Layer.provide(
    makeSidecarAgentLoopLayer(),
    Layer.mergeAll(baseLayer, agent.AgentEventBusLive),
  );
  const providerLayer = Layer.provideMerge(provider.LLMProviderRegistryLive, configLayer);

  // P5-2/fix-launcher-rendering: ServerAdapterLive 内部 5 个 sub-Layer 在 build
  // 阶段各自 yield* 不同的 core Service（SessionStore/AgentLoopService/ConfigManager
  // /LLMProviderRegistry/LocationRegistry）。Effect 3.21 + electron-vite bundle 下
  // Layer.mergeAll 不保证按依赖顺序构建，ServerAdapterLive 可能先于 baseLayer /
  // agentLoopLayer / providerLayer 构建，导致 "Service not found: SessionStore"
  // 或 "Service not found: AgentLoopService"。
  //
  // 方案 B（拆开 ServerAdapterLive）：把 5 个 sub-Layer 各自用 Layer.provide 显式
  // 注入其构建期依赖，确保每个 sub-Layer 构建时能解析到所需 Service。
  // Layer.provide(inner, outer) 结果只暴露 inner 的 provides，所以仍需在最终
  // mergeAll 中包含 baseLayer / agentLoopLayer / providerLayer 来对外暴露这些 Service
  // （供 AgentLoopService 等消费者使用）。
  const serverAdapterLayer = Layer.mergeAll(
    Layer.provide(ServerSessionStoreLive, baseLayer),
    Layer.provide(ServerAgentRunnerLive, agentLoopLayer),
    Layer.provide(ServerConfigStoreLive, configLayer),
    Layer.provide(ServerProviderRegistryLive, providerLayer),
    Layer.provide(ServerToolRegistryLive, baseLayer),
  );

  // server-decouple-pure-v1: merge ServerAdapterLive，把 core/db Service
  // 桥接到 @codepilot/server 的 Service Tag（供 HTTP handler 消费）。
  // baseLayer（createAppBase）已提供 DrizzleDbService + SessionStore + 全套工具+服务，
  // providerLayer 已提供 LLMProviderRegistry + ConfigManager，
  // agentLoopLayer 已提供 AgentLoopService — 满足 ServerAdapterLive 全部依赖。
  // Task 1.5 (codebase-deep-slim-v2): 注入 ToolExecutorServiceLive 激活 V2 路径
  // （baseLayer 已提供 LocationRegistry + SecurityService 满足其依赖）。
  return Layer.mergeAll(
    baseLayer,
    providerLayer,
    agentLoopLayer,
    // P0-5 fix: AgentEventBusLive 必须在最终 mergeAll 中暴露，
    // 否则 AgentLoopService.run 的 R 通道找不到 AgentEventBus。
    // 与 cli/app.ts line 200 对齐。
    agent.AgentEventBusLive,
    SessionStatusLive,
    serverAdapterLayer,
    // Task 1.7: ToolExecutorServiceLive 构建期强依赖 ToolRegistryService，用 provideMerge 注入 ToolRegistryLive。
    // ToolRegistryService 为空（V2 工具已通过 createAppBase 注册到 LocationRegistry）。
    Layer.provideMerge(ToolExecutorServiceLive, ToolRegistryLive),
  ) as unknown as Layer.Layer<any, any, never>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function buildTestSidecarLayer(): Layer.Layer<any, any, never> {
  // Task 1.7: V1 BuiltinToolsLayer + ToolRegistryLive 已删除，改用 V2 LocationRegistry
  const toolsLayer = Layer.provideMerge(BuiltinToolsV2Layer, LocationRegistryLive);
  // P1-21: Layer.provide 会消费内层 provides（ConfigOverrideStore 不向外暴露），
  // 导致 sidecar-rpc.test.ts 的 config:reset 测试找不到 ConfigOverrideStore。
  // 改用 Layer.provideMerge：既把 ConfigOverrideStoreLive 注入 ConfigManagerLive 构建期，
  // 又向外暴露 ConfigOverrideStore（且 ConfigOverrideStoreLive 只构造一次，内外共用同一 Ref）。
  const configLayer = Layer.provideMerge(ConfigManagerLive, ConfigOverrideStoreLive);
  const v2ToolsLayer = makeV2ToolsLayer();

  // P0-5 修复: makeAgentLoopLive 的 R 通道要求 SessionStore | AgentEventBus | DrizzleDbService。
  // Layer.mergeAll 不自动解析跨 Layer 依赖，必须用 Layer.provide 显式注入：
  // - agent.SessionStoreTestLive: in-memory SessionStore
  // - agent.AgentEventBusTestLive: in-memory 事件总线（无 finalizer，测试用）
  // - makeDrizzleDbLive({ skipMigrations: true }): :memory: SQLite，跳过 migrations，
  //   仅满足 Layer 构建期类型解析（SessionStoreTestLive 实际用 in-memory Map，不消费 db）
  const baseDepsLayer = Layer.mergeAll(
    agent.SessionStoreTestLive,
    agent.AgentEventBusTestLive,
    makeDrizzleDbLive({ skipMigrations: true }),
  );

  // agentLoopLayer 依赖 baseDepsLayer，用 Layer.provide 显式注入 SessionStore/EventBus/Db
  const agentLoopLayer = Layer.provide(makeSidecarAgentLoopLayer(), baseDepsLayer);

  return Layer.mergeAll(
    baseDepsLayer,
    agentLoopLayer,
    toolsLayer,
    configLayer,
    provider.LLMProviderRegistryFallbackLive,
    SessionStatusLive,
    v2ToolsLayer,
    // P1-25d 修复: bash/edit/read 等内置工具的 execute 强依赖 SandboxService
    // (Task 1.4: 不再 serviceOption 降级)。原 buildTestSidecarLayer 未装配
    // SecurityLive，导致 sidecar-e2e 工具执行报 "Tool execution failed"。
    // 与生产 buildSidecarLayer (经 createAppBase) 对齐，装配 SecurityLive。
    SecurityLive({ sandbox: { workspaceRoot: process.cwd() } }),
    // Task 1.7 + 1.5: ToolExecutorServiceLive 构建期强依赖 ToolRegistryService，
    // 用 Layer.provideMerge 把 ToolRegistryLive 提供给 ToolExecutorServiceLive。
    // ToolRegistryService 为空（V2 工具已通过 BuiltinToolsV2Layer 注册到 LocationRegistry）。
    // SecurityService 在 execute 时从外部环境（SecurityLive）获取。
    Layer.provideMerge(ToolExecutorServiceLive, ToolRegistryLive),
  ) as unknown as Layer.Layer<any, any, never>;
}

// ─── 共享 MemoMap — 跨 handler 调用缓存 Layer 构建结果 ────────────
//
// P0-5 修复：原 memoizeSidecarLayer 使用 Layer.memoize，在 Effect 3.21 下
// 存在服务丢失问题（Service not found: SessionStore）。
// 改用 Layer.buildWithMemoMap（与 test-effect-factory.ts 一致），
// 通过进程级共享 MemoMap 缓存 Layer 构建结果，确保多次 Effect.provide(ctx)
// 共享同一份服务实例（SessionStore / ToolRegistry / LLMProviderRegistry 等）。

const sidecarMemoMap = Effect.runSync(Layer.makeMemoMap);

/**
 * 构建 Sidecar Layer 为持久 Context（跨 handler 调用共享服务实例）。
 *
 * 返回值是已构建的 Context，可直接用于 `Effect.provide(ctx)`。
 * Scope 不显式关闭（与 sidecar 进程生命周期一致），finalizer 由进程退出回收。
 */
export async function memoizeSidecarLayer(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  layer: Layer.Layer<any, any, never>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<Context.Context<any>> {
  return Effect.runPromise(
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      // 注：scope 不显式关闭，与 sidecar 进程生命周期一致。
      // buildWithMemoMap 通过共享 MemoMap 缓存服务实例，跨多次 provide 复用。
      const ctx = yield* Layer.buildWithMemoMap(layer, sidecarMemoMap, scope);
      return ctx;
    }),
  );
}

export async function loadSidecarConfig(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx: Context.Context<any>,
): Promise<void> {
  await Effect.runPromise(
    Effect.gen(function* () {
      const cfg = yield* ConfigManager;
      yield* cfg.load({ skipEnvFile: false }).pipe(Effect.catchAll(() => Effect.void));
    }).pipe(Effect.provide(ctx)),
  );
}

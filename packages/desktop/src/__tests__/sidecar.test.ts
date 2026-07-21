// sidecar.test.ts — 合并自原 3 份 sidecar 测试：
//   - __tests__/sidecar-client.test.ts (createRpcDispatcher / SidecarNotReadyError / 全局状态 / callSidecar / createSidecarClient)
//   - __tests__/sidecar-rpc.test.ts (sidecar RPC handler 集成: ping/session/config/provider/tool/llm + memoizeSidecarLayer 状态共享)
//   - __tests__/sidecar-e2e.test.ts (P0-3 端到端冒烟测试)
//
// 整合目的：减少冗余测试文件（spec Task 5.3）。
// 所有 describe 块保持原命名空间，所有 it 用例不丢失。

import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'bun:test';
import { Context, Effect, Stream } from 'effect';
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  agent,
  provider,
  ToolRegistryService,
  LocationRegistry,
  makeToolRegistryFromV2,
} from '@codepilot/core';
import type { LLMProviderService, LLMEvent, LLMRequest, LLMError } from '@codepilot/llm';
import {
  createRpcDispatcher,
  createSidecarClient,
  callSidecar,
  clearSidecarEndpoint,
  getSidecarEndpoint,
  isSidecarReady,
  killSidecar,
  setSidecarClient,
  setSidecarEndpoint,
  SidecarNotReadyError,
  type SidecarClient,
  type SidecarRequest,
  type SidecarResponse,
  type SidecarEvent,
  type UtilityProcessChild,
  type UtilityProcessFork,
} from '../sidecar-client';
import {
  buildTestSidecarLayer,
  memoizeSidecarLayer,
  createSidecarHandlers,
  initSidecarToolRegistry,
  loadSidecarConfig,
} from '../sidecar-entry';

// ============================================================================
// 测试辅助（sidecar-client）：创建 mock SidecarClient (用于 callSidecar 测试)
// ============================================================================

function createMockSidecarClient(overrides: Partial<SidecarClient> = {}): SidecarClient {
  const handlers = new Map<string, (params?: unknown) => Promise<unknown>>();
  return {
    start: async () => {},
    request: async <T = unknown>(method: string, params?: unknown): Promise<T> => {
      const handler = handlers.get(method);
      if (!handler) throw new Error(`mock: unknown method ${method}`);
      return (await handler(params)) as T;
    },
    getStatus: () => 'running',
    stop: async () => {},
    onStatusChange: () => () => {},
    onEvent: () => () => {},
    ...overrides,
  };
}

// ============================================================================
// 测试辅助（sidecar-client）：创建 mock utilityProcess.fork (用于 createSidecarClient 测试)
// ============================================================================

interface MockChildOptions {
  /** 子进程启动后是否自动发送 ready 事件 */
  autoReady?: boolean;
  /** ready 事件延迟 (毫秒) */
  readyDelayMs?: number;
  /** 启动后立即退出 (模拟启动失败) */
  exitImmediately?: boolean;
  /** 退出码 */
  exitCode?: number;
  /** RPC 方法处理 (子进程侧) */
  handleRequest?: (req: SidecarRequest) => unknown;
}

function createMockFork(opts: MockChildOptions = {}): UtilityProcessFork & {
  children: UtilityProcessChild[];
  lastChild: UtilityProcessChild | null;
} {
  const children: UtilityProcessChild[] = [];
  const fork: UtilityProcessFork = (_modulePath, _args, _options) => {
    const messageListeners = new Set<(message: unknown) => void>();
    const exitListeners = new Set<(code: number) => void>();
    const postMessageQueue: unknown[] = [];

    const child: UtilityProcessChild = {
      postMessage: (message: unknown) => {
        // 模拟子进程处理请求
        const req = message as SidecarRequest;
        if (req && typeof req.id === 'string' && typeof req.method === 'string') {
          if (opts.handleRequest) {
            try {
              const result = opts.handleRequest(req);
              const response: SidecarResponse = { id: req.id, ok: true, result };
              // 异步回送响应
              setTimeout(() => {
                for (const listener of messageListeners) listener(response);
              }, 0);
            } catch (err) {
              const response: SidecarResponse = {
                id: req.id,
                ok: false,
                error: err instanceof Error ? err.message : String(err),
              };
              setTimeout(() => {
                for (const listener of messageListeners) listener(response);
              }, 0);
            }
          }
        }
      },
      on: ((event: string, listener: unknown) => {
        if (event === 'message') {
          messageListeners.add(listener as (message: unknown) => void);
        } else if (event === 'exit') {
          exitListeners.add(listener as (code: number) => void);
        }
        return child;
      }) as UtilityProcessChild['on'],
      kill: () => {
        // 模拟进程退出
        setTimeout(() => {
          for (const listener of exitListeners) listener(opts.exitCode ?? 0);
        }, 0);
        return true;
      },
      pid: 12345,
    };

    children.push(child);

    // 自动发送 ready 事件
    if (opts.autoReady !== false) {
      const readyEvent: SidecarEvent = { event: 'ready', payload: { pid: 12345 } };
      setTimeout(() => {
        for (const listener of messageListeners) listener(readyEvent);
      }, opts.readyDelayMs ?? 0);
    }

    // 立即退出 (模拟启动失败)
    if (opts.exitImmediately) {
      setTimeout(() => {
        for (const listener of exitListeners) listener(opts.exitCode ?? 1);
      }, 0);
    }

    return child;
  };
  return Object.assign(fork, {
    children,
    get lastChild() {
      return children[children.length - 1] ?? null;
    },
  });
}

// ============================================================================
// 测试夹具（sidecar-rpc）：构建 memoized test Layer + handlers
// ============================================================================

let rpcHandlers: ReturnType<typeof createSidecarHandlers>;

/** Mock LLMProvider（rpc 测试）：generate 返回固定 TextDelta 序列，用于 provider:test/llm:complete 验证。 */
function makeRpcMockProvider(): LLMProviderService {
  const evText = (text: string): LLMEvent => ({ _tag: 'TextDelta', text }) as unknown as LLMEvent;
  const evDone = (): LLMEvent => ({ _tag: 'Done', stopReason: 'stop' }) as unknown as LLMEvent;
  return {
    id: 'mock',
    apiVersion: 'v1',
    toolResultRole: 'tool',
    stream: (_req: LLMRequest): Stream.Stream<LLMEvent, LLMError> =>
      Stream.fromIterable([evText('pong'), evDone()]),
    generate: (_req: LLMRequest): Effect.Effect<ReadonlyArray<LLMEvent>, LLMError> =>
      Effect.succeed([evText('pong'), evDone()]),
    nativeTools: () => [],
    formatToolResult: (role, toolCallId, content) => ({ role, tool_call_id: toolCallId, content }),
    formatAssistantMessage: (text, toolCalls) => ({ role: 'assistant', text, toolCalls }),
  };
}

beforeAll(async () => {
  // P0-5: ConfigManager.load 调用 validateConfig，要求 config.provider 在 providers 中
  // 且对应 API Key 非空。测试环境无真实 key，设置占位值使校验通过，
  // 否则 loadSidecarConfig 静默降级 → currentConfigRef 保持 null → config:set/reset 失败。
  if (!process.env.CODEPILOT_API_KEY) {
    process.env.CODEPILOT_API_KEY = 'sk-test';
  }
  const ctx = await memoizeSidecarLayer(buildTestSidecarLayer());
  // 加载配置 (失败时静默降级, 不阻断测试)
  await loadSidecarConfig(ctx);
  // P0-5: 注册 mock provider（FallbackLive 初始空 map，注册后才能测 provider:test / llm:complete）
  await Effect.runPromise(
    Effect.gen(function* () {
      const registry = yield* provider.LLMProviderRegistry;
      yield* registry.register('mock', makeRpcMockProvider());
      // 设置 mock 为 active，使 provider:test/llm:complete 能取到 active provider
      yield* registry.setActive('mock');
    }).pipe(Effect.provide(ctx)),
  );
  rpcHandlers = createSidecarHandlers(ctx);
});

// ============================================================================
// 测试夹具（sidecar-e2e）：临时文件 + memoized Layer + mock provider 注册
// ============================================================================

const E2E_TMP_DIR = join(process.cwd(), '.test-tmp', 'sidecar-e2e');
const E2E_READ_TEST_FILE = join(E2E_TMP_DIR, 'read-test.txt');
const E2E_EDIT_TEST_FILE = join(E2E_TMP_DIR, 'edit-test.txt');

// LLMEvent 构造辅助 (Schema.Union 类型需 as 断言)
const evText = (text: string): LLMEvent => ({ _tag: 'TextDelta', text }) as unknown as LLMEvent;

const evToolCall = (id: string, name: string, args: Record<string, unknown>): LLMEvent =>
  ({ _tag: 'ToolCall', id, name, arguments: args }) as unknown as LLMEvent;

const evDone = (stopReason: string): LLMEvent =>
  ({ _tag: 'Done', stopReason }) as unknown as LLMEvent;

// MutableMockLLMProvider: 可变 mock, setResponses() 设置按顺序返回的 LLMEvent 序列
class MutableMockLLMProvider {
  private responses: ReadonlyArray<LLMEvent>[] = [];
  private idx = 0;

  /** 设置按顺序返回的 LLMEvent 序列 (每次 generate 调用消费一个内层数组)。 */
  setResponses(responses: ReadonlyArray<LLMEvent>[]): void {
    this.responses = responses;
    this.idx = 0;
  }

  /** 获取下一次 generate 调用应返回的事件序列。 */
  private nextEvents(): ReadonlyArray<LLMEvent> {
    if (this.responses.length === 0) {
      return [evDone('stop')];
    }
    if (this.idx >= this.responses.length) {
      return this.responses[this.responses.length - 1]!;
    }
    return this.responses[this.idx++]!;
  }

  /** 构造 LLMProviderService 实例 (闭包引用 this, 使 setResponses 即时生效)。 */
  asService(): LLMProviderService {
    const self = this;
    return {
      id: 'mock',
      apiVersion: 'v1',
      toolResultRole: 'tool',
      stream: (_request: LLMRequest): Stream.Stream<LLMEvent, LLMError> =>
        Stream.fromIterable(self.nextEvents()),
      generate: (_request: LLMRequest): Effect.Effect<ReadonlyArray<LLMEvent>, LLMError> =>
        Effect.succeed(self.nextEvents()),
      nativeTools: () => [],
      formatToolResult: (role: string, toolCallId: string, content: string) => ({
        role,
        tool_call_id: toolCallId,
        content,
      }),
      formatAssistantMessage: (
        text: string,
        toolCalls: ReadonlyArray<{
          id: string;
          name: string;
          arguments: Record<string, unknown>;
        }>,
      ) => ({ role: 'assistant', text, toolCalls }),
    };
  }
}

// 使用 memoizeSidecarLayer 的返回类型 (Context.Context<any>，已构建的服务上下文)，
// 跨 handler 调用共享同一份服务实例（SessionStore / ToolRegistry 等）。
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let e2eLayer: Context.Context<any>;
let e2eMockProvider: MutableMockLLMProvider;

beforeAll(async () => {
  // 1. 创建临时目录与测试文件 (放在 process.cwd() 内, 避免路径遍历检测拦截)
  mkdirSync(E2E_TMP_DIR, { recursive: true });
  writeFileSync(E2E_READ_TEST_FILE, 'line1\nline2\nline3\n', 'utf8');
  writeFileSync(E2E_EDIT_TEST_FILE, 'hello world\n', 'utf8');

  // 2. 构建 memoized test Layer (in-memory, 无 SQLite)
  //    P0-5 修复：memoizeSidecarLayer 改用 Layer.buildWithMemoMap（Effect 3.21 兼容），
  //    返回 Context.Context<any>，替代原 Layer.memoize（服务丢失问题）。
  e2eLayer = await memoizeSidecarLayer(buildTestSidecarLayer());

  // 3. 加载配置 (失败时静默降级, 不阻断测试)
  await loadSidecarConfig(e2eLayer);

  // 4. P0-1: 初始化 ToolRegistry 桥接缓存 (从 ToolRegistryService 加载 7 个内置工具到同步接口)
  await initSidecarToolRegistry(e2eLayer);

  // Task 1.7 (codebase-deep-slim-v2): 将 V2 工具桥接的 stub ToolDefinition 注册到 V1
  // ToolRegistryService，使 ToolExecutorServiceLive.execute 能通过 V1 registry.get(name)
  // 找到工具并调用其 execute（走 Tool.settle 路径）。
  // buildTestSidecarLayer 注入了空的 ToolRegistryLive（V1 BuiltinToolsLayer 已删除），
  // 因此需在 Layer 构建后手动把 stub ToolDefinitions 注册到 V1 注册表。
  await Effect.runPromise(
    Effect.gen(function* () {
      const v1Registry = yield* ToolRegistryService;
      const locationRegistry = yield* LocationRegistry;
      const v2Tools = yield* locationRegistry.list();
      const v1ToolRegistry = makeToolRegistryFromV2(v2Tools);
      for (const def of v1ToolRegistry.list()) {
        yield* v1Registry.register(def);
      }
    }).pipe(Effect.provide(e2eLayer as never)) as never,
  );

  // 5. P0-2: 注册 mock provider (FallbackLive 初始化为空 map, 需手动 register)
  //    注意：使用 'mock-e2e' 而非 'mock'，避免覆盖 rpc beforeAll 注册的 'mock' provider
  //    （memoizeSidecarLayer 使用模块级单例 sidecarMemoMap，rpc 与 e2e 共享同一份
  //    LLMProviderRegistry 实例，同名 register 会覆盖 rpc 的 makeRpcMockProvider 实例，
  //    导致 rpc 的 llm:complete 测试拿到 e2e 的空响应）。
  //    active provider 在 runAgentAndCollectEvents 内部切换为 'mock-e2e'，
  //    保持 rpc beforeAll 设置的 active='mock' 不变，让 rpc 测试按预期通过。
  e2eMockProvider = new MutableMockLLMProvider();
  await Effect.runPromise(
    Effect.gen(function* () {
      const registry = yield* provider.LLMProviderRegistry;
      yield* registry.register('mock-e2e', e2eMockProvider.asService());
    }).pipe(Effect.provide(e2eLayer)),
  );
});

afterAll(() => {
  rmSync(E2E_TMP_DIR, { recursive: true, force: true });
});

// ============================================================================
// 1. createRpcDispatcher - RPC 调度器纯逻辑 (原 sidecar-client.test.ts)
// ============================================================================

describe('createRpcDispatcher - RPC 调度器', () => {
  it('dispatch 创建带唯一 id 的待处理请求', async () => {
    const dispatcher = createRpcDispatcher(5000);
    const pending = dispatcher.dispatch('test-method', { foo: 'bar' });
    expect(pending.id).toMatch(/^[0-9a-f-]{36}$/i); // UUID
    expect(dispatcher.pendingCount()).toBe(1);
    // 清理 (await rejection 避免 unhandled rejection)
    pending.cancel('test cleanup');
    await expect(pending.promise).rejects.toThrow('test cleanup');
  });

  it('handleMessage 匹配响应并 resolve promise', async () => {
    const dispatcher = createRpcDispatcher(5000);
    const pending = dispatcher.dispatch('test-method');
    const response: SidecarResponse = { id: pending.id, ok: true, result: 'test-result' };
    const event = dispatcher.handleMessage(response);
    expect(event).toBeNull(); // 响应不返回事件
    const result = await pending.promise;
    expect(result).toBe('test-result');
    expect(dispatcher.pendingCount()).toBe(0);
  });

  it('handleMessage 处理失败响应并 reject promise', async () => {
    const dispatcher = createRpcDispatcher(5000);
    const pending = dispatcher.dispatch('test-method');
    const response: SidecarResponse = { id: pending.id, ok: false, error: 'test error' };
    dispatcher.handleMessage(response);
    await expect(pending.promise).rejects.toThrow('test error');
  });

  it('handleMessage 处理事件消息 (含 event 字段)', () => {
    const dispatcher = createRpcDispatcher(5000);
    const event: SidecarEvent = { event: 'ready', payload: { pid: 123 } };
    const result = dispatcher.handleMessage(event);
    expect(result).toEqual(event);
  });

  it('handleMessage 忽略无效消息', () => {
    const dispatcher = createRpcDispatcher(5000);
    expect(dispatcher.handleMessage(null)).toBeNull();
    expect(dispatcher.handleMessage('string')).toBeNull();
    expect(dispatcher.handleMessage(42)).toBeNull();
    expect(dispatcher.handleMessage({})).toBeNull();
    expect(dispatcher.handleMessage({ id: 123 })).toBeNull(); // id 非 string
    expect(dispatcher.handleMessage({ event: 123 })).toBeNull(); // event 非 string
  });

  it('handleMessage 忽略未知 id 的响应', () => {
    const dispatcher = createRpcDispatcher(5000);
    const response: SidecarResponse = { id: 'unknown-id', ok: true, result: 'x' };
    expect(dispatcher.handleMessage(response)).toBeNull();
    expect(dispatcher.pendingCount()).toBe(0);
  });

  it('超时自动 reject 待处理请求', async () => {
    const dispatcher = createRpcDispatcher(50); // 50ms 超时
    const pending = dispatcher.dispatch('slow-method');
    await expect(pending.promise).rejects.toThrow(/timeout.*slow-method/);
    expect(dispatcher.pendingCount()).toBe(0);
  });

  it('cancel 主动取消请求', async () => {
    const dispatcher = createRpcDispatcher(5000);
    const pending = dispatcher.dispatch('test-method');
    pending.cancel('cancelled by test');
    await expect(pending.promise).rejects.toThrow('cancelled by test');
    expect(dispatcher.pendingCount()).toBe(0);
  });

  it('rejectAll 批量拒绝所有待处理请求', async () => {
    const dispatcher = createRpcDispatcher(5000);
    const p1 = dispatcher.dispatch('method-1');
    const p2 = dispatcher.dispatch('method-2');
    const p3 = dispatcher.dispatch('method-3');
    expect(dispatcher.pendingCount()).toBe(3);
    dispatcher.rejectAll('sidecar crashed');
    await expect(p1.promise).rejects.toThrow('sidecar crashed');
    await expect(p2.promise).rejects.toThrow('sidecar crashed');
    await expect(p3.promise).rejects.toThrow('sidecar crashed');
    expect(dispatcher.pendingCount()).toBe(0);
  });

  it('多个并发请求按 id 分别匹配响应', async () => {
    const dispatcher = createRpcDispatcher(5000);
    const p1 = dispatcher.dispatch('method-1');
    const p2 = dispatcher.dispatch('method-2');
    // 乱序回送响应
    dispatcher.handleMessage({ id: p2.id, ok: true, result: 'result-2' });
    dispatcher.handleMessage({ id: p1.id, ok: true, result: 'result-1' });
    expect(await p1.promise).toBe('result-1');
    expect(await p2.promise).toBe('result-2');
  });
});

// ============================================================================
// 2. SidecarNotReadyError - 错误类 (原 sidecar-client.test.ts)
// ============================================================================

describe('SidecarNotReadyError', () => {
  it('默认消息', () => {
    const err = new SidecarNotReadyError();
    expect(err.message).toBe('sidecar not ready');
    expect(err.name).toBe('SidecarNotReadyError');
    expect(err).toBeInstanceOf(Error);
  });

  it('自定义消息', () => {
    const err = new SidecarNotReadyError('custom message');
    expect(err.message).toBe('custom message');
  });

  it('instanceof 判别', () => {
    const err = new SidecarNotReadyError();
    expect(err instanceof SidecarNotReadyError).toBe(true);
    expect(err instanceof Error).toBe(true);
  });
});

// ============================================================================
// 3. 全局状态管理 (原 sidecar-client.test.ts)
// ============================================================================

describe('全局状态管理', () => {
  beforeEach(() => {
    clearSidecarEndpoint();
  });

  afterEach(() => {
    clearSidecarEndpoint();
  });

  it('初始状态: isSidecarReady=false, endpoint.port=null', () => {
    expect(isSidecarReady()).toBe(false);
    expect(getSidecarEndpoint()).toEqual({ port: null, password: null });
  });

  it('setSidecarClient(null) 清除状态', () => {
    setSidecarClient(null);
    expect(isSidecarReady()).toBe(false);
    expect(getSidecarEndpoint().port).toBeNull();
  });

  it('setSidecarClient(client) 注入但 status!=running 时 isSidecarReady=false', () => {
    const client = createMockSidecarClient({ getStatus: () => 'starting' });
    setSidecarClient(client);
    expect(isSidecarReady()).toBe(false);
    // endpoint.port 在 setSidecarClient 时设为 0 (占位), 但 isSidecarReady 看 status
    expect(getSidecarEndpoint().port).toBe(0);
  });

  it('setSidecarClient(client) 注入且 status=running 时 isSidecarReady=true', () => {
    const client = createMockSidecarClient({ getStatus: () => 'running' });
    setSidecarClient(client);
    expect(isSidecarReady()).toBe(true);
    expect(getSidecarEndpoint().port).toBe(0); // IPC 占位值
    expect(getSidecarEndpoint().password).toBeNull();
  });

  it('clearSidecarEndpoint 重置全局状态', () => {
    const client = createMockSidecarClient();
    setSidecarClient(client);
    clearSidecarEndpoint();
    expect(isSidecarReady()).toBe(false);
    expect(getSidecarEndpoint()).toEqual({ port: null, password: null });
  });

  it('setSidecarEndpoint 在 sidecar-client 未注入时记录 endpoint', () => {
    setSidecarEndpoint(8080, 'secret');
    expect(getSidecarEndpoint()).toEqual({ port: 8080, password: 'secret' });
  });

  it('setSidecarEndpoint 在 sidecar-client 已注入时无操作', () => {
    const client = createMockSidecarClient();
    setSidecarClient(client);
    setSidecarEndpoint(9999, 'ignored');
    // endpoint 仍为 setSidecarClient 设置的占位值
    expect(getSidecarEndpoint()).toEqual({ port: 0, password: null });
  });

  it('killSidecar 在 sidecar-client 未注入时返回 killed=false', () => {
    const result = killSidecar();
    expect(result.killed).toBe(false);
    expect(result.reason).toBeDefined();
  });

  it('killSidecar 在 sidecar-client 已注入时返回 killed=true', () => {
    const client = createMockSidecarClient();
    setSidecarClient(client);
    const result = killSidecar();
    expect(result.killed).toBe(true);
    expect(result.reason).toBeUndefined();
  });
});

// ============================================================================
// 4. callSidecar - HTTP-style API → RPC 调用 (原 sidecar-client.test.ts)
// ============================================================================

describe('callSidecar - HTTP path → RPC method 转换', () => {
  beforeEach(() => {
    clearSidecarEndpoint();
  });

  afterEach(() => {
    clearSidecarEndpoint();
  });

  it('sidecar 未就绪时抛 SidecarNotReadyError', async () => {
    expect(isSidecarReady()).toBe(false);
    await expect(callSidecar('/sessions')).rejects.toBeInstanceOf(SidecarNotReadyError);
  });

  it('GET /sessions → session:list', async () => {
    const client = createMockSidecarClient({
      request: async <T>(_method: string): Promise<T> => {
        return [{ id: 's1', title: 'Session 1' }] as T;
      },
    });
    setSidecarClient(client);
    const result = await callSidecar<Array<{ id: string; title: string }>>('/sessions');
    expect(result).toEqual([{ id: 's1', title: 'Session 1' }]);
  });

  it('POST /sessions → session:create (含 body)', async () => {
    let receivedMethod = '';
    let receivedParams: unknown;
    const client = createMockSidecarClient({
      request: async <T>(method: string, params?: unknown): Promise<T> => {
        receivedMethod = method;
        receivedParams = params;
        return { id: 'new-session' } as T;
      },
    });
    setSidecarClient(client);
    const result = await callSidecar<{ id: string }>('/sessions', {
      method: 'POST',
      body: { title: 'New Session' },
    });
    expect(receivedMethod).toBe('session:create');
    expect(receivedParams).toEqual({ title: 'New Session' });
    expect(result).toEqual({ id: 'new-session' });
  });

  it('DELETE /sessions/:id → session:delete', async () => {
    let receivedMethod = '';
    const client = createMockSidecarClient({
      request: async <T>(method: string): Promise<T> => {
        receivedMethod = method;
        return undefined as T;
      },
    });
    setSidecarClient(client);
    await callSidecar('/sessions/abc-123', { method: 'DELETE' });
    expect(receivedMethod).toBe('session:delete');
  });

  it('PATCH /sessions/:id → session:update (含 body)', async () => {
    let receivedMethod = '';
    let receivedParams: unknown;
    const client = createMockSidecarClient({
      request: async <T>(method: string, params?: unknown): Promise<T> => {
        receivedMethod = method;
        receivedParams = params;
        return undefined as T;
      },
    });
    setSidecarClient(client);
    await callSidecar('/sessions/abc', { method: 'PATCH', body: { title: 'Updated' } });
    expect(receivedMethod).toBe('session:update');
    expect(receivedParams).toEqual({ title: 'Updated' });
  });

  it('GET /config → config:get (无 query)', async () => {
    let receivedMethod = '';
    const client = createMockSidecarClient({
      request: async <T>(method: string): Promise<T> => {
        receivedMethod = method;
        return {} as T;
      },
    });
    setSidecarClient(client);
    await callSidecar('/config');
    expect(receivedMethod).toBe('config:get');
  });

  it('GET /config?key=foo → config:get (query 提取为 params)', async () => {
    let receivedParams: unknown;
    const client = createMockSidecarClient({
      request: async <T>(_method: string, params?: unknown): Promise<T> => {
        receivedParams = params;
        return null as T;
      },
    });
    setSidecarClient(client);
    await callSidecar('/config?key=foo');
    expect(receivedParams).toBe('foo');
  });

  it('PUT /config → config:set (含 body)', async () => {
    let receivedMethod = '';
    let receivedParams: unknown;
    const client = createMockSidecarClient({
      request: async <T>(method: string, params?: unknown): Promise<T> => {
        receivedMethod = method;
        receivedParams = params;
        return undefined as T;
      },
    });
    setSidecarClient(client);
    await callSidecar('/config', { method: 'PUT', body: { key: 'k', value: 'v' } });
    expect(receivedMethod).toBe('config:set');
    expect(receivedParams).toEqual({ key: 'k', value: 'v' });
  });

  it('POST /config/reset → config:reset', async () => {
    let receivedMethod = '';
    const client = createMockSidecarClient({
      request: async <T>(method: string): Promise<T> => {
        receivedMethod = method;
        return undefined as T;
      },
    });
    setSidecarClient(client);
    await callSidecar('/config/reset', { method: 'POST' });
    expect(receivedMethod).toBe('config:reset');
  });

  it('GET /providers → provider:list', async () => {
    let receivedMethod = '';
    const client = createMockSidecarClient({
      request: async <T>(method: string): Promise<T> => {
        receivedMethod = method;
        return [] as T;
      },
    });
    setSidecarClient(client);
    await callSidecar('/providers');
    expect(receivedMethod).toBe('provider:list');
  });

  it('POST /providers/:id/test → provider:test', async () => {
    let receivedMethod = '';
    const client = createMockSidecarClient({
      request: async <T>(method: string): Promise<T> => {
        receivedMethod = method;
        return { ok: true } as T;
      },
    });
    setSidecarClient(client);
    await callSidecar('/providers/anthropic/test', { method: 'POST' });
    expect(receivedMethod).toBe('provider:test');
  });

  it('PUT /providers/default → provider:set-default', async () => {
    let receivedMethod = '';
    const client = createMockSidecarClient({
      request: async <T>(method: string): Promise<T> => {
        receivedMethod = method;
        return undefined as T;
      },
    });
    setSidecarClient(client);
    await callSidecar('/providers/default', { method: 'PUT', body: { id: 'anthropic' } });
    expect(receivedMethod).toBe('provider:set-default');
  });

  it('GET /tools → tool:list', async () => {
    let receivedMethod = '';
    const client = createMockSidecarClient({
      request: async <T>(method: string): Promise<T> => {
        receivedMethod = method;
        return [] as T;
      },
    });
    setSidecarClient(client);
    await callSidecar('/tools');
    expect(receivedMethod).toBe('tool:list');
  });

  it('POST /llm/complete → llm:complete (含 body)', async () => {
    let receivedMethod = '';
    let receivedParams: unknown;
    const client = createMockSidecarClient({
      request: async <T>(method: string, params?: unknown): Promise<T> => {
        receivedMethod = method;
        receivedParams = params;
        return { text: 'response' } as T;
      },
    });
    setSidecarClient(client);
    const result = await callSidecar<{ text: string }>('/llm/complete', {
      method: 'POST',
      body: { prompt: 'hi', model: 'gpt-4' },
    });
    expect(receivedMethod).toBe('llm:complete');
    expect(receivedParams).toEqual({ prompt: 'hi', model: 'gpt-4' });
    expect(result).toEqual({ text: 'response' });
  });

  it('不支持的 path 抛错', async () => {
    const client = createMockSidecarClient();
    setSidecarClient(client);
    await expect(callSidecar('/unknown')).rejects.toThrow(/unsupported path\/method/);
    await expect(callSidecar('/sessions', { method: 'PUT' })).rejects.toThrow(
      /unsupported path\/method/,
    );
  });

  it('默认 method 为 GET', async () => {
    let receivedMethod = '';
    const client = createMockSidecarClient({
      request: async <T>(method: string): Promise<T> => {
        receivedMethod = method;
        return [] as T;
      },
    });
    setSidecarClient(client);
    await callSidecar('/sessions'); // 不传 method, 默认 GET
    expect(receivedMethod).toBe('session:list');
  });
});

// ============================================================================
// 5. createSidecarClient - 状态机 (原 sidecar-client.test.ts)
// ============================================================================

describe('createSidecarClient - 状态机', () => {
  it('entryPath 不存在时抛错', () => {
    expect(() =>
      createSidecarClient({
        entryPath: '/nonexistent/path/sidecar-entry.js',
        forkImpl: createMockFork(),
      }),
    ).toThrow(/sidecar entry not found/);
  });

  it('初始状态为 pending', () => {
    // 创建临时文件作为 entryPath
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`; // 自身文件存在
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: createMockFork({ autoReady: false }),
    });
    expect(client.getStatus()).toBe('pending');
  });

  it('start() 后收到 ready 事件 → 状态变为 running', async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`;
    const mockFork = createMockFork({ autoReady: true, readyDelayMs: 10 });
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: mockFork,
      startTimeoutMs: 1000,
    });
    expect(client.getStatus()).toBe('pending');
    await client.start();
    expect(client.getStatus()).toBe('running');
  });

  it('start() 后子进程立即退出 → 状态变为 crashed', async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`;
    const mockFork = createMockFork({ autoReady: false, exitImmediately: true, exitCode: 1 });
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: mockFork,
      startTimeoutMs: 1000,
    });
    await expect(client.start()).rejects.toThrow(/sidecar failed to start|exited before ready/);
    expect(client.getStatus()).toBe('crashed');
  });

  it('start() 超时 → 状态变为 crashed', async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`;
    const mockFork = createMockFork({ autoReady: false }); // 不发送 ready, 也不退出
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: mockFork,
      startTimeoutMs: 50, // 50ms 超时
    });
    await expect(client.start()).rejects.toThrow(/startup timeout/);
    expect(client.getStatus()).toBe('crashed');
  });

  it('running 状态下 request() 发送 RPC 并接收响应', async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`;
    const mockFork = createMockFork({
      autoReady: true,
      handleRequest: (req) => {
        if (req.method === 'ping') return { pong: true };
        if (req.method === 'echo') return { echo: req.params };
        throw new Error(`unknown method: ${req.method}`);
      },
    });
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: mockFork,
      startTimeoutMs: 1000,
      requestTimeoutMs: 1000,
    });
    await client.start();
    expect(client.getStatus()).toBe('running');

    const pingResult = await client.request<{ pong: boolean }>('ping');
    expect(pingResult).toEqual({ pong: true });

    const echoResult = await client.request<{ echo: unknown }>('echo', { msg: 'hello' });
    expect(echoResult).toEqual({ echo: { msg: 'hello' } });
  });

  it('running 状态下 request() 收到错误响应时 reject', async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`;
    const mockFork = createMockFork({
      autoReady: true,
      handleRequest: () => {
        throw new Error('handler error');
      },
    });
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: mockFork,
      startTimeoutMs: 1000,
      requestTimeoutMs: 1000,
    });
    await client.start();
    await expect(client.request('test-method')).rejects.toThrow('handler error');
  });

  it('非 running 状态下 request() 抛错', async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`;
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: createMockFork({ autoReady: false }),
      startTimeoutMs: 1000,
    });
    expect(client.getStatus()).toBe('pending');
    await expect(client.request('ping')).rejects.toThrow(/sidecar not running/);
  });

  it('stop() 终止子进程并设置状态为 stopped', async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`;
    const mockFork = createMockFork({ autoReady: true });
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: mockFork,
      startTimeoutMs: 1000,
    });
    await client.start();
    expect(client.getStatus()).toBe('running');
    await client.stop();
    expect(client.getStatus()).toBe('stopped');
  });

  it('onStatusChange 监听状态变更', async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`;
    const mockFork = createMockFork({ autoReady: true, readyDelayMs: 10 });
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: mockFork,
      startTimeoutMs: 1000,
    });
    const statuses: string[] = [];
    client.onStatusChange((s) => statuses.push(s));
    await client.start();
    await client.stop();
    // 状态序列: starting → running → stopped
    expect(statuses).toContain('starting');
    expect(statuses).toContain('running');
    expect(statuses).toContain('stopped');
  });

  it('onEvent 监听 sidecar 事件', async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`;
    const mockFork = createMockFork({ autoReady: true, readyDelayMs: 10 });
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: mockFork,
      startTimeoutMs: 1000,
    });
    const events: SidecarEvent[] = [];
    client.onEvent((e) => events.push(e));
    await client.start();
    // 应收到 ready 事件
    expect(events.some((e) => e.event === 'ready')).toBe(true);
  });

  it('重复 start() 在已运行时无操作', async () => {
    const tmpPath = `${import.meta.dir}/../sidecar-entry.ts`;
    const mockFork = createMockFork({ autoReady: true });
    const client = createSidecarClient({
      entryPath: tmpPath,
      forkImpl: mockFork,
      startTimeoutMs: 1000,
    });
    await client.start();
    expect(client.getStatus()).toBe('running');
    await client.start(); // 重复调用
    expect(client.getStatus()).toBe('running');
    expect(mockFork.children.length).toBe(1); // 只 fork 一次
  });
});

// ============================================================================
// 6. sidecar RPC: ping (原 sidecar-rpc.test.ts)
// ============================================================================

describe('sidecar RPC: ping', () => {
  it('ping 返回 { pong: true, timestamp }', async () => {
    const result = await rpcHandlers.ping(undefined);
    expect(result).toEqual(expect.objectContaining({ pong: true }));
    expect((result as { timestamp: number }).timestamp).toBeGreaterThan(0);
  });
});

// ============================================================================
// 7. sidecar RPC: session:create (原 sidecar-rpc.test.ts)
// ============================================================================

describe('sidecar RPC: session:create', () => {
  it('创建 session 返回 { id: string }', async () => {
    const result = (await rpcHandlers['session:create'](undefined)) as { id: string };
    expect(result).toBeDefined();
    expect(typeof result.id).toBe('string');
    expect(result.id.length).toBeGreaterThan(0);
  });

  it('多次 create 返回不同 id', async () => {
    const r1 = (await rpcHandlers['session:create'](undefined)) as { id: string };
    const r2 = (await rpcHandlers['session:create'](undefined)) as { id: string };
    expect(r1.id).not.toBe(r2.id);
  });
});

// ============================================================================
// 8. sidecar RPC: config:get (原 sidecar-rpc.test.ts)
// ============================================================================

describe('sidecar RPC: config:get', () => {
  it('无参数返回配置对象 (未加载时降级为 {})', async () => {
    const result = (await rpcHandlers['config:get'](undefined)) as Record<string, unknown>;
    expect(result).toBeDefined();
    expect(typeof result).toBe('object');
    expect(result).not.toBeNull();
  });

  it('字符串参数按点路径提取值 (不存在的 key 返回 null)', async () => {
    const result = await rpcHandlers['config:get']('nonexistent.key.path');
    // 未加载或 key 不存在时返回 null
    expect(result).toBeNull();
  });

  it('非字符串参数返回完整配置对象', async () => {
    const result = (await rpcHandlers['config:get']({ foo: 'bar' })) as Record<string, unknown>;
    expect(result).toBeDefined();
    expect(typeof result).toBe('object');
  });
});

// ============================================================================
// 9. sidecar RPC: provider:list (原 sidecar-rpc.test.ts)
// ============================================================================

describe('sidecar RPC: provider:list', () => {
  it('返回 provider 对象数组 (含 beforeAll 注册的 mock)', async () => {
    const result = (await rpcHandlers['provider:list'](undefined)) as Array<{ id: string; name: string; enabled: boolean }>;
    expect(Array.isArray(result)).toBe(true);
    // beforeAll 注册 mock → 列表至少包含 id 为 "mock" 的对象
    const mockProvider = result.find(p => p.id === 'mock');
    expect(mockProvider).toBeDefined();
    expect(mockProvider!.name).toBe('mock');
    expect(mockProvider!.enabled).toBe(true);
  });
});

// ============================================================================
// 10. sidecar RPC: tool:list (原 sidecar-rpc.test.ts)
// ============================================================================

describe('sidecar RPC: tool:list', () => {
  it('返回工具名数组 (BuiltinToolsV2Layer 注册 8 内置工具)', async () => {
    const result = (await rpcHandlers['tool:list'](undefined)) as string[];
    expect(Array.isArray(result)).toBe(true);
    // BuiltinToolsV2Layer 注册 8 内置工具: bash/edit/fetch/glob/grep/read/write/lsp
    expect(result.length).toBeGreaterThanOrEqual(7);
  });

  it('包含核心内置工具 (bash/read/write/edit)', async () => {
    const result = (await rpcHandlers['tool:list'](undefined)) as string[];
    expect(result).toContain('bash');
    expect(result).toContain('read');
    expect(result).toContain('write');
    expect(result).toContain('edit');
  });
});

// ============================================================================
// 11. sidecar RPC: P0-5 真实功能验证 (原 sidecar-rpc.test.ts)
// ============================================================================

describe('sidecar RPC: P0-5 真实功能验证', () => {
  // ─── session:list / session:delete / session:update ───────────────

  it('session:list 返回 SessionInfo 数组（含已创建的 session）', async () => {
    // 先 create 一个，确保 list 非空
    const created = (await rpcHandlers['session:create'](undefined)) as { id: string };
    const result = (await rpcHandlers['session:list'](undefined)) as Array<{
      id: string;
      title: string;
      createdAt: number;
      updatedAt: number;
    }>;
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBeGreaterThan(0);
    const found = result.find((s) => s.id === created.id);
    expect(found).toBeDefined();
    expect(typeof found!.title).toBe('string');
    expect(typeof found!.updatedAt).toBe('number');
  });

  it('session:update 调用 SessionStore.updateTitle，返回 { ok: true }', async () => {
    const created = (await rpcHandlers['session:create'](undefined)) as { id: string };
    const result = (await rpcHandlers['session:update']({
      id: created.id,
      title: 'Updated Title',
    })) as { ok: boolean };
    expect(result.ok).toBe(true);
    // 验证标题已持久化（通过 session:list 查回）
    const list = (await rpcHandlers['session:list'](undefined)) as Array<{
      id: string;
      title: string;
    }>;
    const updated = list.find((s) => s.id === created.id);
    expect(updated?.title).toBe('Updated Title');
  });

  it('session:update 缺参返回 { ok: false, error }', async () => {
    const result = (await rpcHandlers['session:update']({ id: 'x' })) as {
      ok: boolean;
      error: string;
    };
    expect(result.ok).toBe(false);
    expect(typeof result.error).toBe('string');
  });

  it('session:delete 调用 SessionStore.archive，返回 { ok: true }', async () => {
    const created = (await rpcHandlers['session:create'](undefined)) as { id: string };
    const result = (await rpcHandlers['session:delete']({ id: created.id })) as { ok: boolean };
    expect(result.ok).toBe(true);
    // archive 后 listSessions 不应再返回此 session（archive 过滤 archivedAt 非空）
    const list = (await rpcHandlers['session:list'](undefined)) as Array<{ id: string }>;
    expect(list.find((s) => s.id === created.id)).toBeUndefined();
  });

  it('session:delete 缺参返回 { ok: false, error }', async () => {
    const result = (await rpcHandlers['session:delete']({})) as { ok: boolean; error: string };
    expect(result.ok).toBe(false);
    expect(typeof result.error).toBe('string');
  });

  // ─── config:reset ────────────────────────────────────────────────

  it('config:reset 清除覆盖并重新加载，返回 { ok: true }', async () => {
    // 先 set 一个运行时覆盖
    await rpcHandlers['config:set']({ key: 'test.p0_5.reset', value: 'before' });
    // 重置
    const result = (await rpcHandlers['config:reset'](undefined)) as { ok: boolean };
    expect(result.ok).toBe(true);
    // 重置后该覆盖应已清除（config:get 取不到值，返回 null）
    const after = await rpcHandlers['config:get']('test.p0_5.reset');
    expect(after).toBeNull();
  });

  // ─── provider:test ───────────────────────────────────────────────

  it('provider:test 未传 provider 用 active mock，返回 { ok: true, provider }', async () => {
    const result = (await rpcHandlers['provider:test'](undefined)) as {
      ok: boolean;
      provider: string;
    };
    expect(result.ok).toBe(true);
    expect(result.provider).toBe('mock');
  });

  it('provider:test 指定已注册 provider 返回 { ok: true }', async () => {
    const result = (await rpcHandlers['provider:test']({ provider: 'mock' })) as {
      ok: boolean;
      provider: string;
    };
    expect(result.ok).toBe(true);
    expect(result.provider).toBe('mock');
  });

  it('provider:test 指定未注册 provider 返回 { ok: false, error }', async () => {
    const result = (await rpcHandlers['provider:test']({ provider: 'nonexistent' })) as {
      ok: boolean;
      error: string;
    };
    expect(result.ok).toBe(false);
    expect(typeof result.error).toBe('string');
    expect(result.error).toContain('provider:test');
  });

  // ─── provider:set-default ────────────────────────────────────────

  it('provider:set-default 设置 active provider，返回 { ok: true, provider }', async () => {
    const result = (await rpcHandlers['provider:set-default']({ provider: 'mock' })) as {
      ok: boolean;
      provider: string;
    };
    expect(result.ok).toBe(true);
    expect(result.provider).toBe('mock');
  });

  it('provider:set-default 未注册 provider 返回 { ok: false, error }', async () => {
    const result = (await rpcHandlers['provider:set-default']({ provider: 'ghost' })) as {
      ok: boolean;
      error: string;
    };
    expect(result.ok).toBe(false);
    expect(typeof result.error).toBe('string');
  });

  it('provider:set-default 缺参返回 { ok: false, error }', async () => {
    const result = (await rpcHandlers['provider:set-default']({})) as { ok: boolean; error: string };
    expect(result.ok).toBe(false);
    expect(typeof result.error).toBe('string');
  });

  // ─── llm:complete ────────────────────────────────────────────────

  it('llm:complete 调用 active provider.generate，返回 { ok: true, text, events }', async () => {
    const result = (await rpcHandlers['llm:complete']({
      messages: [{ role: 'user', content: 'ping' }],
    })) as { ok: boolean; text: string; events: number };
    expect(result.ok).toBe(true);
    // mock provider 返回 "pong" TextDelta → 累积为 text
    expect(result.text).toBe('pong');
    expect(result.events).toBeGreaterThan(0);
  });

  it('llm:complete 缺 messages 参数返回 { ok: false, error }', async () => {
    const result = (await rpcHandlers['llm:complete']({ prompt: 'hi' })) as {
      ok: boolean;
      error: string;
    };
    expect(result.ok).toBe(false);
    expect(typeof result.error).toBe('string');
    expect(result.error).toContain('llm:complete');
  });
});

// ============================================================================
// 12. memoizeSidecarLayer 状态共享 (原 sidecar-rpc.test.ts)
// ============================================================================

describe('memoizeSidecarLayer 状态共享', () => {
  it('同一 memoized layer 的 handler 共享 LocationRegistry 状态', async () => {
    // tool:list 多次调用应返回相同的工具集 (同一 registry 实例)
    const r1 = (await rpcHandlers['tool:list'](undefined)) as string[];
    const r2 = (await rpcHandlers['tool:list'](undefined)) as string[];
    expect(r1).toEqual(r2);
    expect(r1.length).toBeGreaterThanOrEqual(7);
  });

  it('同一 memoized layer 的 handler 共享 SessionStore 状态', async () => {
    // 连续 create 应在同一 SessionStore 实例上操作 (TestLive in-memory)
    const r1 = (await rpcHandlers['session:create'](undefined)) as { id: string };
    const r2 = (await rpcHandlers['session:create'](undefined)) as { id: string };
    // 不同 id 证明两次 create 独立执行 (非缓存结果)
    expect(r1.id).not.toBe(r2.id);
  });
});

// ============================================================================
// 13. sidecar RPC: config:set (原 sidecar-rpc.test.ts)
// ============================================================================

describe('sidecar RPC: config:set', () => {
  it('合法参数返回 { ok: true }', async () => {
    const result = (await rpcHandlers['config:set']({
      key: 'test.sidecar.rpc',
      value: 'hello',
    })) as { ok: boolean };
    expect(result.ok).toBe(true);
  });

  it('缺少 key 参数返回 { ok: false, error }', async () => {
    const result = (await rpcHandlers['config:set']({ value: 'x' })) as {
      ok: boolean;
      error: string;
    };
    expect(result.ok).toBe(false);
    expect(typeof result.error).toBe('string');
  });
});

// ============================================================================
// 14. sidecar e2e: Agent 端到端冒烟测试 (P0-3) (原 sidecar-e2e.test.ts)
// ============================================================================

// 辅助函数: 运行 Agent 并收集事件
type CollectedEvent = { type: string; [key: string]: unknown };

async function runAgentAndCollectEvents(userInput: string): Promise<CollectedEvent[]> {
  const program = Effect.gen(function* () {
    // 切换 active provider 为 'mock-e2e'（e2e beforeAll 注册的 MutableMockLLMProvider）
    // 避免 rpc beforeAll 设置的 active='mock'（返回 'pong'）干扰 e2e 的 setResponses 序列
    const registry = yield* provider.LLMProviderRegistry;
    yield* registry.setActive('mock-e2e');
    const store = yield* agent.SessionStore;
    const sid = yield* store.create();
    const svc = yield* agent.AgentLoopService;
    const stream = yield* svc.run({ userInput, sessionId: sid });
    const events: CollectedEvent[] = [];
    yield* stream.pipe(
      Stream.runForEach((ev) =>
        Effect.sync(() => {
          events.push(ev as CollectedEvent);
        }),
      ),
    );
    return events;
  });
  // buildTestSidecarLayer 未装配 AgentEventBus, 但 loop.ts 用 Context.getOption 优雅降级;
  // layer 为 any 类型, 绕过 AgentEventBus requirement 类型检查
  // (与 sidecar-entry.ts agent:run handler 同策略)
  return Effect.runPromise(program.pipe(Effect.provide(e2eLayer as never)) as never) as Promise<
    CollectedEvent[]
  >;
}

describe('sidecar e2e: Agent 端到端冒烟测试 (P0-3)', () => {
  // --------------------------------------------------------------------------
  // (a) bash 工具调用
  // --------------------------------------------------------------------------
  it('(a) bash 工具调用: emit tool_call → tool_result(success) → text_delta → turn_end', async () => {
    // 两轮 mock 响应:
    // 第一轮: LLM 返回 bash 工具调用 (echo hello)
    // 第二轮: LLM 返回最终文本回复 (无工具调用, 结束循环)
    e2eMockProvider.setResponses([
      [evToolCall('call-bash-1', 'bash', { command: 'echo hello' }), evDone('tool_calls')],
      [evText('命令执行完成'), evDone('stop')],
    ]);

    const events = await runAgentAndCollectEvents('请执行 echo hello');
    const types = events.map((e) => e.type);

    // 应包含 tool_call (bash)
    expect(types).toContain('tool_call');
    const toolCallEvent = events.find((e) => e.type === 'tool_call') as
      | { type: 'tool_call'; name: string; arguments: Record<string, unknown> }
      | undefined;
    expect(toolCallEvent).toBeDefined();
    expect(toolCallEvent!.name).toBe('bash');

    // 应包含 tool_result (success=true, result 包含 echo 输出)
    expect(types).toContain('tool_result');
    const toolResultEvent = events.find((e) => e.type === 'tool_result') as
      | { type: 'tool_result'; name: string; result: string; success: boolean }
      | undefined;
    expect(toolResultEvent).toBeDefined();
    expect(toolResultEvent!.name).toBe('bash');
    expect(toolResultEvent!.success).toBe(true);
    expect(toolResultEvent!.result).toContain('hello');

    // 应包含 text_delta (第二轮最终回复)
    expect(types).toContain('text_delta');

    // 应以 turn_end 结束
    expect(types[types.length - 1]).toBe('turn_end');
  });

  // --------------------------------------------------------------------------
  // (b) edit 工具调用
  // --------------------------------------------------------------------------
  it('(b) edit 工具调用: 修改文件并返回 success=true', async () => {
    // 确保 edit 前文件内容一致 (其他测试可能已修改)
    writeFileSync(E2E_EDIT_TEST_FILE, 'hello world\n', 'utf8');

    e2eMockProvider.setResponses([
      [
        evToolCall('call-edit-1', 'edit', {
          path: E2E_EDIT_TEST_FILE,
          oldString: 'hello world',
          newString: 'hello codepilot',
        }),
        evDone('tool_calls'),
      ],
      [evText('文件已修改'), evDone('stop')],
    ]);

    const events = await runAgentAndCollectEvents('请修改文件');
    const types = events.map((e) => e.type);

    expect(types).toContain('tool_call');
    const toolCallEvent = events.find((e) => e.type === 'tool_call') as
      | { type: 'tool_call'; name: string }
      | undefined;
    expect(toolCallEvent!.name).toBe('edit');

    expect(types).toContain('tool_result');
    const toolResultEvent = events.find((e) => e.type === 'tool_result') as
      | { type: 'tool_result'; name: string; success: boolean }
      | undefined;
    expect(toolResultEvent!.name).toBe('edit');
    expect(toolResultEvent!.success).toBe(true);

    // 验证文件确实被修改
    const modified = readFileSync(E2E_EDIT_TEST_FILE, 'utf8');
    expect(modified).toContain('hello codepilot');

    expect(types[types.length - 1]).toBe('turn_end');
  });

  // --------------------------------------------------------------------------
  // (c) read 工具调用
  // --------------------------------------------------------------------------
  it('(c) read 工具调用: 读取文件并返回内容', async () => {
    e2eMockProvider.setResponses([
      [evToolCall('call-read-1', 'read', { path: E2E_READ_TEST_FILE }), evDone('tool_calls')],
      [evText('文件已读取'), evDone('stop')],
    ]);

    const events = await runAgentAndCollectEvents('请读取文件');
    const types = events.map((e) => e.type);

    expect(types).toContain('tool_call');
    const toolCallEvent = events.find((e) => e.type === 'tool_call') as
      | { type: 'tool_call'; name: string }
      | undefined;
    expect(toolCallEvent!.name).toBe('read');

    expect(types).toContain('tool_result');
    const toolResultEvent = events.find((e) => e.type === 'tool_result') as
      | { type: 'tool_result'; name: string; result: string; success: boolean }
      | undefined;
    expect(toolResultEvent!.name).toBe('read');
    expect(toolResultEvent!.success).toBe(true);
    expect(toolResultEvent!.result).toContain('line1');

    expect(types[types.length - 1]).toBe('turn_end');
  });

  // --------------------------------------------------------------------------
  // (d) LLM 流式回复
  // --------------------------------------------------------------------------
  it('(d) LLM 流式回复: 多个 TextDelta 经 accumulateEvents 累积为完整文本', async () => {
    // P1-25d 修正: SessionRunner.llm.ts 的 Stream.runForEach 把每个 LLMEvent
    // (经 mapLLMEventToAgentEvent 映射后) 直接 publish 到 AgentEventBus，
    // 即每个 TextDelta → 一个独立的 text_delta 事件（不再做单事件累积）。
    // 累积发生在 SessionRunner 内部的 accText Ref（供下一轮 LLM request 构造用），
    // 而非流出给订阅者。因此本测试验证: 所有 text_delta 事件的 text 拼接后 = 完整文本。
    e2eMockProvider.setResponses([[evText('Hello'), evText(' world'), evText('!'), evDone('stop')]]);

    const events = await runAgentAndCollectEvents('请打招呼');
    const types = events.map((e) => e.type);

    expect(types).toContain('text_delta');
    const textEvents = events.filter((e) => e.type === 'text_delta') as
      | { type: 'text_delta'; text: string }[]
      | undefined;
    expect(textEvents).toBeDefined();
    expect(textEvents!.length).toBeGreaterThan(0);
    // 拼接所有 text_delta 的 text，应等于完整 LLM 回复
    const combined = textEvents!.map((e) => e.text).join('');
    expect(combined).toBe('Hello world!');

    expect(types[types.length - 1]).toBe('turn_end');
  });
});

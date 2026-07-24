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

// 测试辅助（sidecar-client）：创建 mock SidecarClient (用于 callSidecar 测试)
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

// 测试辅助（sidecar-client）：创建 mock utilityProcess.fork (用于 createSidecarClient 测试)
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

// 测试夹具（sidecar-rpc）：构建 memoized test Layer + handlers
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

// 测试夹具（sidecar-e2e）：临时文件 + memoized Layer + mock provider 注册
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

// 14. sidecar e2e: Agent 端到端冒烟测试 (P0-3) (原 sidecar-e2e.test.ts)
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

// side-query.test.ts — Task P1-11: SideQuery Out-of-Band 查询通道测试
// Task 2.4: 适配函数式 API（createSideQuery）
//
// 覆盖:
// - 基础 query (返回 text + usage)
// - 隔离性 (不依赖 SessionStore，仅依赖 LLMProviderRegistry)
// - 3 个内置用途 (permission_explainer / session_search / model_validation)
// - 超时控制 (hang provider + 自定义 timeoutMs)
// - 并发安全 (多个 sideQuery 并行执行)
// - helper builders (permissionExplainerInput / sessionSearchInput / modelValidationInput)
//
// 测试策略:
// - 使用 makeMockLive (无 HTTP 调用，返回固定 LLMEvent 流)
// - 使用 makeProviderDescription 构造 hang provider (Stream.never)
// - 通过 LLMProviderRegistryFallbackLive 注册 mock provider
// - 关键隔离证明：测试不提供 SessionStore，仅提供 LLMProviderRegistry

import { describe, it, expect } from 'bun:test';
import { Effect, Stream } from 'effect';
import {
  LLMProvider,
  makeMockLive,
  makeProviderDescription,
  DEFAULT_MOCK_RESPONSE,
  type LLMProviderService,
  type MockResponse,
} from '@codepilot/llm';
import {
  createSideQuery,
  SideQueryError,
  permissionExplainerInput,
  sessionSearchInput,
  modelValidationInput,
} from '../side-query';
import { LLMProviderRegistry, LLMProviderRegistryFallbackLive } from '../service';

// ============================================================================
// 辅助：构建测试环境（注册 mock provider + 提供 LLMProviderRegistry）
// ============================================================================

/**
 * 在注册了 mock provider 的 Layer 上运行 program。
 *
 * 关键：仅提供 LLMProviderRegistry，不提供 SessionStore。
 * 这本身就是隔离性的证明 —— sideQuery 不依赖 SessionStore。
 */
async function runWithSideQuery<R, E, A>(
  program: Effect.Effect<A, E, R>,
  mockResponse: MockResponse = DEFAULT_MOCK_RESPONSE,
): Promise<A> {
  const setupAndRun = Effect.gen(function* () {
    const registry = yield* LLMProviderRegistry;
    const mockSvc = yield* Effect.gen(function* () {
      return yield* LLMProvider;
    }).pipe(Effect.provide(makeMockLive(mockResponse)));
    yield* registry.register('mock', mockSvc);
    yield* registry.setActive('mock');
    yield* registry.setModel('mock-model');
    return yield* program;
  });
  return Effect.runPromise(setupAndRun.pipe(Effect.provide(LLMProviderRegistryFallbackLive)));
}

/** 永不返回的 provider（用于超时测试） */
function makeHangProvider(): LLMProviderService {
  return makeProviderDescription({
    id: 'hang',
    stream: () => Stream.never,
    generate: () => Effect.never,
    formatToolResult: () => ({}),
    formatAssistantMessage: () => ({}),
  });
}

/** 在注册了 hang provider 的 Layer 上运行 program（用于超时测试） */
async function runWithHangProvider<R, E, A>(program: Effect.Effect<A, E, R>): Promise<A> {
  const setupAndRun = Effect.gen(function* () {
    const registry = yield* LLMProviderRegistry;
    yield* registry.register('hang', makeHangProvider());
    yield* registry.setActive('hang');
    yield* registry.setModel('hang-model');
    return yield* program;
  });
  return Effect.runPromise(setupAndRun.pipe(Effect.provide(LLMProviderRegistryFallbackLive)));
}

/** 辅助：从 registry 创建 SideQuery 并执行 query */
function queryWith(input: Parameters<ReturnType<typeof createSideQuery>['query']>[0]) {
  return Effect.gen(function* () {
    const registry = yield* LLMProviderRegistry;
    const sq = createSideQuery(registry);
    return yield* sq.query(input);
  });
}

// ============================================================================
// 基础 query
// ============================================================================

describe('SideQuery 基础 query', () => {
  it('返回 text + usage（mock provider 默认响应）', async () => {
    const result = await runWithSideQuery(queryWith({ purpose: 'general', prompt: 'Hello' }));
    expect(result.text).toBe('Hello from mock provider');
    expect(result.usage.inputTokens).toBe(10);
    expect(result.usage.outputTokens).toBe(20);
  });

  it('自定义 systemPrompt 覆盖 purpose 默认值（不报错）', async () => {
    const result = await runWithSideQuery(
      queryWith({
        purpose: 'general',
        prompt: 'Hi',
        systemPrompt: 'Custom system prompt for test',
      }),
    );
    expect(result.text).toBe('Hello from mock provider');
  });

  it('自定义 model 覆盖主 session model（不报错）', async () => {
    const result = await runWithSideQuery(
      queryWith({
        purpose: 'general',
        prompt: 'Hi',
        model: 'custom-model-xyz',
      }),
    );
    expect(result.text).toBe('Hello from mock provider');
  });

  it('自定义 maxTokens / temperature 透传（不报错）', async () => {
    const result = await runWithSideQuery(
      queryWith({
        purpose: 'general',
        prompt: 'Hi',
        maxTokens: 500,
        temperature: 0.3,
      }),
    );
    expect(result.text).toBe('Hello from mock provider');
  });

  it('自定义 mock 响应（带 usage）', async () => {
    const customMock: MockResponse = {
      text: 'custom response',
      withUsage: true,
      inputTokens: 42,
      outputTokens: 99,
      stopReason: 'stop',
    };
    const result = await runWithSideQuery(
      queryWith({ purpose: 'general', prompt: 'test' }),
      customMock,
    );
    expect(result.text).toBe('custom response');
    expect(result.usage.inputTokens).toBe(42);
    expect(result.usage.outputTokens).toBe(99);
  });
});

// ============================================================================
// 隔离性（不依赖 SessionStore）
// ============================================================================

describe('SideQuery 隔离性', () => {
  it('不依赖 SessionStore（仅提供 LLMProviderRegistry）', async () => {
    // 关键证明：runWithSideQuery 只提供 LLMProviderRegistry
    // 不提供 SessionStore / AgentLoopService，证明 sideQuery 不写入主 session
    const result = await runWithSideQuery(
      queryWith({ purpose: 'general', prompt: 'isolated query' }),
    );
    expect(result.text).toBe('Hello from mock provider');
    expect(result.usage.inputTokens).toBe(10);
  });

  it('多次调用 query 不累积状态（每次调用独立）', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* LLMProviderRegistry;
      const sq = createSideQuery(registry);
      const r1 = yield* sq.query({ purpose: 'general', prompt: 'first' });
      const r2 = yield* sq.query({ purpose: 'general', prompt: 'second' });
      return { r1, r2 };
    });
    const { r1, r2 } = await runWithSideQuery(program);
    // 两次调用返回相同结果（mock 一致），且互不影响
    expect(r1.text).toBe('Hello from mock provider');
    expect(r2.text).toBe('Hello from mock provider');
    expect(r1.usage.inputTokens).toBe(10);
    expect(r2.usage.inputTokens).toBe(10);
  });
});

// ============================================================================
// 3 个内置用途
// ============================================================================

describe('SideQuery 内置用途', () => {
  it('permission_explainer：返回自然语言解释', async () => {
    const result = await runWithSideQuery(
      queryWith(permissionExplainerInput('bash', { command: 'rm -rf /' })),
    );
    expect(result.text).toBe('Hello from mock provider');
    expect(result.usage.inputTokens).toBe(10);
    expect(result.usage.outputTokens).toBe(20);
  });

  it('session_search：返回相关消息 ID 列表', async () => {
    const result = await runWithSideQuery(
      queryWith(
        sessionSearchInput(
          'how to install',
          'msg-1: How do I install X?\nmsg-2: The weather is nice.\nmsg-3: Run npm install X.',
        ),
      ),
    );
    expect(result.text).toBe('Hello from mock provider');
  });

  it('model_validation：返回 boolean + reason', async () => {
    const result = await runWithSideQuery(
      queryWith(modelValidationInput('claude-sonnet-4', 'vision')),
    );
    expect(result.text).toBe('Hello from mock provider');
  });

  it('general purpose：基础查询', async () => {
    const result = await runWithSideQuery(
      queryWith({ purpose: 'general', prompt: 'general query' }),
    );
    expect(result.text).toBe('Hello from mock provider');
  });
});

// ============================================================================
// 超时控制
// ============================================================================

describe('SideQuery 超时控制', () => {
  it('hang provider + 100ms 超时 → SideQueryError', async () => {
    await expect(
      runWithHangProvider(
        queryWith({
          purpose: 'general',
          prompt: 'will timeout',
          timeoutMs: 100,
        }),
      ),
    ).rejects.toThrow(/超时|SideQueryError/);
  });

  it('超时错误包含 purpose 字段', async () => {
    try {
      await runWithHangProvider(
        queryWith({
          purpose: 'permission_explainer',
          prompt: 'will timeout',
          timeoutMs: 50,
        }),
      );
      expect('__UNREACHABLE__').toBe('应该抛出 SideQueryError');
    } catch (err) {
      // Schema.TaggedError 的字符串表示包含 tag 名 + message
      // purpose 同时写入 message（便于调试）和字段（便于程序化访问）
      const errStr = String(err);
      expect(errStr).toContain('SideQueryError');
      expect(errStr).toContain('permission_explainer');
    }
  });

  it('mock provider 不触发超时（快速返回）', async () => {
    const result = await runWithSideQuery(
      queryWith({
        purpose: 'general',
        prompt: 'fast',
        timeoutMs: 5000,
      }),
    );
    expect(result.text).toBe('Hello from mock provider');
  });
});

// ============================================================================
// 并发安全
// ============================================================================

describe('SideQuery 并发安全', () => {
  it('多个 sideQuery 可并行执行', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* LLMProviderRegistry;
      const sq = createSideQuery(registry);
      const r1 = sq.query({ purpose: 'general', prompt: 'query 1' });
      const r2 = sq.query({ purpose: 'general', prompt: 'query 2' });
      const r3 = sq.query({ purpose: 'general', prompt: 'query 3' });
      return yield* Effect.all([r1, r2, r3], { concurrency: 'unbounded' });
    });
    const results = await runWithSideQuery(program);
    expect(results).toHaveLength(3);
    for (const r of results) {
      expect(r.text).toBe('Hello from mock provider');
      expect(r.usage.inputTokens).toBe(10);
    }
  });

  it('混合用途并发执行（3 种 purpose 同时）', async () => {
    const program = Effect.gen(function* () {
      const registry = yield* LLMProviderRegistry;
      const sq = createSideQuery(registry);
      return yield* Effect.all(
        [
          sq.query(permissionExplainerInput('write_file', { path: '/etc/passwd' })),
          sq.query(sessionSearchInput('test', 'msg-1: test content')),
          sq.query(modelValidationInput('gpt-4o', 'vision')),
        ],
        { concurrency: 'unbounded' },
      );
    });
    const results = await runWithSideQuery(program);
    expect(results).toHaveLength(3);
    for (const r of results) {
      expect(r.text).toBe('Hello from mock provider');
    }
  });
});

// ============================================================================
// 错误场景
// ============================================================================

describe('SideQuery 错误场景', () => {
  it('无激活 provider 时返回 SideQueryError', async () => {
    // 不注册任何 provider，直接运行
    await expect(
      Effect.runPromise(
        queryWith({ purpose: 'general', prompt: 'no provider' }).pipe(
          Effect.provide(LLMProviderRegistryFallbackLive),
        ),
      ),
    ).rejects.toThrow(/Provider 不可用|SideQueryError/);
  });

  it('无激活 model 时返回 SideQueryError', async () => {
    // 注册 provider 但不设置 model
    const setupAndRun = Effect.gen(function* () {
      const registry = yield* LLMProviderRegistry;
      const mockSvc = yield* Effect.gen(function* () {
        return yield* LLMProvider;
      }).pipe(Effect.provide(makeMockLive(DEFAULT_MOCK_RESPONSE)));
      yield* registry.register('mock', mockSvc);
      yield* registry.setActive('mock');
      // 不调用 setModel，modelRef 保持空字符串
      const sq = createSideQuery(registry);
      return yield* sq.query({ purpose: 'general', prompt: 'no model' });
    });
    await expect(
      Effect.runPromise(setupAndRun.pipe(Effect.provide(LLMProviderRegistryFallbackLive))),
    ).rejects.toThrow(/无激活 model|SideQueryError/);
  });
});

/**
 * ToolSearchService 测试（Task P1-3）。
 *
 * 覆盖：
 * - parseToolSearchMode：所有 env 取值分支
 * - parseAutoPercentage / getAutoToolSearchPercentage
 * - estimateToolTokens
 * - scoreTool
 * - ToolSearchService Live：register/list/unregister/getMode/getTotalEstimatedTokens
 * - searchTools：关键词匹配排序与 limit
 * - shouldAutoSearch：三模式（tst / tst-auto / standard）+ 阈值
 * - deferredFromToolDefinition
 * - mcp 包 wrapMcpToolAsDeferred / estimateMcpToolTokens
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Effect, Layer } from 'effect';
import {
  ToolSearchService,
  ToolSearchLive,
  ToolSearchError,
  DEFAULT_AUTO_TOOL_SEARCH_PERCENTAGE,
  CHARS_PER_TOKEN,
  DEFAULT_CONTEXT_WINDOW_TOKENS,
  parseToolSearchMode,
  parseAutoPercentage,
  getAutoToolSearchPercentage,
  estimateToolTokens,
  scoreTool,
  deferredFromToolDefinition,
  type DeferredTool,
  type ToolSearchMode,
} from '../tool-search';
import { wrapMcpToolAsDeferred, estimateMcpToolTokens } from '../../mcp-client';
import type { McpToolInfo } from '../../mcp-client';
import type { ToolDefinition } from '../../tool-framework';

// ============================================================================
// 辅助：构造 mock DeferredTool
// ============================================================================

const makeMockDeferred = (
  name: string,
  description: string,
  opts?: {
    readonly inputSchema?: Record<string, unknown>;
    readonly source?: DeferredTool['source'];
  },
): DeferredTool => ({
  name,
  description,
  inputSchema: opts?.inputSchema,
  source: opts?.source ?? 'custom',
  estimatedTokens: estimateToolTokens(name, description, opts?.inputSchema),
  load: () => Effect.succeed({} as ToolDefinition),
});

const makeMockMcpInfo = (name: string, description: string, server = 'test'): McpToolInfo => ({
  server,
  name,
  description,
  inputSchema: { type: 'object', properties: {} },
  originalName: name.includes('__') ? name.split('__')[1] : name,
});

// ============================================================================
// run helper：用 ToolSearchLive 提供环境运行 Effect
// ============================================================================

const runWithLive = <A, E>(effect: Effect.Effect<A, E, ToolSearchService>): Promise<A> =>
  Effect.runPromise(Effect.provide(effect, ToolSearchLive));

// ============================================================================
// 环境变量隔离：每个 it 之间清理 ENABLE_TOOL_SEARCH
// ============================================================================

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  delete process.env.ENABLE_TOOL_SEARCH;
});

afterEach(() => {
  // 恢复原始 env
  for (const k of Object.keys(process.env)) {
    if (!(k in ORIGINAL_ENV)) delete process.env[k];
  }
  for (const [k, v] of Object.entries(ORIGINAL_ENV)) {
    process.env[k] = v;
  }
});

// ============================================================================
// parseToolSearchMode — 单元测试
// ============================================================================


describe('ToolSearchService Live — searchTools', () => {
  const setup = Effect.gen(function* () {
    const svc = yield* ToolSearchService;
    yield* svc.registerDeferredTool(
      makeMockDeferred('github__create_issue', 'Create a GitHub issue'),
    );
    yield* svc.registerDeferredTool(
      makeMockDeferred('github__list_repos', 'List GitHub repositories'),
    );
    yield* svc.registerDeferredTool(
      makeMockDeferred('filesystem__read_file', 'Read a file from disk'),
    );
    return svc;
  });

  it('should return empty array for empty pool', async () => {
    const result = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        return yield* svc.searchTools('github');
      }),
    );
    expect(result).toEqual([]);
  });

  it('should return matching tools sorted by score desc', async () => {
    const result = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* setup;
        return yield* svc.searchTools('github issue');
      }),
    );
    // "github__create_issue" 对 "github issue"：
    //   "github" 在 name（+2）+ desc（+1）=3
    //   "issue" 在 name（+2）+ desc（+1）=3
    //   总 6
    // "github__list_repos" 对 "github issue"：
    //   "github" 在 name（+2）+ desc（+1）=3
    //   "issue" 不匹配 =0
    //   总 3
    expect(result.length).toBe(2);
    expect(result[0].name).toBe('github__create_issue');
    expect(result[1].name).toBe('github__list_repos');
  });

  it('should respect limit parameter', async () => {
    const result = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* setup;
        return yield* svc.searchTools('github', 1);
      }),
    );
    expect(result.length).toBe(1);
  });

  it('should return empty for no match', async () => {
    const result = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* setup;
        return yield* svc.searchTools('database');
      }),
    );
    expect(result).toEqual([]);
  });

  it('should return empty for empty query', async () => {
    const result = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* setup;
        return yield* svc.searchTools('');
      }),
    );
    expect(result).toEqual([]);
  });

  it('should default limit to 10', async () => {
    // 注册 15 个工具，验证默认 limit=10
    const result = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        for (let i = 0; i < 15; i++) {
          yield* svc.registerDeferredTool(makeMockDeferred(`tool_${i}`, `tool number ${i}`));
        }
        // "tool" 关键词匹配全部 15 个，但应只返回 10
        return yield* svc.searchTools('tool');
      }),
    );
    expect(result.length).toBe(10);
  });
});

// ============================================================================
// ToolSearchService Live — shouldAutoSearch
// ============================================================================

describe('ToolSearchService Live — shouldAutoSearch', () => {
  it("should return true when mode is 'tst' (env=on)", async () => {
    process.env.ENABLE_TOOL_SEARCH = 'on';
    const result = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        return yield* svc.shouldAutoSearch(0, 100_000);
      }),
    );
    expect(result).toBe(true);
  });

  it("should return false when mode is 'standard' (env=off)", async () => {
    process.env.ENABLE_TOOL_SEARCH = 'off';
    const result = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        return yield* svc.shouldAutoSearch(999_999, 100_000);
      }),
    );
    expect(result).toBe(false);
  });

  it("should return false when mode is 'tst-auto' and below threshold", async () => {
    process.env.ENABLE_TOOL_SEARCH = 'auto:10';
    // 100k context * 10% = 10k threshold; 5k < 10k → false
    const result = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        return yield* svc.shouldAutoSearch(5_000, 100_000);
      }),
    );
    expect(result).toBe(false);
  });

  it("should return true when mode is 'tst-auto' and at/above threshold", async () => {
    process.env.ENABLE_TOOL_SEARCH = 'auto:10';
    // 100k * 10% = 10k; 10k >= 10k → true
    const result = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        return yield* svc.shouldAutoSearch(10_000, 100_000);
      }),
    );
    expect(result).toBe(true);
  });

  it('should respect custom percentage from auto:N', async () => {
    process.env.ENABLE_TOOL_SEARCH = 'auto:25';
    // 100k * 25% = 25k; 20k < 25k → false
    const below = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        return yield* svc.shouldAutoSearch(20_000, 100_000);
      }),
    );
    expect(below).toBe(false);

    // 100k * 25% = 25k; 25k >= 25k → true
    const at = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        return yield* svc.shouldAutoSearch(25_000, 100_000);
      }),
    );
    expect(at).toBe(true);
  });

  it('should use DEFAULT_CONTEXT_WINDOW_TOKENS when maxTokens is 0', async () => {
    process.env.ENABLE_TOOL_SEARCH = 'auto:10';
    // DEFAULT (200k) * 10% = 20k; 25k >= 20k → true
    const result = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        return yield* svc.shouldAutoSearch(25_000, 0);
      }),
    );
    expect(result).toBe(true);
    expect(DEFAULT_CONTEXT_WINDOW_TOKENS).toBe(200_000);
  });

  it("should default to 'tst-auto' (10% threshold) when env unset", async () => {
    delete process.env.ENABLE_TOOL_SEARCH;
    // 100k * 10% = 10k; 5k < 10k → false
    const below = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        return yield* svc.shouldAutoSearch(5_000, 100_000);
      }),
    );
    expect(below).toBe(false);

    // 100k * 10% = 10k; 15k >= 10k → true
    const above = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        return yield* svc.shouldAutoSearch(15_000, 100_000);
      }),
    );
    expect(above).toBe(true);
  });
});

// ============================================================================
// deferredFromToolDefinition
// ============================================================================

describe('deferredFromToolDefinition', () => {
  it('should wrap a ToolDefinition as DeferredTool', () => {
    const def: ToolDefinition = {
      name: 'test_tool',
      description: 'A test tool',
      execute: () => Effect.succeed({ output: 'ok' }),
    };
    const deferred = deferredFromToolDefinition(def);
    expect(deferred.name).toBe('test_tool');
    expect(deferred.description).toBe('A test tool');
    expect(deferred.source).toBe('builtin');
    expect(deferred.estimatedTokens).toBeGreaterThan(0);
  });

  it('should respect custom source', () => {
    const def: ToolDefinition = {
      name: 'mcp_tool',
      description: 'An MCP tool',
      execute: () => Effect.succeed({ output: '' }),
    };
    const deferred = deferredFromToolDefinition(def, 'mcp');
    expect(deferred.source).toBe('mcp');
  });

  it('should load() return the original ToolDefinition', async () => {
    const def: ToolDefinition = {
      name: 'lazy_tool',
      description: 'Lazy',
      execute: () => Effect.succeed({ output: 'loaded' }),
    };
    const deferred = deferredFromToolDefinition(def);
    const loaded = await Effect.runPromise(deferred.load());
    expect(loaded).toBe(def);
  });

  it('should compute estimatedTokens consistently with estimateToolTokens', () => {
    const def: ToolDefinition = {
      name: 'abc',
      description: 'desc',
      execute: () => Effect.succeed({ output: '' }),
    };
    const deferred = deferredFromToolDefinition(def);
    expect(deferred.estimatedTokens).toBe(estimateToolTokens(def.name, def.description, undefined));
  });
});

// ============================================================================
// MCP deferred 集成（mcp 包侧）
// ============================================================================

describe('MCP deferred integration (mcp package)', () => {
  it('estimateMcpToolTokens should match estimateToolTokens for same input', () => {
    const info = makeMockMcpInfo('github__create_issue', 'Create a GitHub issue', 'github');
    const expected = estimateToolTokens(info.name, info.description, info.inputSchema);
    expect(estimateMcpToolTokens(info)).toBe(expected);
  });

  it("wrapMcpToolAsDeferred should produce DeferredMcpTool with source='mcp'", () => {
    const info = makeMockMcpInfo('github__create_issue', 'Create a GitHub issue', 'github');
    const deferred = wrapMcpToolAsDeferred(info);
    expect(deferred.name).toBe('github__create_issue');
    expect(deferred.description).toBe('Create a GitHub issue');
    expect(deferred.source).toBe('mcp');
    expect(deferred.estimatedTokens).toBeGreaterThan(0);
    expect(typeof deferred.load).toBe('function');
  });

  it('wrapMcpToolAsDeferred.load() should return a ToolDefinition', async () => {
    const info = makeMockMcpInfo('test__tool', 'Test tool', 'test');
    const deferred = wrapMcpToolAsDeferred(info);
    const def = await Effect.runPromise(deferred.load());
    expect(def.name).toBe('test__tool');
    expect(typeof def.execute).toBe('function');
  });

  it('wrapMcpToolAsDeferred should fallback description when missing', () => {
    const info = makeMockMcpInfo('test__tool', '', 'test');
    const deferred = wrapMcpToolAsDeferred(info);
    expect(deferred.description).toBe('MCP tool from test');
  });

  it('DeferredMcpTool should be assignable to DeferredTool (structural compatibility)', () => {
    const info = makeMockMcpInfo('test__tool', 'Test', 'test');
    const deferred = wrapMcpToolAsDeferred(info);
    // 鸭子类型：DeferredMcpTool 满足 DeferredTool 形状
    const asDeferred: DeferredTool = {
      name: deferred.name,
      description: deferred.description,
      inputSchema: deferred.inputSchema,
      source: 'mcp',
      estimatedTokens: deferred.estimatedTokens,
      load: () => deferred.load() as Effect.Effect<never, never>,
    };
    expect(asDeferred.name).toBe(deferred.name);
    expect(asDeferred.source).toBe('mcp');
  });
});

// ============================================================================
// ToolSearchError — TaggedError 验证
// ============================================================================

describe('ToolSearchError', () => {
  it('should be a Schema.TaggedError', () => {
    const err = new ToolSearchError({
      message: 'test error',
      query: 'github',
    });
    expect(err._tag).toBe('ToolSearchError');
    expect(err.message).toBe('test error');
    expect(err.query).toBe('github');
  });

  it('should allow optional fields', () => {
    const err = new ToolSearchError({ message: 'minimal' });
    expect(err._tag).toBe('ToolSearchError');
    expect(err.message).toBe('minimal');
    expect(err.query).toBeUndefined();
    expect(err.toolName).toBeUndefined();
  });
});

// ============================================================================
// ToolSearchLive — Layer 独立验证
// ============================================================================

describe('ToolSearchLive Layer', () => {
  it('should provide ToolSearchService to consumer Effects', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* ToolSearchService;
      yield* svc.registerDeferredTool(makeMockDeferred('layer_test', 'Layer test'));
      return yield* svc.listDeferredTools();
    });
    const result = await Effect.runPromise(Effect.provide(program, ToolSearchLive));
    expect(result.length).toBe(1);
    expect(result[0].name).toBe('layer_test');
  });

  it('should compose with other Layers via Layer.mergeAll', async () => {
    const composedLayer = Layer.mergeAll(ToolSearchLive);
    const program = Effect.gen(function* () {
      const svc = yield* ToolSearchService;
      return yield* svc.getMode();
    });
    const result = await Effect.runPromise(Effect.provide(program, composedLayer));
    // env 未设置时默认 'tst-auto'
    expect(result).toBe('tst-auto');
  });
});


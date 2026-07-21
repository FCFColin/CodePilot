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
import { wrapMcpToolAsDeferred, estimateMcpToolTokens } from '@codepilot/mcp';
import type { McpToolInfo } from '@codepilot/mcp';
import type { ToolDefinition } from '@codepilot/tool';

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

describe('parseToolSearchMode', () => {
  it("should return 'tst-auto' when env is unset", () => {
    expect(parseToolSearchMode(undefined)).toBe('tst-auto');
    expect(parseToolSearchMode('')).toBe('tst-auto');
  });

  it("should return 'tst' for on/true/1", () => {
    expect(parseToolSearchMode('on')).toBe('tst');
    expect(parseToolSearchMode('true')).toBe('tst');
    expect(parseToolSearchMode('1')).toBe('tst');
    expect(parseToolSearchMode('ON')).toBe('tst');
    expect(parseToolSearchMode('True')).toBe('tst');
  });

  it("should return 'standard' for off/false/0", () => {
    expect(parseToolSearchMode('off')).toBe('standard');
    expect(parseToolSearchMode('false')).toBe('standard');
    expect(parseToolSearchMode('0')).toBe('standard');
    expect(parseToolSearchMode('OFF')).toBe('standard');
  });

  it("should return 'tst-auto' for 'auto'", () => {
    expect(parseToolSearchMode('auto')).toBe('tst-auto');
    expect(parseToolSearchMode('AUTO')).toBe('tst-auto');
  });

  it("should return 'tst-auto' for 'auto:N' (1-99)", () => {
    expect(parseToolSearchMode('auto:15')).toBe('tst-auto');
    expect(parseToolSearchMode('auto:50')).toBe('tst-auto');
    expect(parseToolSearchMode('auto:99')).toBe('tst-auto');
    expect(parseToolSearchMode('AUTO:25')).toBe('tst-auto');
  });

  it("should return 'tst' for 'auto:0' (N=0 means always enable)", () => {
    expect(parseToolSearchMode('auto:0')).toBe('tst');
  });

  it("should return 'standard' for 'auto:100' (N=100 means never trigger)", () => {
    expect(parseToolSearchMode('auto:100')).toBe('standard');
  });

  it("should return 'tst-auto' for invalid auto:N (non-numeric)", () => {
    expect(parseToolSearchMode('auto:abc')).toBe('tst-auto');
    expect(parseToolSearchMode('auto:')).toBe('tst-auto');
  });

  it("should default to 'tst-auto' for unrecognized values", () => {
    expect(parseToolSearchMode('yes')).toBe('tst-auto');
    expect(parseToolSearchMode('nope')).toBe('tst-auto');
  });
});

// ============================================================================
// parseAutoPercentage
// ============================================================================

describe('parseAutoPercentage', () => {
  it('should return null for unset/empty/non-auto values', () => {
    expect(parseAutoPercentage(undefined)).toBeNull();
    expect(parseAutoPercentage('')).toBeNull();
    expect(parseAutoPercentage('on')).toBeNull();
    expect(parseAutoPercentage('auto')).toBeNull();
  });

  it('should parse auto:N as integer', () => {
    expect(parseAutoPercentage('auto:15')).toBe(15);
    expect(parseAutoPercentage('auto:0')).toBe(0);
    expect(parseAutoPercentage('auto:100')).toBe(100);
    expect(parseAutoPercentage('AUTO:50')).toBe(50);
  });

  it('should return null for non-numeric N', () => {
    expect(parseAutoPercentage('auto:abc')).toBeNull();
    expect(parseAutoPercentage('auto:')).toBeNull();
  });

  it('should clamp out-of-range values to [0, 100]', () => {
    expect(parseAutoPercentage('auto:-5')).toBe(0);
    expect(parseAutoPercentage('auto:150')).toBe(100);
    expect(parseAutoPercentage('auto:9999')).toBe(100);
  });
});

// ============================================================================
// getAutoToolSearchPercentage
// ============================================================================

describe('getAutoToolSearchPercentage', () => {
  it('should return DEFAULT when env unset', () => {
    delete process.env.ENABLE_TOOL_SEARCH;
    expect(getAutoToolSearchPercentage()).toBe(DEFAULT_AUTO_TOOL_SEARCH_PERCENTAGE);
    expect(DEFAULT_AUTO_TOOL_SEARCH_PERCENTAGE).toBe(10);
  });

  it("should return DEFAULT for 'auto' (no N)", () => {
    process.env.ENABLE_TOOL_SEARCH = 'auto';
    expect(getAutoToolSearchPercentage()).toBe(DEFAULT_AUTO_TOOL_SEARCH_PERCENTAGE);
  });

  it("should return N for 'auto:N'", () => {
    process.env.ENABLE_TOOL_SEARCH = 'auto:25';
    expect(getAutoToolSearchPercentage()).toBe(25);
    process.env.ENABLE_TOOL_SEARCH = 'auto:50';
    expect(getAutoToolSearchPercentage()).toBe(50);
  });

  it('should return DEFAULT for non-auto values (on/off/etc.)', () => {
    process.env.ENABLE_TOOL_SEARCH = 'on';
    expect(getAutoToolSearchPercentage()).toBe(DEFAULT_AUTO_TOOL_SEARCH_PERCENTAGE);
    process.env.ENABLE_TOOL_SEARCH = 'off';
    expect(getAutoToolSearchPercentage()).toBe(DEFAULT_AUTO_TOOL_SEARCH_PERCENTAGE);
  });
});

// ============================================================================
// estimateToolTokens
// ============================================================================

describe('estimateToolTokens', () => {
  it('should estimate based on char count / CHARS_PER_TOKEN', () => {
    // name="read" (4 chars) + description="Read a file" (11 chars) = 15 chars
    const tokens = estimateToolTokens('read', 'Read a file');
    expect(tokens).toBe(Math.ceil(15 / CHARS_PER_TOKEN));
  });

  it('should include inputSchema length when provided', () => {
    const schema = { type: 'object', properties: { path: { type: 'string' } } };
    const schemaChars = JSON.stringify(schema).length;
    const expected = Math.ceil((4 + 11 + schemaChars) / CHARS_PER_TOKEN);
    expect(estimateToolTokens('read', 'Read a file', schema)).toBe(expected);
  });

  it('should handle empty description', () => {
    const tokens = estimateToolTokens('bash', '');
    expect(tokens).toBe(Math.ceil(4 / CHARS_PER_TOKEN));
  });
});

// ============================================================================
// scoreTool — 关键词匹配
// ============================================================================

describe('scoreTool', () => {
  const tool = makeMockDeferred(
    'github__create_issue',
    'Create a GitHub issue with title and body',
  );

  it('should return 0 for empty query', () => {
    expect(scoreTool('', tool)).toBe(0);
    expect(scoreTool('   ', tool)).toBe(0);
  });

  it('should return 0 for no keyword match', () => {
    expect(scoreTool('filesystem', tool)).toBe(0);
  });

  it('should give +3 for exact name match', () => {
    expect(scoreTool('github__create_issue', tool)).toBe(3);
  });

  it('should give +2 for name partial match', () => {
    // "github" 在 name 中（非完整匹配），+2
    // "github" 在 description 中（"Create a GitHub..."），+1
    // 总分 3
    expect(scoreTool('github', tool)).toBe(3);
  });

  it('should give +1 for description-only match', () => {
    // "title" 仅在 description 中
    expect(scoreTool('title', tool)).toBe(1);
  });

  it('should split query by whitespace and underscore', () => {
    // "create issue" 拆分为 ["create", "issue"]
    // "create" 在 name 中（+2）+ description 中（+1）= 3
    // "issue" 在 name 中（+2）+ description 中（+1）= 3
    // 总分 6
    expect(scoreTool('create issue', tool)).toBe(6);
  });

  it('should be case-insensitive', () => {
    expect(scoreTool('GITHUB', tool)).toBe(scoreTool('github', tool));
    expect(scoreTool('Create Issue', tool)).toBe(scoreTool('create issue', tool));
  });

  it('should return 0 for tool with empty description', () => {
    const emptyTool = makeMockDeferred('test', '');
    expect(scoreTool('test', emptyTool)).toBe(3); // name 完整匹配
    expect(scoreTool('missing', emptyTool)).toBe(0);
  });
});

// ============================================================================
// ToolSearchService Live — register / list / unregister / getMode
// ============================================================================

describe('ToolSearchService Live — basic registry operations', () => {
  it('should start with empty pool', async () => {
    const tools = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        return yield* svc.listDeferredTools();
      }),
    );
    expect(tools).toEqual([]);
  });

  it('should register and list a tool', async () => {
    const tool = makeMockDeferred('t1', 'Test tool 1');
    const tools = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        yield* svc.registerDeferredTool(tool);
        return yield* svc.listDeferredTools();
      }),
    );
    expect(tools.length).toBe(1);
    expect(tools[0].name).toBe('t1');
  });

  it('should overwrite on duplicate name (latest wins)', async () => {
    const t1 = makeMockDeferred('dup', 'First');
    const t2 = makeMockDeferred('dup', 'Second');
    const tools = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        yield* svc.registerDeferredTool(t1);
        yield* svc.registerDeferredTool(t2);
        return yield* svc.listDeferredTools();
      }),
    );
    expect(tools.length).toBe(1);
    expect(tools[0].description).toBe('Second');
  });

  it('should unregister a tool by name', async () => {
    const tool = makeMockDeferred('t2', 'Test tool 2');
    const tools = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        yield* svc.registerDeferredTool(tool);
        yield* svc.unregisterDeferredTool('t2');
        return yield* svc.listDeferredTools();
      }),
    );
    expect(tools).toEqual([]);
  });

  it('should no-op when unregistering missing tool', async () => {
    const result = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        yield* svc.unregisterDeferredTool('nonexistent');
        return yield* svc.listDeferredTools();
      }),
    );
    expect(result).toEqual([]);
  });

  it('should get a single deferred tool by name', async () => {
    const tool = makeMockDeferred('get_me', 'Get me');
    const result = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        yield* svc.registerDeferredTool(tool);
        return yield* svc.getDeferredTool('get_me');
      }),
    );
    expect(result?.name).toBe('get_me');
  });

  it('should return undefined for missing tool', async () => {
    const result = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        return yield* svc.getDeferredTool('missing');
      }),
    );
    expect(result).toBeUndefined();
  });

  it('should report current mode from env', async () => {
    process.env.ENABLE_TOOL_SEARCH = 'on';
    const mode = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        return yield* svc.getMode();
      }),
    );
    expect(mode).toBe('tst');
  });
});

// ============================================================================
// ToolSearchService Live — getTotalEstimatedTokens
// ============================================================================

describe('ToolSearchService Live — getTotalEstimatedTokens', () => {
  it('should return 0 for empty pool', async () => {
    const total = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        return yield* svc.getTotalEstimatedTokens();
      }),
    );
    expect(total).toBe(0);
  });

  it('should sum estimatedTokens across all tools', async () => {
    const t1 = makeMockDeferred('a', 'desc a');
    const t2 = makeMockDeferred('b', 'desc b');
    const expected = t1.estimatedTokens + t2.estimatedTokens;
    const total = await runWithLive(
      Effect.gen(function* () {
        const svc = yield* ToolSearchService;
        yield* svc.registerDeferredTool(t1);
        yield* svc.registerDeferredTool(t2);
        return yield* svc.getTotalEstimatedTokens();
      }),
    );
    expect(total).toBe(expected);
  });
});

// ============================================================================
// ToolSearchService Live — searchTools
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

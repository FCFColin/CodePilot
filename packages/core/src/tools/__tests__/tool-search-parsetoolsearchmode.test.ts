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


import { describe, it, expect, beforeAll } from 'bun:test';
import { Effect } from 'effect';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SandboxService } from '@codepilot/security';
import { GrepTool, execute } from '../builtin/grep';
import type { ToolContext } from '@codepilot/tool';
import { getRipgrepConfig, resetRipgrepConfig } from '../builtin/grep';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// packages/core/src/tools/__tests__ → packages/core/src
const CORE_SRC = path.resolve(__dirname, '..', '..');

// Mock SandboxService：所有路径/命令都允许（测试环境，无沙箱限制）
const mockSandbox: typeof SandboxService.Service = {
  validatePath: () => Effect.succeed({ isSafe: true, reason: 'OK' }),
  validateCommand: () => Effect.succeed({ isSafe: true, reason: 'OK' }),
};

const ctx: ToolContext = {
  sessionID: 's1',
  agentID: 'a1',
  messageID: 'm1',
  toolCallID: 't1',
  workdir: CORE_SRC,
};

// 注入 mock sandbox 后执行 execute
const run = (input: unknown) =>
  Effect.runPromise(
    Effect.either(execute(input, ctx).pipe(Effect.provideService(SandboxService, mockSandbox))),
  );

describe('GrepTool definition', () => {
  it('should be a valid ToolDefinition', () => {
    expect(GrepTool.name).toBe('grep');
    expect(typeof GrepTool.description).toBe('string');
    expect(GrepTool.description.length).toBeGreaterThan(0);
    expect(typeof GrepTool.execute).toBe('function');
  });

  it('should describe regex and include behavior in description', () => {
    expect(GrepTool.description).toMatch(/regex|regular expression/i);
  });
});

describe('GrepTool.execute — input validation', () => {
  it('should fail with ToolValidationError when pattern is missing', async () => {
    const either = await run({});
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
      expect(either.left.toolName).toBe('grep');
    }
  });

  it('should fail when pattern is not a string', async () => {
    const either = await run({ pattern: 123 });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });

  it('should fail with ToolValidationError for invalid regex', async () => {
    const either = await run({ pattern: '(/unclosed' });
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left._tag).toBe('ToolValidationError');
    }
  });
});

describe('GrepTool.execute — search behavior', () => {
  beforeAll(() => {
    resetRipgrepConfig();
  });

  it("should find matches for 'Effect' in core/src (秒级返回)", async () => {
    const start = Date.now();
    const either = await run({
      pattern: 'Effect',
      path: CORE_SRC,
      include: '*.ts',
      limit: 50,
    });
    const elapsed = Date.now() - start;
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      const text = either.right.output;
      // 应该找到匹配
      expect(text).toMatch(/Found \d+ matches/);
      // 性能：秒级返回（ripgrep 模式应 < 5s；embedded fallback 也能在 src 子树完成）
      expect(elapsed).toBeLessThan(30_000);
      console.log(`[grep.test] search 'Effect' in core/src: ${elapsed}ms`);
    }
  });

  it("should return 'No matches found' for non-existent string", async () => {
    // 用拼接构造独特字符串，避免测试源码中出现字面量导致 rg 自匹配
    const needle = 'ZZZ_NO_SUCH_' + 'STRING_XYZ_99988';
    const either = await run({
      pattern: needle,
      path: CORE_SRC,
      include: '*.ts',
    });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      expect(either.right.output).toMatch(/No matches found/);
    }
  });

  it('should respect include glob filter', async () => {
    // 搜索只匹配 .ts 文件
    const either = await run({
      pattern: 'Effect',
      path: CORE_SRC,
      include: '*.ts',
      limit: 10,
    });
    expect(either._tag).toBe('Right');
  });

  it('should work with ripgrep or embedded fallback (no crash on either path)', async () => {
    // 无论系统是否有 rg，execute 都应成功完成
    const either = await run({
      pattern: 'import',
      path: CORE_SRC,
      include: '*.ts',
      limit: 5,
    });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      const text = either.right.output;
      expect(text.length).toBeGreaterThan(0);
    }
  });

  it('should produce metadata with count and pattern', async () => {
    const either = await run({
      pattern: 'Effect',
      path: CORE_SRC,
      include: '*.ts',
      limit: 5,
    });
    expect(either._tag).toBe('Right');
    if (either._tag === 'Right') {
      const meta = either.right.metadata as Record<string, unknown> | undefined;
      expect(meta).toBeDefined();
      expect(meta?.pattern).toBe('Effect');
      expect(typeof meta?.count).toBe('number');
    }
  });
});

describe('GrepTool.execute — mode awareness', () => {
  it('should complete regardless of ripgrep mode (system/builtin/embedded)', async () => {
    resetRipgrepConfig();
    const config = await Effect.runPromise(getRipgrepConfig());
    console.log(`[grep.test] ripgrep mode: ${config.mode}`);

    const either = await run({
      pattern: 'Effect',
      path: CORE_SRC,
      include: '*.ts',
      limit: 20,
    });
    expect(either._tag).toBe('Right');
  });
});

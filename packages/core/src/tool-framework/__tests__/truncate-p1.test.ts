/**
 * P1-2 测试: tool-framework/truncate.ts
 * 目标覆盖率: 11.7% → ≥ 85%
 *
 * 覆盖:
 * - truncateText 纯函数 (边界值 + 多字节 + 省略标记)
 * - TruncateServiceNoopLive (output/write/limits/cleanup + head/tail 方向)
 * - TruncateServiceLive (文件写入 + 行/字节超限 + cleanup)
 * - 常量导出
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Effect } from 'effect';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import * as nodeOs from 'node:os';
import {
  truncateText,
  TruncateService,
  TruncateServiceLive,
  TruncateServiceNoopLive,
  TruncateError,
  MAX_LINES,
  MAX_BYTES,
  RETENTION_MS,
  TRUNCATION_DIR,
  type TruncateResult,
} from '../truncate';

// ============================================================================
// 辅助
// ============================================================================

const runWith = <A, E>(program: Effect.Effect<A, E, TruncateService>): Promise<A> =>
  Effect.runPromise(Effect.provide(program, TruncateServiceNoopLive));

const runWithLive = <A, E>(program: Effect.Effect<A, E, TruncateService>): Promise<A> =>
  Effect.runPromise(Effect.provide(program, TruncateServiceLive));

/** 构造超长行文本（每行短，行数多）。 */
function makeManyLines(count: number): string {
  return Array.from({ length: count }, (_, i) => `line-${i}`).join('\n');
}

/** 构造单行超长字节数（CJK 字符，每字符 3 字节）。 */
function makeLongBytes(byteTarget: number): string {
  // 每个 '中' 字 3 字节
  return '中'.repeat(Math.ceil(byteTarget / 3) + 10);
}

// ============================================================================
// truncateText — 纯函数
// ============================================================================

describe('truncateText', () => {
  it('空字符串输入返回空字符串', () => {
    expect(truncateText('', 100)).toBe('');
  });

  it('maxChars <= 0 时不截断（视为不限制）', () => {
    const text = 'hello world';
    expect(truncateText(text, 0)).toBe(text);
    expect(truncateText(text, -1)).toBe(text);
  });

  it('文本长度等于 maxChars 时不截断', () => {
    const text = 'abcdef';
    expect(truncateText(text, 6)).toBe('abcdef');
  });

  it('文本长度小于 maxChars 时不截断', () => {
    const text = 'abc';
    expect(truncateText(text, 10)).toBe('abc');
  });

  it('ASCII 文本超过 maxChars 时在正确位置截断', () => {
    const text = 'abcdefghij';
    const result = truncateText(text, 4);
    expect(result.startsWith('abcd')).toBe(true);
    expect(result).toContain('... [truncated 6 chars]');
  });

  it('截断标记包含被截去的字符数', () => {
    const text = '0123456789'; // 10 字符
    const result = truncateText(text, 3);
    expect(result).toBe('012\n... [truncated 7 chars]');
  });

  it('多字节 Unicode (CJK) 字符按字符串长度截断 (不切字节)', () => {
    const text = '中文字符串测试';
    const result = truncateText(text, 3);
    expect(result.startsWith('中文字')).toBe(true);
    expect(result).toContain('... [truncated 4 chars]');
  });

  it('emoji 字符按 UTF-16 码元截断（surrogate pair 不拆分需 even maxChars）', () => {
    // '😀'.length === 2 (surrogate pair)，truncateText 按 String.length 截断
    const text = '😀😁😂🤣😃😄'; // 6 emoji = 12 UTF-16 码元
    // maxChars=4 → 保留 2 个完整 emoji (4 码元)，被截去 8 码元
    const result = truncateText(text, 4);
    expect(result.startsWith('😀😁')).toBe(true);
    expect(result).toContain('... [truncated 8 chars]');
  });

  it('恰好超出 1 字符时正确截断', () => {
    const text = 'abcde';
    const result = truncateText(text, 4);
    expect(result).toBe('abcd\n... [truncated 1 chars]');
  });
});

// ============================================================================
// 常量
// ============================================================================

describe('常量', () => {
  it('MAX_LINES 默认 2000', () => {
    expect(MAX_LINES).toBe(2000);
  });

  it('MAX_BYTES 默认 50KB', () => {
    expect(MAX_BYTES).toBe(50 * 1024);
  });

  it('RETENTION_MS 为 7 天的毫秒数', () => {
    expect(RETENTION_MS).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it('TRUNCATION_DIR 在系统 tmp 下', () => {
    expect(TRUNCATION_DIR).toContain(nodePath.sep);
    expect(TRUNCATION_DIR.startsWith(nodeOs.tmpdir())).toBe(true);
  });

  it('TruncateError 是 Schema.TaggedError', () => {
    const err = new TruncateError({ message: 'test' });
    expect(err._tag).toBe('TruncateError');
    expect(err.message).toBe('test');
  });
});

// ============================================================================
// TruncateServiceNoopLive — 降级实现
// ============================================================================

describe('TruncateServiceNoopLive', () => {
  it('limits 返回默认值', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.limits();
    });
    const result = await runWith(program);
    expect(result.maxLines).toBe(MAX_LINES);
    expect(result.maxBytes).toBe(MAX_BYTES);
  });

  it('write 返回 <noop>', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.write('content');
    });
    expect(await runWith(program)).toBe('<noop>');
  });

  it('cleanup 返回 void', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.cleanup();
    });
    expect(await runWith(program)).toBeUndefined();
  });

  it('output 在限制内返回 truncated:false 原文', async () => {
    const text = 'short text';
    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.output(text);
    });
    const result = await runWith(program);
    expect(result.truncated).toBe(false);
    if (!result.truncated) {
      expect(result.content).toBe(text);
    }
  });

  it('output 超过行数限制触发截断 (head 方向)', async () => {
    const text = makeManyLines(MAX_LINES + 10);
    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.output(text);
    });
    const result = await runWith(program);
    expect(result.truncated).toBe(true);
    if (result.truncated) {
      expect(result.outputPath).toBe('<noop>');
      expect(result.content).toContain('truncated');
      // head 方向：保留开头
      expect(result.content.startsWith('line-0')).toBe(true);
    }
  });

  it('output 超过字节限制触发截断', async () => {
    const text = makeLongBytes(MAX_BYTES + 100);
    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.output(text);
    });
    const result = await runWith(program);
    expect(result.truncated).toBe(true);
  });

  it('output tail 方向保留末尾', async () => {
    const text = makeManyLines(MAX_LINES + 10);
    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.output(text, { direction: 'tail' });
    });
    const result = await runWith(program);
    expect(result.truncated).toBe(true);
    if (result.truncated) {
      // tail 方向：preview 在末尾，前面是 truncated 提示
      expect(result.content).toContain('truncated');
      // 最后一行应当被保留（preview 末尾）
      expect(result.content.endsWith(`line-${MAX_LINES + 9}`)).toBe(true);
    }
  });

  it('output 自定义 maxLines 覆盖默认值', async () => {
    const text = makeManyLines(20);
    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.output(text, { maxLines: 5 });
    });
    const result = await runWith(program);
    expect(result.truncated).toBe(true);
  });

  it('output 自定义 maxBytes 覆盖默认值', async () => {
    const text = 'a'.repeat(200);
    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.output(text, { maxBytes: 50 });
    });
    const result = await runWith(program);
    expect(result.truncated).toBe(true);
  });

  it('output 同时满足行数和字节数限制时不截断', async () => {
    const text = 'a'.repeat(100);
    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.output(text, { maxLines: 100, maxBytes: 1000 });
    });
    const result = await runWith(program);
    expect(result.truncated).toBe(false);
  });
});

// ============================================================================
// TruncateServiceLive — 文件系统实现
// ============================================================================

describe('TruncateServiceLive', () => {
  // 每个测试前清理截断目录，避免历史文件干扰
  beforeEach(async () => {
    try {
      const entries = await nodeFs.readdir(TRUNCATION_DIR);
      await Promise.all(
        entries.map((e) => nodeFs.unlink(nodePath.join(TRUNCATION_DIR, e)).catch(() => {})),
      );
    } catch {
      // 目录不存在，忽略
    }
  });

  afterEach(async () => {
    try {
      const entries = await nodeFs.readdir(TRUNCATION_DIR);
      await Promise.all(
        entries.map((e) => nodeFs.unlink(nodePath.join(TRUNCATION_DIR, e)).catch(() => {})),
      );
    } catch {
      // ignore
    }
  });

  it('limits 返回默认值', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.limits();
    });
    const result = await runWithLive(program);
    expect(result.maxLines).toBe(MAX_LINES);
    expect(result.maxBytes).toBe(MAX_BYTES);
  });

  it('write 创建文件并返回路径', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.write('hello world');
    });
    const filePath = await runWithLive(program);
    expect(filePath.startsWith(TRUNCATION_DIR)).toBe(true);
    const content = await nodeFs.readFile(filePath, 'utf-8');
    expect(content).toBe('hello world');
  });

  it('output 在限制内返回原文 (truncated:false)', async () => {
    const text = 'short content';
    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.output(text);
    });
    const result = await runWithLive(program);
    expect(result.truncated).toBe(false);
    if (!result.truncated) {
      expect(result.content).toBe(text);
    }
  });

  it('output 超过行数限制时写入文件并返回预览+提示', async () => {
    const text = makeManyLines(MAX_LINES + 50);
    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.output(text);
    });
    const result = await runWithLive(program);
    expect(result.truncated).toBe(true);
    if (result.truncated) {
      expect(result.outputPath.startsWith(TRUNCATION_DIR)).toBe(true);
      expect(result.content).toContain('truncated');
      expect(result.content).toContain('Full output saved to:');
      // 文件存在且包含完整内容
      const fileContent = await nodeFs.readFile(result.outputPath, 'utf-8');
      expect(fileContent).toBe(text);
    }
  });

  it('output head 方向 preview 在前，hint 在后', async () => {
    const text = makeManyLines(MAX_LINES + 10);
    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.output(text, { direction: 'head' });
    });
    const result = await runWithLive(program);
    expect(result.truncated).toBe(true);
    if (result.truncated) {
      // 头部 preview 在前
      expect(result.content.indexOf('line-0')).toBeLessThan(result.content.indexOf('saved to'));
    }
  });

  it('output tail 方向 hint 在前，preview 在后', async () => {
    const text = makeManyLines(MAX_LINES + 10);
    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.output(text, { direction: 'tail' });
    });
    const result = await runWithLive(program);
    expect(result.truncated).toBe(true);
    if (result.truncated) {
      // tail: hint 在前，preview 在后
      expect(result.content.indexOf('saved to')).toBeLessThan(result.content.lastIndexOf('line-'));
    }
  });

  it('cleanup 删除过期文件', async () => {
    // 创建一个旧的（已过期）文件
    await nodeFs.mkdir(TRUNCATION_DIR, { recursive: true });
    const oldFile = nodePath.join(TRUNCATION_DIR, 'tool_old.txt');
    await nodeFs.writeFile(oldFile, 'old', { mode: 0o600 });
    // 修改 mtime 到 8 天前
    const oldTime = new Date(Date.now() - RETENTION_MS - 86_400_000);
    await nodeFs.utimes(oldFile, oldTime, oldTime);

    // 创建一个新文件（未过期）
    const newFile = nodePath.join(TRUNCATION_DIR, 'tool_new.txt');
    await nodeFs.writeFile(newFile, 'new', { mode: 0o600 });

    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.cleanup();
    });
    await runWithLive(program);

    // 旧文件被删除
    await expect(nodeFs.stat(oldFile)).rejects.toThrow();
    // 新文件保留
    const stat = await nodeFs.stat(newFile);
    expect(stat.isFile()).toBe(true);
  });

  it('cleanup 在目录不存在时不抛错', async () => {
    // 删除目录
    try {
      await nodeFs.rm(TRUNCATION_DIR, { recursive: true });
    } catch {
      // ignore
    }
    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.cleanup();
    });
    await expect(runWithLive(program)).resolves.toBeUndefined();
  });

  it('cleanup 跳过非 tool_ 前缀的文件', async () => {
    await nodeFs.mkdir(TRUNCATION_DIR, { recursive: true });
    const otherFile = nodePath.join(TRUNCATION_DIR, 'other.txt');
    await nodeFs.writeFile(otherFile, 'keep me', { mode: 0o600 });
    // 设为过期
    const oldTime = new Date(Date.now() - RETENTION_MS - 86_400_000);
    await nodeFs.utimes(otherFile, oldTime, oldTime);

    const program = Effect.gen(function* () {
      const svc = yield* TruncateService;
      return yield* svc.cleanup();
    });
    await runWithLive(program);

    // 非 tool_ 前缀文件保留
    const stat = await nodeFs.stat(otherFile);
    expect(stat.isFile()).toBe(true);
  });
});

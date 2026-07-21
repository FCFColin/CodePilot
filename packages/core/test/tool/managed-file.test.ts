// managed-file.test.ts — SubTask 17.4: Managed Tool Output File 测试
// 对应 spec: bridge-benchmark-gaps-v1 Task 17 SubTask 17.4
//
// 测试范围：
// - 默认配置常量（DEFAULT_THRESHOLD=100KB / DEFAULT_BASE_DIR）
// - write 创建 Managed File（<nameHint>-<uuid>.txt，含 nameHint 清洗/截断）
// - read 按 id 读取
// - delete 按 id 删除
// - list 列出所有引用
// - shouldManage 阈值判断（默认/自定义 threshold）
// - toManagedUri / parseManagedUri URI 转换（含往返一致）
// - 集成场景：超阈值写入 + URI 引用 / 未超阈值不写入
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Effect } from 'effect';
import path from 'node:path';
import os from 'node:os';
import { promises as fs } from 'node:fs';
import {
  ManagedFiles,
  makeManagedFilesLive,
  ManagedFilesLive,
  toManagedUri,
  parseManagedUri,
  DEFAULT_BASE_DIR,
  DEFAULT_THRESHOLD,
  ManagedFileError,
} from '../../src/tools/registry/managed-file';

// ============================================================================
// 辅助：每个测试独立临时目录 + Layer（状态隔离 + 文件系统隔离）
// ============================================================================

let testBaseDir: string;

beforeEach(() => {
  testBaseDir = path.join(
    os.tmpdir(),
    `cp-test-managed-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  );
});

afterEach(async () => {
  if (testBaseDir) {
    await fs.rm(testBaseDir, { recursive: true, force: true }).catch(() => {});
  }
});

const runWith = <A, E>(
  program: Effect.Effect<A, E, ManagedFiles>,
  threshold: number = DEFAULT_THRESHOLD,
): Promise<A> => {
  const layer = makeManagedFilesLive({ baseDir: testBaseDir, threshold });
  return Effect.runPromise(Effect.provide(program, layer));
};

// ============================================================================
// SubTask 17.4: Managed Tool Output File
// ============================================================================

describe('SubTask 17.4: Managed Tool Output File', () => {
  // --- 默认配置常量 ---
  describe('默认配置常量', () => {
    it('DEFAULT_THRESHOLD 为 100KB（100 * 1024 bytes）', () => {
      expect(DEFAULT_THRESHOLD).toBe(100 * 1024);
    });

    it('DEFAULT_BASE_DIR 为 <os.tmpdir()>/codepilot-managed', () => {
      expect(DEFAULT_BASE_DIR).toBe(path.join(os.tmpdir(), 'codepilot-managed'));
    });

    it('ManagedFilesLive 是 Layer（默认配置可装配）', () => {
      // 仅验证 Layer 存在，不实际装配（避免污染默认目录）
      expect(ManagedFilesLive).toBeDefined();
    });
  });

  // --- write 创建 Managed File ---
  describe('write 创建 Managed File', () => {
    it('返回 ManagedFileRef，含 scheme/id/path/size/createdAt', async () => {
      const ref = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          return yield* svc.write('hello world', { nameHint: 'test' });
        }),
      );
      expect(ref.scheme).toBe('managed');
      expect(typeof ref.id).toBe('string');
      expect(ref.id.length).toBeGreaterThan(0);
      expect(ref.path).toContain(testBaseDir);
      expect(ref.size).toBe(Buffer.byteLength('hello world', 'utf8'));
      expect(ref.createdAt).toBeGreaterThan(0);
    });

    it('文件实际写入磁盘', async () => {
      const ref = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          return yield* svc.write('disk content', { nameHint: 'disk' });
        }),
      );
      const stat = await fs.stat(ref.path);
      expect(stat.isFile()).toBe(true);
      const content = await fs.readFile(ref.path, 'utf8');
      expect(content).toBe('disk content');
    });

    it('文件名格式：<nameHint>-<uuid>.txt', async () => {
      const ref = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          return yield* svc.write('content', { nameHint: 'myhint' });
        }),
      );
      const filename = path.basename(ref.path);
      expect(filename.startsWith('myhint-')).toBe(true);
      expect(filename.endsWith('.txt')).toBe(true);
    });

    it('无 nameHint 时文件名为 <uuid>.txt', async () => {
      const ref = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          return yield* svc.write('content');
        }),
      );
      const filename = path.basename(ref.path);
      expect(filename).toMatch(
        /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.txt$/,
      );
    });

    it('nameHint 含特殊字符时被清洗（替换为 _）', async () => {
      const ref = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          return yield* svc.write('content', { nameHint: 'bad/name.here' });
        }),
      );
      const filename = path.basename(ref.path);
      expect(filename.startsWith('bad_name_here-')).toBe(true);
      expect(filename.endsWith('.txt')).toBe(true);
    });

    it('nameHint 超长时截断至 32 字符', async () => {
      const longHint = 'a'.repeat(100);
      const ref = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          return yield* svc.write('content', { nameHint: longHint });
        }),
      );
      const filename = path.basename(ref.path);
      // filename 格式：<safeHint>-<uuid>.txt
      // uuid 固定 36 字符（8-4-4-4-12），去掉末尾 "-<uuid>.txt"（1+36+4=41 字符）得 safeHint
      const withoutExt = filename.slice(0, filename.length - '.txt'.length);
      const safeHint = withoutExt.slice(0, withoutExt.length - 37); // 去掉 "-<uuid>"
      expect(safeHint.length).toBeLessThanOrEqual(32);
    });

    it('写入空字符串内容', async () => {
      const ref = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          return yield* svc.write('', { nameHint: 'empty' });
        }),
      );
      expect(ref.size).toBe(0);
      const content = await fs.readFile(ref.path, 'utf8');
      expect(content).toBe('');
    });

    it('多次写入生成不同 id（globally unique）', async () => {
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          const r1 = yield* svc.write('one', { nameHint: 'a' });
          const r2 = yield* svc.write('two', { nameHint: 'b' });
          const r3 = yield* svc.write('three', { nameHint: 'c' });
          return [r1, r2, r3];
        }),
      );
      const ids = result.map((r) => r.id);
      expect(new Set(ids).size).toBe(3); // 唯一
    });
  });

  // --- read 按 id 读取 ---
  describe('read 按 id 读取', () => {
    it('read 返回写入的内容', async () => {
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          const ref = yield* svc.write('readable content', { nameHint: 'readtest' });
          const content = yield* svc.read(ref.id);
          return content;
        }),
      );
      expect(result).toBe('readable content');
    });

    it('read 不存在的 id 抛 ManagedFileError', async () => {
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          return yield* Effect.either(svc.read('nonexistent-id'));
        }),
      );
      expect(result._tag).toBe('Left');
      if (result._tag === 'Left') {
        expect(result.left).toBeInstanceOf(ManagedFileError);
      }
    });
  });

  // --- delete 按 id 删除 ---
  describe('delete 按 id 删除', () => {
    it('delete 移除文件并从 list 中消失', async () => {
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          const ref = yield* svc.write('to delete', { nameHint: 'del' });
          yield* svc.delete(ref.id);
          const list = yield* svc.list();
          return { ref, listContains: list.some((r) => r.id === ref.id) };
        }),
      );
      expect(result.listContains).toBe(false);
      await expect(fs.stat(result.ref.path)).rejects.toThrow();
    });

    it('delete 不存在的 id 抛 ManagedFileError', async () => {
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          return yield* Effect.either(svc.delete('nonexistent-id'));
        }),
      );
      expect(result._tag).toBe('Left');
      if (result._tag === 'Left') {
        expect(result.left).toBeInstanceOf(ManagedFileError);
      }
    });
  });

  // --- list 列出所有引用 ---
  describe('list 列出所有引用', () => {
    it('list 返回所有已写入的 ManagedFileRef', async () => {
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          yield* svc.write('one', { nameHint: 'a' });
          yield* svc.write('two', { nameHint: 'b' });
          yield* svc.write('three', { nameHint: 'c' });
          return yield* svc.list();
        }),
      );
      expect(result).toHaveLength(3);
      for (const ref of result) {
        expect(ref.scheme).toBe('managed');
      }
    });

    it('空 list 返回空数组', async () => {
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          return yield* svc.list();
        }),
      );
      expect(result).toEqual([]);
    });
  });

  // --- shouldManage 阈值判断 ---
  describe('shouldManage 阈值判断', () => {
    it('内容未超阈值返回 false', async () => {
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          return svc.shouldManage('small content');
        }),
      );
      expect(result).toBe(false);
    });

    it('内容超过阈值返回 true', async () => {
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          const big = 'x'.repeat(DEFAULT_THRESHOLD + 1);
          return svc.shouldManage(big);
        }),
      );
      expect(result).toBe(true);
    });

    it('内容等于阈值返回 false（严格大于）', async () => {
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          const exact = 'x'.repeat(DEFAULT_THRESHOLD);
          return svc.shouldManage(exact);
        }),
      );
      expect(result).toBe(false);
    });

    it('自定义 threshold 生效', async () => {
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          return svc.shouldManage('10 bytes!!'); // 10 bytes
        }),
        9, // threshold = 9 bytes，10 > 9 → true
      );
      expect(result).toBe(true);
    });

    it('空字符串未超阈值返回 false', async () => {
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          return svc.shouldManage('');
        }),
      );
      expect(result).toBe(false);
    });
  });

  // --- toManagedUri / parseManagedUri URI 转换 ---
  describe('toManagedUri / parseManagedUri URI 转换', () => {
    it('toManagedUri 将 ref 转为 managed://<id> URI', async () => {
      const ref = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          return yield* svc.write('uri test', { nameHint: 'uri' });
        }),
      );
      const uri = toManagedUri(ref);
      expect(uri).toBe(`managed://${ref.id}`);
      expect(uri.startsWith('managed://')).toBe(true);
    });

    it('toManagedUri 不暴露文件系统路径', async () => {
      const ref = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          return yield* svc.write('secret path', { nameHint: 'secret' });
        }),
      );
      const uri = toManagedUri(ref);
      expect(uri).not.toContain(ref.path);
      expect(uri).not.toContain(testBaseDir);
    });

    it('parseManagedUri 解析合法 URI 返回 id', () => {
      const id = '550e8400-e29b-41d4-a716-446655440000';
      const uri = `managed://${id}`;
      expect(parseManagedUri(uri)).toBe(id);
    });

    it('parseManagedUri 解析非法 URI 返回 null', () => {
      expect(parseManagedUri('managed://not-a-uuid')).toBeNull();
      expect(parseManagedUri('http://example.com')).toBeNull();
      expect(parseManagedUri('managed://')).toBeNull();
      expect(parseManagedUri('')).toBeNull();
      expect(parseManagedUri('managed://550e8400-e29b-41d4-a716-446655440000/extra')).toBeNull();
    });

    it('toManagedUri + parseManagedUri 往返一致', async () => {
      const ref = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          return yield* svc.write('roundtrip', { nameHint: 'rt' });
        }),
      );
      const uri = toManagedUri(ref);
      const parsedId = parseManagedUri(uri);
      expect(parsedId).toBe(ref.id);
    });
  });

  // --- 集成场景：超阈值写入 + URI 引用 ---
  describe('集成场景：超阈值写入 + URI 引用', () => {
    it('超过 threshold 的输出写入 Managed File，返回的 ref 可转 URI', async () => {
      const bigContent = 'x'.repeat(DEFAULT_THRESHOLD + 1000);
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          const should = svc.shouldManage(bigContent);
          if (!should) throw new Error('应超过阈值');
          const ref = yield* svc.write(bigContent, { nameHint: 'big' });
          const uri = toManagedUri(ref);
          const parsedId = parseManagedUri(uri);
          if (!parsedId) throw new Error('URI 解析失败');
          const readBack = yield* svc.read(parsedId);
          return { ref, uri, readBack };
        }),
      );
      expect(result.readBack).toBe(bigContent);
      expect(result.uri).toBe(`managed://${result.ref.id}`);
      expect(result.uri).not.toContain(result.ref.path);
    });

    it('未超过 threshold 的输出 shouldManage 返回 false（不写入）', async () => {
      const smallContent = 'small output';
      const should = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          return svc.shouldManage(smallContent);
        }),
      );
      expect(should).toBe(false);
    });

    it('大文件写入后可通过 URI 解析 id 读回完整内容', async () => {
      const bigContent = 'y'.repeat(DEFAULT_THRESHOLD * 2); // 200KB
      const result = await runWith(
        Effect.gen(function* () {
          const svc = yield* ManagedFiles;
          const ref = yield* svc.write(bigContent, { nameHint: 'large' });
          const uri = toManagedUri(ref);
          const id = parseManagedUri(uri);
          if (!id) throw new Error('URI 解析失败');
          const readBack = yield* svc.read(id);
          return { ref, readBack, size: ref.size };
        }),
      );
      expect(result.readBack).toBe(bigContent);
      expect(result.size).toBe(Buffer.byteLength(bigContent, 'utf8'));
      expect(result.size).toBe(DEFAULT_THRESHOLD * 2);
    });
  });
});

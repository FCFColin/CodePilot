// T8.1: memories.json 格式验证测试
// 验证 exportToJson / importFromJson / MemoryJsonEntry schema
//
// 覆盖:
// - T8.1.1: JSON schema (scope / content / created_at / tags) 字段存在
// - T8.1.2: exportToJson 导出格式正确（snake_case, 数组, JSON 字符串）
// - T8.1.2: importFromJson 导入 upsert 语义
// - T8.1.3: memories.json 格式被验证（Effect Schema 解码）
import { describe, it, expect } from 'bun:test';
import { Effect, Schema } from 'effect';
import { MemoryService } from '../service';
import { MemoryTestLive } from '../service';
import { MemoryJsonEntry, MemoryJsonFile } from '../../schema/memory';
import type { MemoryJsonEntry as MemoryJsonEntryType } from '../types';

const runWith = <A, E>(
  effect: Effect.Effect<A, E, MemoryService>,
  options?: { workspaceRoot?: string },
) =>
  Effect.runPromise(
    effect.pipe(Effect.provide(MemoryTestLive({ workspaceRoot: options?.workspaceRoot }))),
  );

// ============================================================================
// T8.1.1: JSON Schema 字段验证
// ============================================================================

describe('T8.1.1: MemoryJsonEntry Schema 字段', () => {
  it('MemoryJsonEntry schema 含 key/content/scope/created_at/tags 字段', () => {
    // 构造合法条目，验证 Schema 可解码
    const validEntry = {
      key: 'test-key',
      content: 'test content',
      scope: 'project',
      workspace_root: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      schema_version: 1,
      tags: ['a', 'b'],
    };
    const decoded = Schema.decodeSync(MemoryJsonEntry)(validEntry as any);
    expect(decoded.key).toBe('test-key');
    expect(decoded.content).toBe('test content');
    expect(decoded.scope).toBe('project');
    expect(decoded.created_at).toBe('2026-01-01T00:00:00.000Z');
    expect(decoded.tags).toEqual(['a', 'b']);
  });

  it('MemoryJsonEntry schema scope 仅接受 project / general', () => {
    const base = {
      key: 'k',
      content: 'c',
      workspace_root: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      schema_version: 1,
      tags: [],
    };
    // project / general 应通过
    expect(() => Schema.decodeSync(MemoryJsonEntry)({ ...base, scope: 'project' })).not.toThrow();
    expect(() => Schema.decodeSync(MemoryJsonEntry)({ ...base, scope: 'general' })).not.toThrow();
    // session / 其他应失败
    expect(() =>
      Schema.decodeSync(MemoryJsonEntry)({ ...base, scope: 'session' } as any),
    ).toThrow();
    expect(() =>
      Schema.decodeSync(MemoryJsonEntry)({ ...base, scope: 'invalid' } as any),
    ).toThrow();
  });

  it('MemoryJsonEntry schema 缺少必填字段时失败', () => {
    const base = {
      key: 'k',
      content: 'c',
      scope: 'project',
      workspace_root: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      schema_version: 1,
      tags: [],
    };
    // 缺少 content
    expect(() => {
      const { content, ...rest } = base;
      Schema.decodeSync(MemoryJsonEntry)(rest as any);
    }).toThrow();
    // 缺少 created_at
    expect(() => {
      const { created_at, ...rest } = base;
      Schema.decodeSync(MemoryJsonEntry)(rest as any);
    }).toThrow();
    // 缺少 tags
    expect(() => {
      const { tags, ...rest } = base;
      Schema.decodeSync(MemoryJsonEntry)(rest as any);
    }).toThrow();
  });

  it('MemoryJsonFile schema 为数组格式', () => {
    const entries = [
      {
        key: 'k1',
        content: 'c1',
        scope: 'project',
        workspace_root: null,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
        schema_version: 1,
        tags: [],
      },
      {
        key: 'k2',
        content: 'c2',
        scope: 'general',
        workspace_root: null,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
        schema_version: 1,
        tags: ['x'],
      },
    ];
    const decoded = Schema.decodeSync(MemoryJsonFile)(entries as any);
    expect(Array.isArray(decoded)).toBe(true);
    expect(decoded.length).toBe(2);
    expect(decoded[0].key).toBe('k1');
    expect(decoded[1].tags).toEqual(['x']);
  });
});

// ============================================================================
// T8.1.2: exportToJson 导出格式验证
// ============================================================================

describe('T8.1.2: MemoryService.exportToJson', () => {
  it('空数据库导出空数组 JSON', async () => {
    const json = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        return yield* s.exportToJson();
      }),
    );
    const parsed = JSON.parse(json);
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed.length).toBe(0);
  });

  it('导出为 snake_case 字段名 JSON', async () => {
    const json = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('test-key', 'test content', { tags: ['a', 'b'] });
        return yield* s.exportToJson();
      }),
      { workspaceRoot: '/ws' },
    );
    const parsed = JSON.parse(json);
    expect(parsed.length).toBe(1);
    const entry = parsed[0];
    // snake_case 字段名
    expect(entry).toHaveProperty('key');
    expect(entry).toHaveProperty('content');
    expect(entry).toHaveProperty('scope');
    expect(entry).toHaveProperty('workspace_root');
    expect(entry).toHaveProperty('created_at');
    expect(entry).toHaveProperty('updated_at');
    expect(entry).toHaveProperty('schema_version');
    expect(entry).toHaveProperty('tags');
    // 不含 camelCase 字段
    expect(entry).not.toHaveProperty('workspaceRoot');
    expect(entry).not.toHaveProperty('createdAt');
    expect(entry).not.toHaveProperty('updatedAt');
    expect(entry).not.toHaveProperty('schemaVersion');
    // 值正确
    expect(entry.key).toBe('test-key');
    expect(entry.content).toBe('test content');
    expect(entry.scope).toBe('project');
    expect(entry.workspace_root).toBe('/ws');
    expect(entry.tags).toEqual(['a', 'b']);
    expect(entry.schema_version).toBe(1);
  });

  it('导出可被 MemoryJsonFile Schema 验证', async () => {
    const json = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('k1', 'c1', { scope: 'project', tags: ['t1'] });
        yield* s.add('k2', 'c2', { scope: 'general' });
        return yield* s.exportToJson();
      }),
      { workspaceRoot: '/ws' },
    );
    const parsed = JSON.parse(json);
    // Schema 验证不应抛错
    const decoded = Schema.decodeSync(MemoryJsonFile)(parsed);
    expect(decoded.length).toBe(2);
  });

  it('按 scope 过滤导出', async () => {
    const json = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('p1', 'project content');
        yield* s.add('g1', 'global content', { scope: 'general' });
        return yield* s.exportToJson({ scope: 'general' });
      }),
    );
    const parsed = JSON.parse(json);
    expect(parsed.length).toBe(1);
    expect(parsed[0].scope).toBe('general');
  });
});

// ============================================================================
// T8.1.2: importFromJson 导入验证
// ============================================================================

describe('T8.1.2: MemoryService.importFromJson', () => {
  it('导入合法 JSON 后可查询到条目', async () => {
    const json = JSON.stringify([
      {
        key: 'imported-1',
        content: 'imported content',
        scope: 'project',
        workspace_root: null,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
        schema_version: 1,
        tags: ['imported'],
      },
    ]);

    const result = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        const count = yield* s.importFromJson(json);
        const entry = yield* s.get('imported-1');
        return { count, entry };
      }),
    );
    expect(result.count).toBe(1);
    expect(result.entry).not.toBeNull();
    expect(result.entry!.content).toBe('imported content');
    expect(result.entry!.tags).toEqual(['imported']);
  });

  it('导入多条 JSON', async () => {
    const json = JSON.stringify([
      {
        key: 'k1',
        content: 'c1',
        scope: 'project',
        workspace_root: null,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
        schema_version: 1,
        tags: [],
      },
      {
        key: 'k2',
        content: 'c2',
        scope: 'general',
        workspace_root: null,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
        schema_version: 1,
        tags: [],
      },
      {
        key: 'k3',
        content: 'c3',
        scope: 'project',
        workspace_root: null,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
        schema_version: 1,
        tags: ['x'],
      },
    ]);

    const result = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        const count = yield* s.importFromJson(json);
        const list = yield* s.list();
        return { count, list };
      }),
    );
    expect(result.count).toBe(3);
    expect(result.list.length).toBe(3);
  });

  it('导入同 key 执行 upsert（更新而非新增）', async () => {
    const json1 = JSON.stringify([
      {
        key: 'k1',
        content: 'original',
        scope: 'project',
        workspace_root: null,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
        schema_version: 1,
        tags: [],
      },
    ]);
    const json2 = JSON.stringify([
      {
        key: 'k1',
        content: 'updated',
        scope: 'project',
        workspace_root: null,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-02T00:00:00.000Z',
        schema_version: 1,
        tags: [],
      },
    ]);

    const result = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.importFromJson(json1);
        yield* s.importFromJson(json2);
        const entry = yield* s.get('k1');
        const list = yield* s.list();
        return { entry, list };
      }),
    );
    expect(result.entry!.content).toBe('updated');
    expect(result.list.length).toBe(1); // upsert 后仍只有一条
  });

  it('导入非法 JSON 抛 MemoryError', async () => {
    await expect(
      runWith(
        Effect.gen(function* () {
          const s = yield* MemoryService;
          return yield* s.importFromJson('not valid json');
        }),
      ),
    ).rejects.toThrow();
  });

  it('导入非数组 JSON 抛 MemoryError', async () => {
    await expect(
      runWith(
        Effect.gen(function* () {
          const s = yield* MemoryService;
          return yield* s.importFromJson('{"key":"k"}');
        }),
      ),
    ).rejects.toThrow();
  });

  it('导入含无效条目的 JSON 跳过无效条目', async () => {
    // 缺少 key/content 的条目应被跳过
    const json = JSON.stringify([
      {
        key: 'valid',
        content: 'valid content',
        scope: 'project',
        workspace_root: null,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
        schema_version: 1,
        tags: [],
      },
      { content: 'no key' }, // 无效，跳过
      {
        key: 'also-valid',
        content: 'also valid',
        scope: 'general',
        workspace_root: null,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
        schema_version: 1,
        tags: [],
      },
    ]);

    const result = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        const count = yield* s.importFromJson(json);
        return count;
      }),
    );
    expect(result).toBe(2); // 跳过无效条目，导入 2 条
  });
});

// ============================================================================
// T8.1: 导出 → 导入往返（round-trip）
// ============================================================================

describe('T8.1: exportToJson → importFromJson 往返', () => {
  it('导出后导入到新 Layer 数据一致', async () => {
    // 注意：MemoryTestLive 每次新建独立内存库，无法跨 runWith 共享
    // 所以在同一次 runWith 内完成导出+清空+导入
    const result = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('k1', 'content 1', { tags: ['t1'] });
        yield* s.add('k2', 'content 2', { scope: 'general' });
        yield* s.add('k3', 'content 3', { tags: ['t2', 't3'] });

        // 导出
        const json = yield* s.exportToJson();

        // 清空后重新导入
        yield* s.clear();
        const count = yield* s.importFromJson(json);

        const list = yield* s.list();
        return { json, count, list };
      }),
      { workspaceRoot: '/round-trip' },
    );

    expect(result.count).toBe(3);
    expect(result.list.length).toBe(3);
    // 验证导入后的数据与原始一致
    const k1 = result.list.find((e) => e.key === 'k1');
    expect(k1).toBeDefined();
    expect(k1!.content).toBe('content 1');
    expect(k1!.tags).toEqual(['t1']);
    const k2 = result.list.find((e) => e.key === 'k2');
    expect(k2).toBeDefined();
    expect(k2!.scope).toBe('general');
  });
});

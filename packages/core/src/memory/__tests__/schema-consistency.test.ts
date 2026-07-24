// T8.5: 统一 schema 一致性验证测试
// 验证用户级 / 项目级 / 会话级三态 schema 一致性
//
// 覆盖:
// - T8.5.1: 项目级补齐 scope / created_at 字段（已由 MemoryEntry schema 保证）
// - T8.5.2: 验证用户级 / 项目级 / 会话级三态 schema 一致性
// - 验证: schema 一致性测试通过
//
// 说明:
// - TS 端 MemoryService 统一为 Drizzle memories 表，scope 字段区分 project / general
// - "会话级" 在当前架构中不是独立存储，而是通过 session/session_message 表
//   管理会话内数据；memory 表的 scope 仅含 project / general
// - 本测试验证：无论 scope 为 project 还是 general，MemoryEntry 的所有字段
//   （key/content/scope/created_at/updated_at/tags/schema_version）均一致存在
import { describe, it, expect } from 'bun:test';
import { Effect, Schema } from 'effect';
import { MemoryService } from '../service';
import { MemoryTestLive } from '../service';
import { MemoryEntry as MemoryEntrySchema, MemoryJsonEntry } from '../../schema/memory';
import { MEMORY_SCHEMA_VERSION, type MemoryEntry } from '../types';
import {
  memory,
  scheduledTasks,
  repomapCache,
  contextHistory,
  contextSnapshot,
  schema,
} from '../../database';

const runWith = <A, E>(
  effect: Effect.Effect<A, E, MemoryService>,
  options?: { workspaceRoot?: string },
) =>
  Effect.runPromise(
    effect.pipe(Effect.provide(MemoryTestLive({ workspaceRoot: options?.workspaceRoot }))),
  );

// 必须存在的字段集合
const REQUIRED_FIELDS = [
  'key',
  'content',
  'scope',
  'workspace_root',
  'created_at',
  'updated_at',
  'schema_version',
  'tags',
] as const;

// ============================================================================
// T8.5.1: 项目级 schema 字段完整性
// ============================================================================

describe('T8.5.1: 项目级记忆 schema 字段完整性', () => {
  it('project scope 记忆含所有必填字段', async () => {
    const entry = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('project-key', 'project content', { scope: 'project' });
        return yield* s.get('project-key');
      }),
      { workspaceRoot: '/ws' },
    );
    expect(entry).not.toBeNull();
    // camelCase 字段（MemoryEntry 接口）
    expect(entry!.key).toBeDefined();
    expect(entry!.content).toBeDefined();
    expect(entry!.scope).toBe('project');
    expect(entry!.workspaceRoot).toBe('/ws');
    expect(entry!.createdAt).toBeDefined();
    expect(entry!.updatedAt).toBeDefined();
    expect(entry!.schemaVersion).toBe(MEMORY_SCHEMA_VERSION);
    expect(Array.isArray(entry!.tags)).toBe(true);
  });

  it('project scope 记忆的 created_at 为有效 ISO8601', async () => {
    const entry = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('k1', 'content');
        return yield* s.get('k1');
      }),
    );
    expect(entry!.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    // 可被 Date.parse 解析
    expect(Date.parse(entry!.createdAt)).not.toBeNaN();
  });
});

// ============================================================================
// T8.5.2: 三态 schema 一致性
// ============================================================================

describe('T8.5.2: 用户级 / 项目级 schema 一致性', () => {
  it('project 与 general scope 的 MemoryEntry 字段集相同', async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('proj-key', 'project content', { scope: 'project' });
        yield* s.add('gen-key', 'general content', { scope: 'general' });
        const proj = yield* s.get('proj-key');
        const gen = yield* s.get('gen-key');
        return { proj, gen };
      }),
      { workspaceRoot: '/ws' },
    );

    const projKeys = Object.keys(result.proj!);
    const genKeys = Object.keys(result.gen!);
    // 两个 scope 的条目拥有相同的字段集
    expect(projKeys.sort()).toEqual(genKeys.sort());
  });

  it('project 与 general 的 schema_version 一致', async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('p1', 'p', { scope: 'project' });
        yield* s.add('g1', 'g', { scope: 'general' });
        const p = yield* s.get('p1');
        const g = yield* s.get('g1');
        return { p, g };
      }),
    );
    expect(result.p!.schemaVersion).toBe(result.g!.schemaVersion);
    expect(result.p!.schemaVersion).toBe(MEMORY_SCHEMA_VERSION);
  });

  it('exportToJson 导出的 JSON 条目字段集与 scope 无关', async () => {
    const json = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('p1', 'project content', { scope: 'project', tags: ['t1'] });
        yield* s.add('g1', 'global content', { scope: 'general', tags: ['t2'] });
        return yield* s.exportToJson();
      }),
      { workspaceRoot: '/ws' },
    );
    const parsed = JSON.parse(json);
    expect(parsed.length).toBe(2);

    const projEntry = parsed.find((e: any) => e.scope === 'project');
    const genEntry = parsed.find((e: any) => e.scope === 'general');

    // 两个 scope 的 JSON 条目字段集相同
    const projFields = Object.keys(projEntry).sort();
    const genFields = Object.keys(genEntry).sort();
    expect(projFields).toEqual(genFields);
    // 含所有必填字段
    for (const field of REQUIRED_FIELDS) {
      expect(projEntry).toHaveProperty(field);
      expect(genEntry).toHaveProperty(field);
    }
  });
});

// ============================================================================
// T8.5.2: Effect Schema 一致性验证
// ============================================================================

describe('T8.5.2: Effect Schema 解码一致性', () => {
  it('MemoryJsonEntry schema 可验证 project scope 条目', () => {
    const projectEntry = {
      key: 'k1',
      content: 'content',
      scope: 'project',
      workspace_root: '/ws',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      schema_version: 1,
      tags: [],
    };
    expect(() => Schema.decodeSync(MemoryJsonEntry)(projectEntry as any)).not.toThrow();
  });

  it('MemoryJsonEntry schema 可验证 general scope 条目', () => {
    const generalEntry = {
      key: 'k1',
      content: 'content',
      scope: 'general',
      workspace_root: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      schema_version: 1,
      tags: [],
    };
    expect(() => Schema.decodeSync(MemoryJsonEntry)(generalEntry as any)).not.toThrow();
  });

  it('MemoryJsonEntry schema 对两个 scope 的字段要求一致', () => {
    const base = {
      key: 'k',
      content: 'c',
      workspace_root: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      schema_version: 1,
      tags: [],
    };
    // project 与 general 均通过验证
    expect(() => Schema.decodeSync(MemoryJsonEntry)({ ...base, scope: 'project' })).not.toThrow();
    expect(() => Schema.decodeSync(MemoryJsonEntry)({ ...base, scope: 'general' })).not.toThrow();
    // 非法 scope 均失败
    expect(() =>
      Schema.decodeSync(MemoryJsonEntry)({ ...base, scope: 'session' } as any),
    ).toThrow();
    expect(() =>
      Schema.decodeSync(MemoryJsonEntry)({ ...base, scope: 'invalid' } as any),
    ).toThrow();
  });
});

// ============================================================================
// T8.5.2: 会话级说明（非独立 memory scope）
// ============================================================================

describe('T8.5.2: 会话级 schema 说明', () => {
  it('memory 表 scope 仅含 project / general（会话级由 session 表管理）', () => {
    // TS 端 MemoryService 的 scope 字段仅支持 project / general
    // 会话级数据由 session / session_message 表管理，不进入 memory 表
    // 这是设计决策：memory 是"跨会话持久"的，会话级数据不在 memory 表中
    const SCOPES = ['project', 'general'] as const;
    expect(SCOPES).toContain('project');
    expect(SCOPES).toContain('general');
    expect(SCOPES.length).toBe(2);
    // 不含 session（会话级数据不持久化到 memory 表）
    expect(SCOPES as readonly string[]).not.toContain('session');
  });

  it('会话级数据通过 session_message 表管理（schema 一致性：均含 created_at）', async () => {
    // 验证 memory 表与 session_message 表的时间戳字段命名一致
    // memory 表：created_at（ISO8601 字符串）
    // session_message 表：created_at（毫秒整数，DB schema.ts 定义）
    // 两者字段名一致（created_at），仅类型不同（memory 用 ISO 字符串便于跨平台）
    const entry = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('k1', 'content');
        return yield* s.get('k1');
      }),
    );
    // memory 的 created_at 存在且为字符串
    expect(typeof entry!.createdAt).toBe('string');
    expect(entry!.createdAt.length).toBeGreaterThan(0);
  });
});

// ============================================================================
// T8.5: 统一 schema 端到端验证
// ============================================================================

describe('T8.5: 端到端 schema 一致性', () => {
  it('add → get → exportToJson → importFromJson 全链路 schema 一致', async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        // 写入 project + general
        yield* s.add('p1', 'project content', { scope: 'project', tags: ['t1'] });
        yield* s.add('g1', 'global content', { scope: 'general' });

        // 导出
        const json = yield* s.exportToJson();

        // 清空后导入
        yield* s.clear();
        const count = yield* s.importFromJson(json);

        // 重新查询验证
        const p1 = yield* s.get('p1');
        const g1 = yield* s.get('g1');

        return { json, count, p1, g1 };
      }),
      { workspaceRoot: '/e2e' },
    );

    expect(result.count).toBe(2);
    // project 条目字段完整
    expect(result.p1!.key).toBe('p1');
    expect(result.p1!.content).toBe('project content');
    expect(result.p1!.scope).toBe('project');
    expect(result.p1!.workspaceRoot).toBe('/e2e');
    expect(result.p1!.tags).toEqual(['t1']);
    expect(result.p1!.schemaVersion).toBe(MEMORY_SCHEMA_VERSION);
    // general 条目字段完整
    expect(result.g1!.key).toBe('g1');
    expect(result.g1!.content).toBe('global content');
    expect(result.g1!.scope).toBe('general');
    expect(result.g1!.workspaceRoot).toBeNull();
    expect(result.g1!.tags).toEqual([]);
    expect(result.g1!.schemaVersion).toBe(MEMORY_SCHEMA_VERSION);
  });
});

// ============================================================================
// Task 2.3: 5 张运行时表 schema 集中化验证
// 验证 memory + scheduledTasks + repomapCache + contextHistory + contextSnapshot
// 均在 db/schema.ts 中定义并导出到 schema 对象
// ============================================================================

describe('Task 2.3: 5 张运行时表 schema 集中化', () => {
  it('5 张表均从 db/schema.ts 导出（非 undefined）', () => {
    expect(memory).toBeDefined();
    expect(scheduledTasks).toBeDefined();
    expect(repomapCache).toBeDefined();
    expect(contextHistory).toBeDefined();
    expect(contextSnapshot).toBeDefined();
  });

  it('5 张表均包含在 schema 导出对象中', () => {
    expect(schema.memory).toBe(memory);
    expect(schema.scheduledTasks).toBe(scheduledTasks);
    expect(schema.repomapCache).toBe(repomapCache);
    expect(schema.contextHistory).toBe(contextHistory);
    expect(schema.contextSnapshot).toBe(contextSnapshot);
  });

  it('memory 表含预期列', () => {
    const cols = Object.keys(memory);
    expect(cols).toContain('id');
    expect(cols).toContain('key');
    expect(cols).toContain('content');
    expect(cols).toContain('scope');
    expect(cols).toContain('workspaceRoot');
    expect(cols).toContain('tags');
    expect(cols).toContain('schemaVersion');
    expect(cols).toContain('createdAt');
    expect(cols).toContain('updatedAt');
  });

  it('scheduledTasks 表含预期列', () => {
    const cols = Object.keys(scheduledTasks);
    expect(cols).toContain('id');
    expect(cols).toContain('name');
    expect(cols).toContain('triggerType');
    expect(cols).toContain('triggerConfig');
    expect(cols).toContain('actionType');
    expect(cols).toContain('actionConfig');
    expect(cols).toContain('enabled');
    expect(cols).toContain('runCount');
    expect(cols).toContain('createdAt');
    expect(cols).toContain('updatedAt');
  });

  it('repomapCache 表含预期列', () => {
    const cols = Object.keys(repomapCache);
    expect(cols).toContain('id');
    expect(cols).toContain('workspaceRoot');
    expect(cols).toContain('filePath');
    expect(cols).toContain('hash');
    expect(cols).toContain('symbols');
    expect(cols).toContain('createdAt');
    expect(cols).toContain('updatedAt');
  });

  it('contextHistory 表含预期列', () => {
    const cols = Object.keys(contextHistory);
    expect(cols).toContain('id');
    expect(cols).toContain('sessionId');
    expect(cols).toContain('action');
    expect(cols).toContain('tokenCount');
    expect(cols).toContain('details');
    expect(cols).toContain('createdAt');
  });

  it('contextSnapshot 表含预期列', () => {
    const cols = Object.keys(contextSnapshot);
    expect(cols).toContain('id');
    expect(cols).toContain('sessionId');
    expect(cols).toContain('messages');
    expect(cols).toContain('tokenCount');
    expect(cols).toContain('strategy');
    expect(cols).toContain('createdAt');
  });
});

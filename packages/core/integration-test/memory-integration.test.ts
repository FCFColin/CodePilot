/**
 * 记忆集成测试 — T1.H.1
 *
 * 验证 MemoryService 完整管道 (使用 MemoryTestLive = libsql file::memory:):
 * - add (upsert) / get / list / delete / clear / renderAllText
 * - scope (project/general) 与 workspaceRoot 过滤
 * - 持久化语义 (Drizzle memories 表写入)
 * - 幂等删除 / upsert 更新
 *
 * 使用真实 libsql 内存库 (file::memory:), 不读取真实文件系统。
 */
import { describe, it, expect } from 'bun:test';
import { Effect, Layer } from 'effect';
import * as memory from '../src/memory';
const {
  MemoryService,
  MemoryLive,
  MemoryTestLive,
  MemoryError,
  MEMORY_SCHEMA_VERSION,
  DEFAULT_MEMORY_SCOPE,
  MEMORY_SCOPES,
} = memory;

// ============================================================================
// 辅助: 装配 MemoryTestLive (每个测试独立内存库, 保证隔离)
// ============================================================================

function withMemoryLayer<R, A>(
  program: Effect.Effect<A, never, R | MemoryService>,
  options: { readonly workspaceRoot?: string } = {},
): Promise<A> {
  const layer = MemoryTestLive({ workspaceRoot: options.workspaceRoot ?? '/test-workspace' });
  return Effect.runPromise(Effect.provide(program, layer));
}

// ============================================================================
// 测试用例
// ============================================================================

describe('记忆集成测试 (T1.H.1)', () => {
  describe('常量与默认值', () => {
    it('MEMORY_SCHEMA_VERSION 为 1', () => {
      expect(MEMORY_SCHEMA_VERSION).toBe(1);
    });

    it('DEFAULT_MEMORY_SCOPE 为 project', () => {
      expect(DEFAULT_MEMORY_SCOPE).toBe('project');
    });

    it('MEMORY_SCOPES 含 project 与 general', () => {
      expect(MEMORY_SCOPES).toContain('project');
      expect(MEMORY_SCOPES).toContain('general');
      expect(MEMORY_SCOPES.length).toBe(2);
    });
  });

  describe('MemoryService add/get 基础 CRUD', () => {
    it('add + get 按 key 读取', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('k1', 'hello world');
        return yield* svc.get('k1');
      });
      const entry = await withMemoryLayer(program);
      expect(entry).not.toBeNull();
      expect(entry!.key).toBe('k1');
      expect(entry!.content).toBe('hello world');
      expect(entry!.scope).toBe('project');
    });

    it('add 默认 scope=project, workspaceRoot 由 Layer 提供', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('k1', 'content');
        return yield* svc.get('k1');
      });
      const entry = await withMemoryLayer(program, { workspaceRoot: '/ws-1' });
      expect(entry!.scope).toBe('project');
      expect(entry!.workspaceRoot).toBe('/ws-1');
    });

    it('add 显式 scope=general 时 workspaceRoot 为 null', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('g1', 'global content', { scope: 'general' });
        return yield* svc.get('g1');
      });
      const entry = await withMemoryLayer(program);
      expect(entry!.scope).toBe('general');
      expect(entry!.workspaceRoot).toBeNull();
    });

    it('add 同 key 第二次为 upsert (更新 content 而非新增)', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('k1', 'v1');
        yield* svc.add('k1', 'v2');
        const entry = yield* svc.get('k1');
        const list = yield* svc.list();
        return { entry, list };
      });
      const result = await withMemoryLayer(program);
      expect(result.entry!.content).toBe('v2');
      expect(result.list.length).toBe(1); // 仅 1 条 (upsert)
    });

    it('add 带 tags', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('k1', 'content', { tags: ['alpha', 'beta'] });
        return yield* svc.get('k1');
      });
      const entry = await withMemoryLayer(program);
      expect(entry!.tags).toEqual(['alpha', 'beta']);
    });

    it('get 未存在的 key 返回 null', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        return yield* svc.get('nonexistent');
      });
      const entry = await withMemoryLayer(program);
      expect(entry).toBeNull();
    });

    it('entry 含 schemaVersion=1', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('k1', 'x');
        return yield* svc.get('k1');
      });
      const entry = await withMemoryLayer(program);
      expect(entry!.schemaVersion).toBe(1);
    });
  });

  describe('MemoryService list 过滤', () => {
    it('list 无过滤返回全部', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('k1', 'p1');
        yield* svc.add('k2', 'p2');
        yield* svc.add('g1', 'g1', { scope: 'general' });
        return yield* svc.list();
      });
      const list = await withMemoryLayer(program);
      expect(list.length).toBe(3);
    });

    it('list 按 scope=project 过滤', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('p1', 'p1', { scope: 'project' });
        yield* svc.add('p2', 'p2', { scope: 'project' });
        yield* svc.add('g1', 'g1', { scope: 'general' });
        return yield* svc.list({ scope: 'project' });
      });
      const list = await withMemoryLayer(program);
      expect(list.length).toBe(2);
      expect(list.every((m) => m.scope === 'project')).toBe(true);
    });

    it('list 按 scope=general 过滤', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('p1', 'p1');
        yield* svc.add('g1', 'g1', { scope: 'general' });
        yield* svc.add('g2', 'g2', { scope: 'general' });
        return yield* svc.list({ scope: 'general' });
      });
      const list = await withMemoryLayer(program);
      expect(list.length).toBe(2);
      expect(list.every((m) => m.scope === 'general')).toBe(true);
    });

    it('list 按 scope + workspaceRoot 过滤', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('p1', 'p1', { scope: 'project', workspaceRoot: '/ws-a' });
        yield* svc.add('p2', 'p2', { scope: 'project', workspaceRoot: '/ws-b' });
        return yield* svc.list({ scope: 'project', workspaceRoot: '/ws-a' });
      });
      const list = await withMemoryLayer(program, { workspaceRoot: '/default' });
      expect(list.length).toBe(1);
      expect(list[0]!.workspaceRoot).toBe('/ws-a');
    });

    it('list 空数据库返回空数组', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        return yield* svc.list();
      });
      const list = await withMemoryLayer(program);
      expect(list.length).toBe(0);
    });
  });

  describe('MemoryService delete 幂等性', () => {
    it('delete 已存在的 key 成功', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('k1', 'v1');
        yield* svc.delete('k1');
        return yield* svc.get('k1');
      });
      const entry = await withMemoryLayer(program);
      expect(entry).toBeNull();
    });

    it('delete 未存在的 key 不抛错 (幂等)', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.delete('nonexistent');
        return true;
      });
      const ok = await withMemoryLayer(program);
      expect(ok).toBe(true);
    });

    it('delete 后 list 不含该条目', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('k1', 'v1');
        yield* svc.add('k2', 'v2');
        yield* svc.delete('k1');
        return yield* svc.list();
      });
      const list = await withMemoryLayer(program);
      expect(list.length).toBe(1);
      expect(list[0]!.key).toBe('k2');
    });
  });

  describe('MemoryService clear 清空', () => {
    it('clear 清空全部', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('p1', 'p1');
        yield* svc.add('g1', 'g1', { scope: 'general' });
        yield* svc.clear();
        return yield* svc.list();
      });
      const list = await withMemoryLayer(program);
      expect(list.length).toBe(0);
    });

    it('clear 按 scope=project 仅清空 project', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('p1', 'p1');
        yield* svc.add('p2', 'p2');
        yield* svc.add('g1', 'g1', { scope: 'general' });
        yield* svc.clear({ scope: 'project' });
        return yield* svc.list();
      });
      const list = await withMemoryLayer(program);
      expect(list.length).toBe(1);
      expect(list[0]!.scope).toBe('general');
    });

    it('clear 按 scope=general 仅清空 general', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('p1', 'p1');
        yield* svc.add('g1', 'g1', { scope: 'general' });
        yield* svc.add('g2', 'g2', { scope: 'general' });
        yield* svc.clear({ scope: 'general' });
        return yield* svc.list();
      });
      const list = await withMemoryLayer(program);
      expect(list.length).toBe(1);
      expect(list[0]!.scope).toBe('project');
    });
  });

  describe('MemoryService renderAllText 渲染', () => {
    it('空数据库返回空字符串', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        return yield* svc.renderAllText();
      });
      const text = await withMemoryLayer(program);
      expect(text).toBe('');
    });

    it('含 project 记忆时输出 [Project Memory] 段', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('p1', 'project note 1');
        yield* svc.add('p2', 'project note 2');
        return yield* svc.renderAllText();
      });
      const text = await withMemoryLayer(program);
      expect(text).toContain('[Project Memory]');
      expect(text).toContain('project note 1');
      expect(text).toContain('project note 2');
    });

    it('含 general 记忆时输出 [Global Memory] 段', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('g1', 'global note', { scope: 'general' });
        return yield* svc.renderAllText();
      });
      const text = await withMemoryLayer(program);
      expect(text).toContain('[Global Memory]');
      expect(text).toContain('global note');
    });

    it('project 与 general 同时存在时两段都有', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('p1', 'p note');
        yield* svc.add('g1', 'g note', { scope: 'general' });
        return yield* svc.renderAllText();
      });
      const text = await withMemoryLayer(program);
      expect(text).toContain('[Project Memory]');
      expect(text).toContain('[Global Memory]');
      expect(text).toContain('p note');
      expect(text).toContain('g note');
    });
  });

  describe('MemoryService 持久化语义', () => {
    it('同一 Layer 内多次操作状态保持', async () => {
      // 注意：每次 Effect.runPromise(Effect.provide(program, layer)) 都会重建 Layer
      // （file::memory: 为私有内存库，每客户端独立），因此验证"同一 Layer 内状态保持"
      // 必须将写入与读取放在同一个 Effect.gen 中，共享同一个 Service 实例。
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('k1', 'v1');
        yield* svc.add('k2', 'v2');
        const list = yield* svc.list();
        const e1 = yield* svc.get('k1');
        const e2 = yield* svc.get('k2');
        return { list, e1, e2 };
      });
      const result = await withMemoryLayer(program, { workspaceRoot: '/persist-test' });
      expect(result.list.length).toBe(2);
      expect(result.e1!.content).toBe('v1');
      expect(result.e2!.content).toBe('v2');
    });

    it('upsert 后 updatedAt 更新', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* MemoryService;
        yield* svc.add('k1', 'v1');
        const e1 = yield* svc.get('k1');
        // 等待时间推进
        yield* Effect.sleep('10 millis');
        yield* svc.add('k1', 'v2');
        const e2 = yield* svc.get('k1');
        return { e1, e2 };
      });
      const result = await withMemoryLayer(program);
      expect(result.e1!.updatedAt).not.toBe(result.e2!.updatedAt);
      expect(result.e2!.content).toBe('v2');
    });
  });
});

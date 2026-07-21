import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { MemoryService } from '../service';
import { MemoryLive, MemoryTestLive } from '../service';
import {
  DEFAULT_MEMORY_SCOPE,
  MEMORY_SCHEMA_VERSION,
  MEMORY_SCOPES,
  SQLITE_BUSY_TIMEOUT_MS,
  type MemoryEntry,
} from '../types';

// ============================================================================
// 辅助：每个测试独立的 MemoryTestLive Layer（私有内存库，互不干扰）
// ============================================================================

const runWith = <A, E>(
  effect: Effect.Effect<A, E, MemoryService>,
  options?: { workspaceRoot?: string },
) =>
  Effect.runPromise(
    effect.pipe(Effect.provide(MemoryTestLive({ workspaceRoot: options?.workspaceRoot }))),
  );

const svc = () =>
  Effect.gen(function* () {
    return yield* MemoryService;
  });

// ============================================================================
// 常量与类型测试
// ============================================================================

describe('memory constants', () => {
  it('MEMORY_SCOPES 包含 project 和 general', () => {
    expect(MEMORY_SCOPES).toContain('project');
    expect(MEMORY_SCOPES).toContain('general');
    expect(MEMORY_SCOPES.length).toBe(2);
  });

  it('DEFAULT_MEMORY_SCOPE 为 project', () => {
    expect(DEFAULT_MEMORY_SCOPE).toBe('project');
  });

  it('MEMORY_SCHEMA_VERSION 为 1（与 Python 一致）', () => {
    expect(MEMORY_SCHEMA_VERSION).toBe(1);
  });

  it('SQLITE_BUSY_TIMEOUT_MS 为 5000ms（替代 filelock 等待）', () => {
    expect(SQLITE_BUSY_TIMEOUT_MS).toBe(5000);
  });
});

// ============================================================================
// add + get 测试（对应 Python save_project_memory + 查询）
// ============================================================================

describe('MemoryService.add + get', () => {
  it('add 后 get 返回相同内容', async () => {
    const entry = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('pref-lang', '用户偏好使用 TypeScript');
        return yield* s.get('pref-lang');
      }),
      { workspaceRoot: '/test/workspace' },
    );
    expect(entry).not.toBeNull();
    expect(entry!.key).toBe('pref-lang');
    expect(entry!.content).toBe('用户偏好使用 TypeScript');
    expect(entry!.scope).toBe('project');
    expect(entry!.workspaceRoot).toBe('/test/workspace');
    expect(entry!.createdAt).toBeTruthy();
    expect(entry!.updatedAt).toBeTruthy();
    expect(entry!.schemaVersion).toBe(1);
    expect(entry!.tags).toEqual([]);
  });

  it('add 默认 scope 为 project', async () => {
    const entry = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('k1', 'v1');
        return yield* s.get('k1');
      }),
    );
    expect(entry!.scope).toBe('project');
  });

  it('add 指定 scope=general 时 workspaceRoot 为 null', async () => {
    const entry = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('global-pref', '全局偏好', { scope: 'general' });
        return yield* s.get('global-pref');
      }),
    );
    expect(entry!.scope).toBe('general');
    expect(entry!.workspaceRoot).toBeNull();
  });

  it('add 同 key 再次添加执行 upsert（更新而非插入）', async () => {
    const entries = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('theme', 'dark');
        yield* s.add('theme', 'light');
        const updated = yield* s.get('theme');
        const all = yield* s.list();
        return { updated, all };
      }),
    );
    expect(entries.updated!.content).toBe('light');
    // upsert 后仍只有一条记录
    expect(entries.all.length).toBe(1);
  });

  it('get 不存在的 key 返回 null', async () => {
    const entry = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        return yield* s.get('nonexistent');
      }),
    );
    expect(entry).toBeNull();
  });

  it('add 带 tags 时正确存储', async () => {
    const entry = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('tagged', 'content', { tags: ['important', 'config'] });
        return yield* s.get('tagged');
      }),
    );
    expect(entry!.tags).toEqual(['important', 'config']);
  });
});

// ============================================================================
// list 测试（对应 Python list_memories）
// ============================================================================

describe('MemoryService.list', () => {
  it('空数据库 list 返回空数组', async () => {
    const list = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        return yield* s.list();
      }),
    );
    expect(list.length).toBe(0);
  });

  it('list 返回所有记忆', async () => {
    const list = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('k1', 'v1');
        yield* s.add('k2', 'v2');
        yield* s.add('k3', 'v3');
        return yield* s.list();
      }),
    );
    expect(list.length).toBe(3);
    const keys = list.map((e) => e.key).sort();
    expect(keys).toEqual(['k1', 'k2', 'k3']);
  });

  it('list 按 scope=project 过滤', async () => {
    const list = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('p1', 'project-1', { scope: 'project' });
        yield* s.add('g1', 'global-1', { scope: 'general' });
        yield* s.add('p2', 'project-2', { scope: 'project' });
        return yield* s.list({ scope: 'project' });
      }),
    );
    expect(list.length).toBe(2);
    expect(list.every((e) => e.scope === 'project')).toBe(true);
  });

  it('list 按 scope=general 过滤', async () => {
    const list = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('p1', 'project-1', { scope: 'project' });
        yield* s.add('g1', 'global-1', { scope: 'general' });
        return yield* s.list({ scope: 'general' });
      }),
    );
    expect(list.length).toBe(1);
    expect(list[0].key).toBe('g1');
  });

  it('list 按 createdAt 升序', async () => {
    const list = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('first', '1');
        // 确保时间戳不同
        yield* Effect.sleep('10 millis');
        yield* s.add('second', '2');
        yield* Effect.sleep('10 millis');
        yield* s.add('third', '3');
        return yield* s.list();
      }),
    );
    expect(list[0].key).toBe('first');
    expect(list[1].key).toBe('second');
    expect(list[2].key).toBe('third');
  });
});

// ============================================================================
// delete 测试（对应 Python delete_project_memory / delete_global_memory）
// ============================================================================

describe('MemoryService.delete', () => {
  it('delete 已存在的 key 成功', async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('to-delete', 'content');
        yield* s.delete('to-delete');
        return yield* s.get('to-delete');
      }),
    );
    expect(result).toBeNull();
  });

  it('delete 不存在的 key 幂等成功（不抛错）', async () => {
    await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        // 不应抛错
        yield* s.delete('nonexistent-key');
      }),
    );
  });

  it('delete 后其他 key 不受影响', async () => {
    const list = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('k1', 'v1');
        yield* s.add('k2', 'v2');
        yield* s.add('k3', 'v3');
        yield* s.delete('k2');
        return yield* s.list();
      }),
    );
    expect(list.length).toBe(2);
    const keys = list.map((e) => e.key).sort();
    expect(keys).toEqual(['k1', 'k3']);
  });
});

// ============================================================================
// clear 测试（对应 Python clear_all_memories）
// ============================================================================

describe('MemoryService.clear', () => {
  it('clear 清除所有记忆', async () => {
    const list = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('k1', 'v1');
        yield* s.add('k2', 'v2', { scope: 'general' });
        yield* s.clear();
        return yield* s.list();
      }),
    );
    expect(list.length).toBe(0);
  });

  it('clear 按 scope=project 清除仅项目记忆', async () => {
    const list = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('p1', 'project-1', { scope: 'project' });
        yield* s.add('g1', 'global-1', { scope: 'general' });
        yield* s.clear({ scope: 'project' });
        return yield* s.list();
      }),
    );
    expect(list.length).toBe(1);
    expect(list[0].scope).toBe('general');
  });

  it('clear 按 scope=general 清除仅全局记忆', async () => {
    const list = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('p1', 'project-1', { scope: 'project' });
        yield* s.add('g1', 'global-1', { scope: 'general' });
        yield* s.clear({ scope: 'general' });
        return yield* s.list();
      }),
    );
    expect(list.length).toBe(1);
    expect(list[0].scope).toBe('project');
  });
});

// ============================================================================
// renderAllText 测试（对应 Python get_all_memories_text）
// ============================================================================

describe('MemoryService.renderAllText', () => {
  it('空数据库返回空字符串', async () => {
    const text = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        return yield* s.renderAllText();
      }),
    );
    expect(text).toBe('');
  });

  it('仅 project 记忆时输出 [Project Memory] 段', async () => {
    const text = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('p1', '使用 TypeScript');
        yield* s.add('p2', '遵循 ADR-024');
        return yield* s.renderAllText();
      }),
    );
    expect(text).toContain('[Project Memory]');
    expect(text).toContain('- 使用 TypeScript');
    expect(text).toContain('- 遵循 ADR-024');
    expect(text).not.toContain('[Global Memory]');
  });

  it('仅 general 记忆时输出 [Global Memory] 段', async () => {
    const text = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('g1', '全局偏好', { scope: 'general' });
        return yield* s.renderAllText();
      }),
    );
    expect(text).toContain('[Global Memory]');
    expect(text).toContain('- 全局偏好');
    expect(text).not.toContain('[Project Memory]');
  });

  it('project + general 混合时两段都输出（与 Python 格式一致）', async () => {
    const text = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('p1', '项目级记忆');
        yield* s.add('g1', '全局级记忆', { scope: 'general' });
        return yield* s.renderAllText();
      }),
    );
    // 与 Python get_all_memories_text 输出格式一致
    expect(text).toBe('[Project Memory]\n- 项目级记忆\n[Global Memory]\n- 全局级记忆');
  });
});

// ============================================================================
// 端到端工作流测试
// ============================================================================

describe('MemoryService workflow (端到端)', () => {
  it('完整 CRUD 工作流', async () => {
    await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;

        // 1. 添加多条记忆
        yield* s.add('lang', 'TypeScript');
        yield* s.add('framework', 'Effect-TS');
        yield* s.add('db', 'Drizzle + SQLite');

        // 2. 验证 list
        const all = yield* s.list();
        expect(all.length).toBe(3);

        // 3. 更新一条
        yield* s.add('lang', 'TypeScript + Effect');
        const updated = yield* s.get('lang');
        expect(updated!.content).toBe('TypeScript + Effect');

        // 4. 删除一条
        yield* s.delete('framework');
        const afterDelete = yield* s.list();
        expect(afterDelete.length).toBe(2);

        // 5. 渲染文本
        const text = yield* s.renderAllText();
        expect(text).toContain('TypeScript + Effect');
        expect(text).toContain('Drizzle + SQLite');
        expect(text).not.toContain('Effect-TS');

        // 6. clear
        yield* s.clear();
        const empty = yield* s.list();
        expect(empty.length).toBe(0);
      }),
    );
  });

  it('project + general 双作用域工作流（对应 Python 双层存储）', async () => {
    await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;

        // 项目级记忆（绑定 workspace）
        yield* s.add('project-pref', '项目特定偏好', {
          scope: 'project',
          workspaceRoot: '/workspace/A',
        });
        // 全局记忆
        yield* s.add('global-pref', '全局通用偏好', { scope: 'general' });

        // list 全部
        const all = yield* s.list();
        expect(all.length).toBe(2);

        // list 仅 project
        const projects = yield* s.list({ scope: 'project' });
        expect(projects.length).toBe(1);
        expect(projects[0].workspaceRoot).toBe('/workspace/A');

        // list 仅 general
        const globals = yield* s.list({ scope: 'general' });
        expect(globals.length).toBe(1);
        expect(globals[0].workspaceRoot).toBeNull();

        // renderAllText 两段都输出
        const text = yield* s.renderAllText();
        expect(text).toContain('[Project Memory]');
        expect(text).toContain('[Global Memory]');
      }),
    );
  });
});

// ============================================================================
// MemoryLive（生产 Layer）冒烟测试
// ============================================================================

describe('MemoryLive (生产 Layer)', () => {
  it('MemoryLive 可直接 Effect.provide 使用', async () => {
    // 使用内存库验证 MemoryLive（与 MemoryTestLive 等价但显式使用 MemoryLive）
    const entry = await Effect.runPromise(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('smoke', '冒烟测试');
        return yield* s.get('smoke');
      }).pipe(Effect.provide(MemoryLive({ dbUrl: 'file::memory:' }))),
    );
    expect(entry).not.toBeNull();
    expect(entry!.content).toBe('冒烟测试');
  });
});

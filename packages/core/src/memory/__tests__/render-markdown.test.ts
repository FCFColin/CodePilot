// T8.2: renderMarkdown 渲染层测试
// 验证 MemoryService.renderMarkdown() 输出格式正确（人类可读 Markdown）
//
// 覆盖:
// - T8.2.1: 实现渲染层（人类可读输出）
// - T8.2.2: 编写单元测试
// - 验证: render_markdown 输出格式正确
import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { MemoryService } from '../service';
import { MemoryTestLive } from '../service';

const runWith = <A, E>(
  effect: Effect.Effect<A, E, MemoryService>,
  options?: { workspaceRoot?: string },
) =>
  Effect.runPromise(
    effect.pipe(Effect.provide(MemoryTestLive({ workspaceRoot: options?.workspaceRoot }))),
  );

// ============================================================================
// T8.2: renderMarkdown 基础格式
// ============================================================================

describe('T8.2.1: renderMarkdown 基础格式', () => {
  it('空数据库返回占位文本', async () => {
    const md = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        return yield* s.renderMarkdown();
      }),
    );
    expect(md).toBe('(no memory entries)');
  });

  it('输出含 # Memory 一级标题', async () => {
    const md = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('k1', 'content1');
        return yield* s.renderMarkdown();
      }),
    );
    expect(md).toContain('# Memory');
  });

  it('project 记忆输出 ## Project Memory 二级标题', async () => {
    const md = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('k1', 'content1');
        return yield* s.renderMarkdown();
      }),
    );
    expect(md).toContain('## Project Memory');
  });

  it('general 记忆输出 ## Global Memory 二级标题', async () => {
    const md = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('g1', 'global content', { scope: 'general' });
        return yield* s.renderMarkdown();
      }),
    );
    expect(md).toContain('## Global Memory');
  });

  it('同时含 project + general 时两段都输出', async () => {
    const md = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('p1', 'project content');
        yield* s.add('g1', 'global content', { scope: 'general' });
        return yield* s.renderMarkdown();
      }),
    );
    expect(md).toContain('## Project Memory');
    expect(md).toContain('## Global Memory');
    expect(md).toContain('project content');
    expect(md).toContain('global content');
  });
});

// ============================================================================
// T8.2.1: renderMarkdown 条目格式（key/tags/时间戳）
// ============================================================================

describe('T8.2.1: renderMarkdown 条目格式', () => {
  it('每条记忆含 key（加粗）与 content', async () => {
    const md = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('my-key', 'my content');
        return yield* s.renderMarkdown();
      }),
    );
    expect(md).toContain('**my-key**');
    expect(md).toContain('my content');
  });

  it('含 tags 的条目显示 Tags 行', async () => {
    const md = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('k1', 'content', { tags: ['alpha', 'beta'] });
        return yield* s.renderMarkdown();
      }),
    );
    expect(md).toContain('Tags: alpha, beta');
  });

  it('无 tags 的条目显示 Tags: (none)', async () => {
    const md = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('k1', 'content');
        return yield* s.renderMarkdown();
      }),
    );
    expect(md).toContain('Tags: (none)');
  });

  it('每条记忆含 Created 时间戳', async () => {
    const md = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('k1', 'content');
        return yield* s.renderMarkdown();
      }),
    );
    // ISO8601 时间戳格式
    expect(md).toMatch(/Created: \d{4}-\d{2}-\d{2}T/);
  });

  it('每条记忆含 Updated 时间戳', async () => {
    const md = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('k1', 'content');
        return yield* s.renderMarkdown();
      }),
    );
    expect(md).toMatch(/Updated: \d{4}-\d{2}-\d{2}T/);
  });

  it('多条记忆按时间排序', async () => {
    const md = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('first', '1');
        yield* Effect.sleep('10 millis');
        yield* s.add('second', '2');
        yield* Effect.sleep('10 millis');
        yield* s.add('third', '3');
        return yield* s.renderMarkdown();
      }),
    );
    // first 应在 second 之前
    const firstIdx = md.indexOf('**first**');
    const secondIdx = md.indexOf('**second**');
    const thirdIdx = md.indexOf('**third**');
    expect(firstIdx).toBeGreaterThan(-1);
    expect(secondIdx).toBeGreaterThan(firstIdx);
    expect(thirdIdx).toBeGreaterThan(secondIdx);
  });
});

// ============================================================================
// T8.2.1: renderMarkdown 过滤选项
// ============================================================================

describe('T8.2.1: renderMarkdown 过滤选项', () => {
  it('按 scope=project 过滤仅显示 project 段', async () => {
    const md = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('p1', 'project content');
        yield* s.add('g1', 'global content', { scope: 'general' });
        return yield* s.renderMarkdown({ scope: 'project' });
      }),
    );
    expect(md).toContain('## Project Memory');
    expect(md).not.toContain('## Global Memory');
    expect(md).not.toContain('global content');
  });

  it('按 scope=general 过滤仅显示 global 段', async () => {
    const md = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('p1', 'project content');
        yield* s.add('g1', 'global content', { scope: 'general' });
        return yield* s.renderMarkdown({ scope: 'general' });
      }),
    );
    expect(md).not.toContain('## Project Memory');
    expect(md).toContain('## Global Memory');
    expect(md).not.toContain('project content');
  });
});

// ============================================================================
// T8.2.2: renderMarkdown 与 renderAllText 的差异
// ============================================================================

describe('T8.2.2: renderMarkdown vs renderAllText 差异', () => {
  it('renderMarkdown 输出比 renderAllText 更详细', async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('k1', 'content', { tags: ['t1'] });
        const md = yield* s.renderMarkdown();
        const text = yield* s.renderAllText();
        return { md, text };
      }),
    );
    // renderMarkdown 含 key/tags/时间戳，renderAllText 不含
    expect(result.md).toContain('**k1**');
    expect(result.md).toContain('Tags: t1');
    expect(result.md).toContain('Created:');
    expect(result.text).not.toContain('**k1**');
    expect(result.text).not.toContain('Tags:');
    expect(result.text).not.toContain('Created:');
  });

  it('renderAllText 用 [Project Memory] 段标记，renderMarkdown 用 ## Project Memory', async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const s = yield* MemoryService;
        yield* s.add('k1', 'content');
        const md = yield* s.renderMarkdown();
        const text = yield* s.renderAllText();
        return { md, text };
      }),
    );
    expect(result.text).toContain('[Project Memory]');
    expect(result.text).not.toContain('## Project Memory');
    expect(result.md).toContain('## Project Memory');
    expect(result.md).not.toContain('[Project Memory]');
  });
});

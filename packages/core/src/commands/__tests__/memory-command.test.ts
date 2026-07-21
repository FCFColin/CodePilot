// T8.3: /memory list 命令集成测试
// 验证 /memory 命令调用 renderMarkdown 输出 Markdown 格式
//
// 覆盖:
// - T8.3.1: 更新 CLI 命令实现
// - T8.3.2: 编写集成测试
// - 验证: /memory list 输出 Markdown 格式
import { describe, it, expect } from 'bun:test';
import { Effect, Layer } from 'effect';
import { CommandService } from '../service';
import { CommandRegistryWithBuiltins } from '../registry';
import { MemoryService } from '../../memory';
import { MemoryTestLive } from '../../memory';

// ============================================================================
// 辅助：装配 CommandRegistry + MemoryService Layer
// ============================================================================

const TestLayer = (workspaceRoot?: string) =>
  Layer.provideMerge(CommandRegistryWithBuiltins, MemoryTestLive({ workspaceRoot }));

const runWith = <A, E>(program: Effect.Effect<A, E, any>, workspaceRoot?: string): Promise<A> =>
  Effect.runPromise(
    Effect.provide(program, TestLayer(workspaceRoot)) as unknown as Effect.Effect<A, E, never>,
  );

// ============================================================================
// T8.3.1: /memory 命令实现验证
// ============================================================================

describe('T8.3.1: /memory 命令注册与子命令', () => {
  it('/memory 命令已注册', async () => {
    const names = await runWith(
      Effect.gen(function* () {
        const svc = yield* CommandService;
        const list = yield* svc.list();
        return list.map((c) => c.name);
      }),
    );
    expect(names).toContain('memory');
  });

  it('/memory 无参数默认执行 list 子命令', async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* CommandService;
        // 先添加一条记忆
        const mem = yield* MemoryService;
        yield* mem.add('test-key', 'test content');
        // 执行 /memory（无参数）
        return yield* svc.dispatch('memory', '');
      }),
    );
    expect(result.shouldExit).toBe(false);
    // 输出应为 Markdown 格式
    expect(result.message).toContain('# Memory');
    expect(result.message).toContain('## Project Memory');
    expect(result.message).toContain('**test-key**');
  });
});

// ============================================================================
// T8.3.2: /memory list 输出 Markdown 格式
// ============================================================================

describe('T8.3.2: /memory list 输出 Markdown 格式', () => {
  it('/memory list 输出含 # Memory 一级标题', async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* CommandService;
        const mem = yield* MemoryService;
        yield* mem.add('k1', 'content1');
        return yield* svc.dispatch('memory', 'list');
      }),
    );
    expect(result.message).toContain('# Memory');
  });

  it('/memory list 输出含 ## Project Memory 段', async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* CommandService;
        const mem = yield* MemoryService;
        yield* mem.add('k1', 'project content');
        return yield* svc.dispatch('memory', 'list');
      }),
    );
    expect(result.message).toContain('## Project Memory');
    expect(result.message).toContain('project content');
  });

  it('/memory list 输出含 ## Global Memory 段', async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* CommandService;
        const mem = yield* MemoryService;
        yield* mem.add('g1', 'global content', { scope: 'general' });
        return yield* svc.dispatch('memory', 'list');
      }),
    );
    expect(result.message).toContain('## Global Memory');
    expect(result.message).toContain('global content');
  });

  it('/memory list 空数据库输出占位文本', async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* CommandService;
        return yield* svc.dispatch('memory', 'list');
      }),
    );
    expect(result.message).toContain('no memory entries');
  });

  it('/memory list 输出含 key/tags/时间戳', async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* CommandService;
        const mem = yield* MemoryService;
        yield* mem.add('my-key', 'my content', { tags: ['tag1', 'tag2'] });
        return yield* svc.dispatch('memory', 'list');
      }),
    );
    expect(result.message).toContain('**my-key**');
    expect(result.message).toContain('Tags: tag1, tag2');
    expect(result.message).toMatch(/Created: \d{4}-\d{2}-\d{2}T/);
  });

  it('/memory list 调用 renderMarkdown（非 renderAllText）', async () => {
    // 验证输出是 Markdown 格式而非紧凑文本格式
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* CommandService;
        const mem = yield* MemoryService;
        yield* mem.add('k1', 'content');
        return yield* svc.dispatch('memory', 'list');
      }),
    );
    // Markdown 格式标记
    expect(result.message).toContain('# Memory');
    expect(result.message).toContain('## ');
    expect(result.message).toContain('**');
    // 不应含紧凑文本格式的 [Project Memory] 段标记
    expect(result.message).not.toContain('[Project Memory]');
  });
});

// ============================================================================
// T8.3: /memory 其他子命令
// ============================================================================

describe('T8.3: /memory add / clear / export 子命令', () => {
  it('/memory add 添加记忆后 list 可见', async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* CommandService;
        // 添加
        yield* svc.dispatch('memory', 'add new memory content');
        // 列出
        return yield* svc.dispatch('memory', 'list');
      }),
    );
    expect(result.message).toContain('new memory content');
  });

  it('/memory clear 清空所有记忆', async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* CommandService;
        const mem = yield* MemoryService;
        yield* mem.add('k1', 'content');
        // 清空
        const clearResult = yield* svc.dispatch('memory', 'clear');
        // 列出应为空
        const listResult = yield* svc.dispatch('memory', 'list');
        return { clearResult, listResult };
      }),
    );
    expect(result.clearResult.message).toContain('cleared');
    expect(result.listResult.message).toContain('no memory entries');
  });

  it('/memory export 输出 JSON 格式', async () => {
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* CommandService;
        const mem = yield* MemoryService;
        yield* mem.add('k1', 'content', { tags: ['t1'] });
        return yield* svc.dispatch('memory', 'export');
      }),
    );
    const parsed = JSON.parse(result.message!);
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed.length).toBe(1);
    expect(parsed[0].key).toBe('k1');
    expect(parsed[0].tags).toEqual(['t1']);
  });

  it('/memory 未知子命令返回错误', async () => {
    const program = Effect.gen(function* () {
      const svc = yield* CommandService;
      return yield* svc.dispatch('memory', 'unknown-subcommand');
    });
    const either = (await Effect.runPromise(
      Effect.either(program.pipe(Effect.provide(TestLayer()))) as unknown as Effect.Effect<
        any,
        never,
        never
      >,
    )) as any;
    expect(either._tag).toBe('Left');
    if (either._tag === 'Left') {
      expect(either.left.message).toMatch(/未知子命令/);
    }
  });
});

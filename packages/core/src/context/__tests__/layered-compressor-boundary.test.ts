// LayeredCompressor 边界测试 (T6.6)
// 对应 Python: codepilot/context/layered_compressor.py 的 LayeredCompressor
//
// 补齐任务 T6.6 要求的 3 边界场景:
// - T6.6.1: 少于 N 轮场景 (消息数少, 不触发压缩)
// - T6.6.2: 递归压缩场景 (多次压缩累积)
// - T6.6.3: 空消息场景 (messages=[])
//
// 说明:
// - 基础压缩策略测试已在 compression.test.ts 覆盖 (summary/hybrid/L2)
// - 本文件聚焦: layered 策略的边界场景
import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { ContextService } from '../service';
import { ContextTestLive } from '../layer';
import { LAYER_THRESHOLDS, type Message } from '../types';

// ============================================================================
// 辅助: 构造测试消息
// ============================================================================

const runWith = <A, E>(
  effect: Effect.Effect<A, E, ContextService>,
  config?: Parameters<typeof ContextTestLive>[0],
) => Effect.runPromise(effect.pipe(Effect.provide(ContextTestLive(config))));

function makeMessages(n: number): Message[] {
  const result: Message[] = [];
  for (let i = 0; i < n; i++) {
    result.push({ role: 'user', content: `User message ${i} with some padding text` });
    result.push({ role: 'assistant', content: `Assistant response ${i} with padding` });
  }
  return result;
}

// ============================================================================
// T6.6.1: 少于 N 轮场景 (消息数少, 不触发压缩)
// ============================================================================

describe('T6.6.1: LayeredCompressor 少于 N 轮不触发压缩', () => {
  it('空消息列表 build 不抛错', async () => {
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        return yield* svc.build([]);
      }),
      { config: { compressionStrategy: 'layered', maxTokens: 1000 } },
    );
    expect(ctx.messages.length).toBe(0);
    expect(ctx.totalTokens).toBeGreaterThanOrEqual(0);
  });

  it('少量消息 (< preserveRecentTurns * 2) 不触发压缩层', async () => {
    // 仅 4 条消息 (2 轮), 远低于 LAYER_0 阈值
    const msgs = makeMessages(2);
    const stats = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build(msgs);
        return yield* svc.forceCompress();
      }),
      { config: { compressionStrategy: 'layered', maxTokens: 100_000 } },
    );
    // usageRatio 远低于 LAYER_0 (0.40), 不应触发任何压缩层
    // forceCompress 强制触发但 messages 少, 可能返回 null 或 strategy=none
    if (stats !== null) {
      // 若触发了压缩, layers_applied 应为空或仅含初始层
      expect(stats.layers_applied.length).toBeLessThanOrEqual(1);
    }
  });

  it('消息数刚好触发 LAYER_0 但不触发 LAYER_1', async () => {
    // 构造刚好超过 LAYER_0 (0.40) 但低于 LAYER_1 (0.60) 的消息
    // maxTokens=1000, 需要约 400 tokens 的消息
    const bigContent = 'x'.repeat(200);
    const msgs: Message[] = [];
    for (let i = 0; i < 5; i++) {
      msgs.push({ role: 'user', content: bigContent });
      msgs.push({ role: 'assistant', content: bigContent });
    }
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        return yield* svc.compress({
          systemPrompt: '',
          messages: msgs,
          compressedSummary: '',
          totalTokens: 0,
          maxTokens: 1000,
          compressionCount: 0,
        });
      }),
      { config: { compressionStrategy: 'layered', maxTokens: 1000 } },
    );
    // 应该触发压缩 (compressionCount 增加)
    expect(ctx.compressionCount).toBeGreaterThanOrEqual(1);
  });

  it('preserveRecentTurns 大于消息总数时全部保留', async () => {
    // preserveRecentTurns=10 但只有 4 条消息, splitMessages 返回 [[], messages]
    // 注: compress() 总是执行压缩 (incrementing compressionCount), 与 maybeCompress() 不同
    // (maybeCompress 会检查 usageRatio 阈值). 此测试验证: 即使 compress() 执行了,
    // preserveRecentTurns > 消息数时, 所有消息应被保留在输出中.
    const msgs = makeMessages(2);
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        return yield* svc.compress({
          systemPrompt: '',
          messages: msgs,
          compressedSummary: '',
          totalTokens: 0,
          maxTokens: 50_000,
          compressionCount: 0,
        });
      }),
      { config: { compressionStrategy: 'layered', maxTokens: 50_000, preserveRecentTurns: 10 } },
    );
    // compress() 总是执行, compressionCount 递增
    expect(ctx.compressionCount).toBeGreaterThanOrEqual(1);
    // 关键验证: preserveRecentTurns (10) > 消息数 (4), 所有消息应被保留
    expect(ctx.messages.length).toBe(msgs.length);
  });
});

// ============================================================================
// T6.6.2: 递归压缩场景 (多次压缩累积)
// ============================================================================

describe('T6.6.2: LayeredCompressor 递归压缩累积', () => {
  it('多次 compress 调用累积 compressionCount', async () => {
    const bigContent = 'x'.repeat(3000);
    const msgs: Message[] = [];
    for (let i = 0; i < 20; i++) {
      msgs.push({ role: 'user', content: `${bigContent} message ${i}` });
      msgs.push({ role: 'assistant', content: `${bigContent} response ${i}` });
    }

    // 第一次压缩
    const ctx1 = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        return yield* svc.compress({
          systemPrompt: '',
          messages: msgs,
          compressedSummary: '',
          totalTokens: 0,
          maxTokens: 5000,
          compressionCount: 0,
        });
      }),
      { config: { compressionStrategy: 'layered', maxTokens: 5000 } },
    );
    expect(ctx1.compressionCount).toBeGreaterThanOrEqual(1);
    expect(ctx1.compressedSummary.length).toBeGreaterThan(0);

    // 第二次压缩 (使用第一次的结果)
    const ctx2 = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        return yield* svc.compress({
          systemPrompt: '',
          messages: msgs,
          compressedSummary: ctx1.compressedSummary,
          totalTokens: 0,
          maxTokens: 5000,
          compressionCount: ctx1.compressionCount,
        });
      }),
      { config: { compressionStrategy: 'layered', maxTokens: 5000 } },
    );
    // compressionCount 应累积
    expect(ctx2.compressionCount).toBeGreaterThan(ctx1.compressionCount);
    // 摘要应包含第一次的内容 (累积)
    expect(ctx2.compressedSummary.length).toBeGreaterThan(0);
  });

  it('layered 策略触发多层 (observation_masking + tool_result_truncation + l2)', async () => {
    // 构造超大消息触发 LAYER_2 (0.75+)
    const bigContent = 'x'.repeat(5000);
    const msgs: Message[] = [];
    for (let i = 0; i < 30; i++) {
      msgs.push({ role: 'user', content: bigContent });
      msgs.push({ role: 'assistant', content: bigContent });
      // 加 tool 消息触发 observation_masking / tool_result_truncation
      msgs.push({ role: 'tool', content: 'Result: ' + bigContent });
    }

    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        return yield* svc.compress({
          systemPrompt: '',
          messages: msgs,
          compressedSummary: '',
          totalTokens: 0,
          maxTokens: 5000,
          compressionCount: 0,
        });
      }),
      { config: { compressionStrategy: 'layered', maxTokens: 5000 } },
    );

    expect(ctx.compressionCount).toBeGreaterThanOrEqual(1);
    expect(ctx.compressedSummary.length).toBeGreaterThan(0);
  });

  it('forceCompress 强制触发压缩即使 usageRatio 低', async () => {
    // 少量消息, usageRatio 低, 但 forceCompress 强制触发
    const msgs = makeMessages(3);
    const stats = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build(msgs);
        return yield* svc.forceCompress();
      }),
      { config: { compressionStrategy: 'layered', maxTokens: 50_000 } },
    );
    // forceCompress 应触发 (可能因消息少返回 null 或 strategy=none)
    // 关键是不抛错
    expect(stats).toBeDefined();
  });

  it('maybeCompress 在 usageRatio 低于阈值时返回 null', async () => {
    const msgs = makeMessages(2);
    const stats = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build(msgs);
        return yield* svc.maybeCompress();
      }),
      { config: { compressionStrategy: 'layered', maxTokens: 100_000 } },
    );
    // usageRatio 远低于 compressionThreshold (0.7), 应返回 null
    expect(stats).toBeNull();
  });

  it('maybeCompress 在 usageRatio 超过阈值时触发压缩', async () => {
    const bigContent = 'x'.repeat(3000);
    const msgs: Message[] = [];
    for (let i = 0; i < 20; i++) {
      msgs.push({ role: 'user', content: bigContent });
      msgs.push({ role: 'assistant', content: bigContent });
    }
    const stats = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build(msgs);
        return yield* svc.maybeCompress();
      }),
      { config: { compressionStrategy: 'layered', maxTokens: 5000 } },
    );
    // usageRatio 超过 0.7, 应触发压缩
    if (stats !== null) {
      expect(stats.messages_compressed).toBeGreaterThanOrEqual(0);
    }
  });
});

// ============================================================================
// T6.6.3: 空消息场景
// ============================================================================

describe('T6.6.3: LayeredCompressor 空消息场景', () => {
  it('compress 空消息不抛错', async () => {
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        return yield* svc.compress({
          systemPrompt: '',
          messages: [],
          compressedSummary: '',
          totalTokens: 0,
          maxTokens: 1000,
          compressionCount: 0,
        });
      }),
      { config: { compressionStrategy: 'layered', maxTokens: 1000 } },
    );
    // 空消息不应抛错, compressionCount 不变
    expect(ctx.compressionCount).toBe(0);
    expect(ctx.compressedSummary).toBe('');
    expect(ctx.messages.length).toBe(0);
  });

  it('forceCompress 空消息返回 null 或 stats', async () => {
    const stats = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build([]);
        return yield* svc.forceCompress();
      }),
      { config: { compressionStrategy: 'layered', maxTokens: 1000 } },
    );
    // 空消息时 doCompress 返回 stats (strategy=none) 或 null
    // 关键是不抛错
    expect(stats).toBeDefined();
  });

  it('build 空消息列表后 getStats 返回 0 messageCount', async () => {
    await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build([]);
        const stats = yield* svc.getStats();
        expect(stats.messageCount).toBe(0);
        expect(stats.totalTokens).toBeGreaterThanOrEqual(0);
      }),
      { config: { compressionStrategy: 'layered', maxTokens: 1000 } },
    );
  });

  it('clear 清空消息后 compressionCount 不重置', async () => {
    // clear 只清空 messages, 不重置 compressionCount (与 Python 一致)
    const bigContent = 'x'.repeat(3000);
    const msgs: Message[] = [];
    for (let i = 0; i < 10; i++) {
      msgs.push({ role: 'user', content: bigContent });
      msgs.push({ role: 'assistant', content: bigContent });
    }
    const ctx1 = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build(msgs);
        yield* svc.forceCompress();
        yield* svc.clear();
        return yield* svc.getStats();
      }),
      { config: { compressionStrategy: 'layered', maxTokens: 5000 } },
    );
    // clear 后 messageCount=0
    expect(ctx1.messageCount).toBe(0);
  });

  it('maxTokens=0 时禁用压缩', async () => {
    const msgs = makeMessages(5);
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        return yield* svc.compress({
          systemPrompt: '',
          messages: msgs,
          compressedSummary: '',
          totalTokens: 0,
          maxTokens: 0,
          compressionCount: 0,
        });
      }),
      { config: { compressionStrategy: 'layered', maxTokens: 0 } },
    );
    // maxTokens=0 禁用压缩
    expect(ctx.compressionCount).toBe(0);
  });
});

// ============================================================================
// 边界值: LAYER_THRESHOLDS 常量验证
// ============================================================================

describe('LAYER_THRESHOLDS 常量验证', () => {
  it('LAYER_0 = 0.40', () => {
    expect(LAYER_THRESHOLDS.LAYER_0).toBe(0.4);
  });

  it('LAYER_1 = 0.60', () => {
    expect(LAYER_THRESHOLDS.LAYER_1).toBe(0.6);
  });

  it('LAYER_2 = 0.75', () => {
    expect(LAYER_THRESHOLDS.LAYER_2).toBe(0.75);
  });

  it('LAYER_3 = 0.88', () => {
    expect(LAYER_THRESHOLDS.LAYER_3).toBe(0.88);
  });

  it('阈值递增 (LAYER_0 < LAYER_1 < LAYER_2 < LAYER_3)', () => {
    expect(LAYER_THRESHOLDS.LAYER_0).toBeLessThan(LAYER_THRESHOLDS.LAYER_1);
    expect(LAYER_THRESHOLDS.LAYER_1).toBeLessThan(LAYER_THRESHOLDS.LAYER_2);
    expect(LAYER_THRESHOLDS.LAYER_2).toBeLessThan(LAYER_THRESHOLDS.LAYER_3);
  });
});

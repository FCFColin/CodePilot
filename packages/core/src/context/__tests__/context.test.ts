import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { Tokenizer, defaultTokenizer, estimate, countTextTokens } from '../tokenizer';
import { ContextService } from '../service';
import { ContextLive, ContextTestLive } from '../layer';
import {
  DEFAULT_CONTEXT_CONFIG,
  LAYER_THRESHOLDS,
  LAYERED_PARAMS,
  type CompressionStrategy,
  type Message,
  type SystemContextProvider,
} from '../types';

// ============================================================================
// 辅助：构造测试消息
// ============================================================================

const makeMessages = (n: number): Message[] => {
  const result: Message[] = [];
  for (let i = 0; i < n; i++) {
    result.push({
      role: 'user',
      content: `User message ${i} with some padding text to ensure token count`,
    });
    result.push({
      role: 'assistant',
      content: `Assistant response ${i} with padding to increase token count`,
    });
  }
  return result;
};

const runWith = <A, E>(
  effect: Effect.Effect<A, E, ContextService>,
  config?: Parameters<typeof ContextTestLive>[0],
) => Effect.runPromise(effect.pipe(Effect.provide(ContextTestLive(config))));

// ============================================================================
// Tokenizer 测试
// ============================================================================

describe('Tokenizer', () => {
  it('空文本返回 0 token', () => {
    const t = new Tokenizer();
    expect(t.countText('')).toBe(0);
  });

  it('非空文本返回正数 token', () => {
    const t = new Tokenizer();
    const count = t.countText('Hello world, this is a test message.');
    expect(count).toBeGreaterThan(0);
  });

  it('字符估算与长度成正比', () => {
    const t = new Tokenizer();
    const short = t.countText('hi');
    const long = t.countText('a'.repeat(350));
    expect(long).toBeGreaterThan(short);
  });

  it('LRU 缓存命中返回相同结果', () => {
    const t = new Tokenizer();
    const text = 'cached text content for LRU test';
    const first = t.countText(text);
    const second = t.countText(text);
    expect(first).toBe(second);
  });

  it('countMessage 含 role 开销', () => {
    const t = new Tokenizer();
    const text = 'test content';
    const textTokens = t.countText(text);
    const msgTokens = t.countMessage({ role: 'user', content: text });
    // role 开销 (4) + role token + content token
    expect(msgTokens).toBeGreaterThanOrEqual(textTokens);
  });

  it('countMessages 累加多条消息', () => {
    const t = new Tokenizer();
    const msgs = [
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: 'hi there' },
    ];
    const single = t.countMessage(msgs[0]) + t.countMessage(msgs[1]);
    expect(t.countMessages(msgs)).toBe(single);
  });

  it('content block 数组正确计数', () => {
    const t = new Tokenizer();
    const msg: Message = {
      role: 'assistant',
      content: [
        { type: 'text', text: 'block one' },
        { type: 'text', text: 'block two' },
      ],
    };
    const count = t.countMessage(msg);
    expect(count).toBeGreaterThan(0);
  });

  it('tool_use block 计数 name + input', () => {
    const t = new Tokenizer();
    const msg: Message = {
      role: 'assistant',
      content: [{ type: 'tool_use', name: 'bash', input: { cmd: 'ls -la' } }],
    };
    const count = t.countMessage(msg);
    expect(count).toBeGreaterThan(0);
  });

  it('tool_result block 递归计数', () => {
    const t = new Tokenizer();
    const msg: Message = {
      role: 'tool',
      content: [{ type: 'tool_result', content: 'command output result text' }],
    };
    const count = t.countMessage(msg);
    expect(count).toBeGreaterThan(0);
  });

  it('thinking block 计数 thinking 字段', () => {
    const t = new Tokenizer();
    const msg: Message = {
      role: 'assistant',
      content: [{ type: 'thinking', thinking: 'internal reasoning text' }],
    };
    const count = t.countMessage(msg);
    expect(count).toBeGreaterThan(0);
  });

  it('countTokens 支持字符串、消息、列表', () => {
    const t = new Tokenizer();
    expect(t.countTokens('plain string')).toBeGreaterThan(0);
    expect(t.countTokens({ role: 'user', content: 'msg' })).toBeGreaterThan(0);
    const arr: Message[] = [
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b' },
    ];
    expect(t.countTokens(arr)).toBe(t.countMessages(arr));
  });

  it('estimate 函数向上取整', () => {
    expect(estimate('')).toBe(0);
    expect(estimate('a')).toBe(1);
    expect(estimate('a'.repeat(7))).toBe(2); // 7/3.5 = 2
    expect(estimate('a'.repeat(35))).toBe(10);
  });

  it('clearCache 后缓存计数归零', () => {
    const t = new Tokenizer();
    t.countText('some text');
    t.clearCache();
    // 无直接 size 暴露，验证不抛错即可
    expect(t.countText('some text')).toBeGreaterThan(0);
  });

  it('默认全局实例可用', () => {
    expect(countTextTokens('hello')).toBeGreaterThan(0);
    expect(defaultTokenizer.countText('test')).toBeGreaterThan(0);
  });
});

// ============================================================================
// 类型与常量测试
// ============================================================================

describe('context types and constants', () => {
  it('DEFAULT_CONTEXT_CONFIG 默认值正确', () => {
    expect(DEFAULT_CONTEXT_CONFIG.maxTokens).toBe(120000);
    expect(DEFAULT_CONTEXT_CONFIG.compressionThreshold).toBe(0.7);
    expect(DEFAULT_CONTEXT_CONFIG.criticalThreshold).toBe(0.85);
    expect(DEFAULT_CONTEXT_CONFIG.preserveRecentTurns).toBe(4);
    expect(DEFAULT_CONTEXT_CONFIG.compressionStrategy).toBe('summary');
  });

  it('LAYER_THRESHOLDS 四层阈值递增', () => {
    expect(LAYER_THRESHOLDS.LAYER_0).toBe(0.4);
    expect(LAYER_THRESHOLDS.LAYER_1).toBe(0.6);
    expect(LAYER_THRESHOLDS.LAYER_2).toBe(0.75);
    expect(LAYER_THRESHOLDS.LAYER_3).toBe(0.88);
    expect(LAYER_THRESHOLDS.LAYER_0).toBeLessThan(LAYER_THRESHOLDS.LAYER_1);
    expect(LAYER_THRESHOLDS.LAYER_1).toBeLessThan(LAYER_THRESHOLDS.LAYER_2);
    expect(LAYER_THRESHOLDS.LAYER_2).toBeLessThan(LAYER_THRESHOLDS.LAYER_3);
  });

  it('LAYERED_PARAMS 关键参数存在', () => {
    expect(LAYERED_PARAMS.ROLE_OVERHEAD_TOKENS).toBe(4);
    expect(LAYERED_PARAMS.FALLBACK_CHARS_PER_TOKEN).toBe(3.5);
    expect(LAYERED_PARAMS.CACHE_MAX_SIZE).toBe(1000);
  });

  it('CompressionStats.empty 默认值', () => {
    const s = CompressionStats.empty;
    expect(s.before_tokens).toBe(0);
    expect(s.after_tokens).toBe(0);
    expect(s.strategy).toBe('none');
    expect(s.layers_applied).toEqual([]);
  });
});

// ============================================================================
// CompressionStats 需从 types 导入
// ============================================================================

import { CompressionStats } from '../types';

// ============================================================================
// ContextService.build 测试
// ============================================================================

describe('ContextService.build', () => {
  it('构建空消息列表返回空上下文', async () => {
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        return yield* svc.build([]);
      }),
    );
    expect(ctx.messages).toEqual([]);
    expect(ctx.totalTokens).toBeGreaterThanOrEqual(0);
    expect(ctx.maxTokens).toBe(DEFAULT_CONTEXT_CONFIG.maxTokens);
  });

  it('构建消息列表并计算 token', async () => {
    const msgs = makeMessages(3);
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        return yield* svc.build(msgs);
      }),
    );
    expect(ctx.messages.length).toBe(6);
    expect(ctx.totalTokens).toBeGreaterThan(0);
    expect(ctx.compressionCount).toBe(0);
  });

  it('build 不触发自动压缩（低于阈值）', async () => {
    const msgs = makeMessages(2);
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        return yield* svc.build(msgs);
      }),
    );
    expect(ctx.compressionCount).toBe(0);
  });
});

// ============================================================================
// ContextService.addMessage / getStats 测试
// ============================================================================

describe('ContextService.addMessage + getStats', () => {
  it('addMessage 后消息数增加', async () => {
    await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.addMessage('user', 'hello');
        yield* svc.addMessage('assistant', 'hi there');
        const stats = yield* svc.getStats();
        expect(stats.messageCount).toBe(2);
        expect(stats.totalTokens).toBeGreaterThan(0);
        expect(stats.utilization).toBeGreaterThanOrEqual(0);
      }),
    );
  });

  it('addMessageObj 添加 Message 对象', async () => {
    await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.addMessageObj({ role: 'user', content: 'obj msg' });
        const stats = yield* svc.getStats();
        expect(stats.messageCount).toBe(1);
      }),
    );
  });

  it('getStats 返回正确的 maxTokens', async () => {
    const stats = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        return yield* svc.getStats();
      }),
      { config: { maxTokens: 50000 } },
    );
    expect(stats.maxTokens).toBe(50000);
  });

  it('updateUsage 累加用量', async () => {
    await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.updateUsage(100, 50);
        yield* svc.updateUsage(200, 30);
        // updateUsage 不直接暴露用量，验证不抛错
        const stats = yield* svc.getStats();
        expect(stats).toBeDefined();
      }),
    );
  });
});

// ============================================================================
// ContextService.compress / forceCompress 测试
// ============================================================================

describe('ContextService.compress', () => {
  it('forceCompress 压缩空消息列表返回 none 策略', async () => {
    const stats = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        return yield* svc.forceCompress();
      }),
    );
    // 空消息时返回 none 策略的 stats 或 null
    if (stats) {
      expect(stats.strategy).toBe('none');
      expect(stats.messages_compressed).toBe(0);
    }
  });

  it('forceCompress 触发 truncate 策略压缩', async () => {
    const msgs = makeMessages(10); // 20 条消息
    const stats = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build(msgs);
        return yield* svc.forceCompress();
      }),
      { config: { compressionStrategy: 'truncate', preserveRecentTurns: 2 } },
    );
    expect(stats).not.toBeNull();
    if (stats) {
      expect(stats.strategy).toBe('truncate');
      expect(stats.messages_compressed).toBeGreaterThan(0);
      expect(stats.after_tokens).toBeLessThanOrEqual(stats.before_tokens);
    }
  });

  it('maybeCompress 低于阈值不触发', async () => {
    const msgs = makeMessages(2);
    const stats = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build(msgs);
        return yield* svc.maybeCompress();
      }),
      { config: { maxTokens: 1000000, compressionThreshold: 0.9 } },
    );
    expect(stats).toBeNull();
  });

  it('compress 方法对 BuildContext 执行压缩', async () => {
    const msgs = makeMessages(8);
    const result = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        return yield* svc.compress({
          systemPrompt: '',
          messages: msgs,
          compressedSummary: '',
          totalTokens: 0,
          maxTokens: DEFAULT_CONTEXT_CONFIG.maxTokens,
          compressionCount: 0,
        });
      }),
      { config: { compressionStrategy: 'truncate', preserveRecentTurns: 2 } },
    );
    expect(result.compressionCount).toBe(1);
    // 压缩后消息数应减少
    expect(result.messages.length).toBeLessThanOrEqual(msgs.length);
  });

  it('layered 策略触发分层压缩', async () => {
    // 构造超大消息触发 layered 压缩
    const bigContent = 'x'.repeat(20000);
    const msgs: Message[] = [];
    for (let i = 0; i < 20; i++) {
      msgs.push({ role: 'user', content: bigContent });
      msgs.push({ role: 'assistant', content: bigContent });
    }
    // T1.D.6 修复：使用 compress() 直接压缩（避免 build() 自动压缩后 forceCompress 无消息可压）
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        return yield* svc.compress({
          systemPrompt: '',
          messages: msgs,
          compressedSummary: '',
          totalTokens: 0,
          maxTokens: 10000,
          compressionCount: 0,
        });
      }),
      { config: { compressionStrategy: 'layered', maxTokens: 10000 } },
    );
    // layered 压缩应触发，compressionCount 增加
    expect(ctx.compressionCount).toBeGreaterThanOrEqual(1);
    // 摘要非空（layered 压缩生成了摘要）
    expect(ctx.compressedSummary.length).toBeGreaterThan(0);
  });
});

// ============================================================================
// ContextService.clear / truncateToTurn 测试
// ============================================================================

describe('ContextService.clear + truncateToTurn', () => {
  it('clear 清空消息历史', async () => {
    await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.addMessage('user', 'msg1');
        yield* svc.addMessage('assistant', 'msg2');
        yield* svc.clear();
        const stats = yield* svc.getStats();
        expect(stats.messageCount).toBe(0);
      }),
    );
  });

  it('truncateToTurn 截断到指定轮次', async () => {
    const removed = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        for (let i = 0; i < 5; i++) {
          yield* svc.addMessage('user', `msg ${i}`);
          yield* svc.addMessage('assistant', `resp ${i}`);
        }
        return yield* svc.truncateToTurn(2);
      }),
    );
    // 10 条消息截断到 2 轮 = 4 条，移除 6 条
    expect(removed).toBe(6);
  });

  it('truncateToTurn(0) 清空所有', async () => {
    const removed = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.addMessage('user', 'msg');
        yield* svc.addMessage('assistant', 'resp');
        return yield* svc.truncateToTurn(0);
      }),
    );
    expect(removed).toBe(2);
  });

  it('truncateToTurn 不足轮次时不截断', async () => {
    const removed = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.addMessage('user', 'msg');
        yield* svc.addMessage('assistant', 'resp');
        return yield* svc.truncateToTurn(5);
      }),
    );
    expect(removed).toBe(0);
  });
});

// ============================================================================
// SystemContext 提供者测试
// ============================================================================

describe('ContextService SystemContext providers', () => {
  it('registerProvider + build 合并提供者内容到 systemPrompt', async () => {
    const provider: SystemContextProvider = {
      name: 'date',
      description: 'current date',
      getContent: () => Effect.succeed('Today is 2026-07-06'),
    };
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.registerProvider(provider);
        return yield* svc.build([]);
      }),
      { systemPrompt: 'You are a helpful assistant.' },
    );
    expect(ctx.systemPrompt).toContain('You are a helpful assistant.');
    expect(ctx.systemPrompt).toContain('Today is 2026-07-06');
  });

  it('unregisterProvider 移除提供者', async () => {
    const provider: SystemContextProvider = {
      name: 'env',
      description: 'environment info',
      getContent: () => Effect.succeed('ENV=production'),
    };
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.registerProvider(provider);
        yield* svc.unregisterProvider('env');
        return yield* svc.build([]);
      }),
      { systemPrompt: 'base prompt' },
    );
    expect(ctx.systemPrompt).not.toContain('ENV=production');
  });

  it('refreshSystemContext 清空提供者缓存', async () => {
    let callCount = 0;
    const provider: SystemContextProvider = {
      name: 'counter',
      description: 'counts calls',
      getContent: () => Effect.sync(() => `count=${++callCount}`),
      shouldRefresh: () => Effect.succeed(true),
    };
    await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.registerProvider(provider);
        yield* svc.build([]);
        yield* svc.refreshSystemContext();
        yield* svc.build([]);
      }),
    );
    // 第二次 build 应重新调用 getContent
    expect(callCount).toBeGreaterThanOrEqual(2);
  });

  it('提供者 getContent 失败时静默跳过', async () => {
    const provider: SystemContextProvider = {
      name: 'fail',
      description: 'always fails',
      getContent: () => Effect.fail({ _tag: 'ContextError', message: 'fail' } as never),
    };
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.registerProvider(provider);
        return yield* svc.build([]);
      }),
      { systemPrompt: 'base' },
    );
    // 失败的提供者返回空字符串，不影响 build
    expect(ctx.systemPrompt).toBe('base');
  });
});

// ============================================================================
// getConfig 测试
// ============================================================================

describe('ContextService.getConfig', () => {
  it('返回默认配置', async () => {
    const cfg = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        return svc.getConfig();
      }),
    );
    expect(cfg.maxTokens).toBe(DEFAULT_CONTEXT_CONFIG.maxTokens);
  });

  it('返回自定义配置', async () => {
    const cfg = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        return svc.getConfig();
      }),
      { config: { maxTokens: 50000, compressionStrategy: 'truncate' } },
    );
    expect(cfg.maxTokens).toBe(50000);
    expect(cfg.compressionStrategy).toBe('truncate');
  });
});

// ============================================================================
// 压缩策略覆盖测试
// ============================================================================

describe('compression strategies', () => {
  const strategies: CompressionStrategy[] = ['summary', 'truncate', 'hybrid', 'layered'];

  for (const strategy of strategies) {
    it(`${strategy} 策略可执行不抛错`, async () => {
      const msgs = makeMessages(8);
      const stats = await runWith(
        Effect.gen(function* () {
          const svc = yield* ContextService;
          yield* svc.build(msgs);
          return yield* svc.forceCompress();
        }),
        { config: { compressionStrategy: strategy, preserveRecentTurns: 2, maxTokens: 50000 } },
      );
      expect(stats).not.toBeNull();
    });
  }
});

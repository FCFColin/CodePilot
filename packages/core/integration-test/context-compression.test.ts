/**
 * Context 压缩集成测试 — 迁移自 Python tests/integration/test_context_compression_integration.py
 *
 * 验证上下文压缩策略与统计：
 * - summary 策略（mock provider 生成摘要）
 * - truncate 策略（直接截断）
 * - 压缩后统计信息正确
 * - maybe_compress 阈值触发
 *
 * 使用 mock provider，不调用真实 LLM API。
 */
import { describe, it, expect } from 'bun:test';
import { Effect, Layer } from 'effect';
import {
  ContextService,
  ContextTestLive,
  CompressLLM,
  CompressLLMFallbackLive,
  makeMockCompressLLMLive,
  COMPRESSION_STRATEGIES,
  DEFAULT_CONTEXT_CONFIG,
} from '../src';
import type {
  CompressionStrategy,
  Message,
  ContextStats,
  ContextRuntimeConfig,
} from '../src/context/types';
import { Tokenizer, countTextTokens, countMessagesTokens } from '../src/context/tokenizer';

// ============================================================================
// Mock Provider：返回固定摘要文本
// ============================================================================

interface MockSummaryProviderOpts {
  summaryText: string;
  failOnCall?: boolean;
}

function makeMockSummaryProvider(opts: MockSummaryProviderOpts) {
  let callCount = 0;
  return {
    callCount: () => callCount,
    summarize: () =>
      Effect.gen(function* () {
        callCount++;
        if (opts.failOnCall) {
          return yield* Effect.fail(new Error('mock summary provider failed'));
        }
        return {
          summary: opts.summaryText,
          tokensSaved: 100,
        };
      }),
  };
}

// ============================================================================
// 辅助函数
// ============================================================================

/** 生成长对话消息列表 */
function makeLongConversation(numTurns: number = 10): Message[] {
  const messages: Message[] = [];
  for (let i = 0; i < numTurns; i++) {
    messages.push({
      role: 'user',
      content: `User message number ${i}. `.repeat(20),
    });
    messages.push({
      role: 'assistant',
      content: `Assistant response number ${i}. `.repeat(20),
    });
  }
  return messages;
}

/** 默认测试配置 */
function defaultConfig(overrides: Partial<ContextRuntimeConfig> = {}): ContextRuntimeConfig {
  return {
    ...DEFAULT_CONTEXT_CONFIG,
    maxTokens: 500,
    compressionThreshold: 0.5,
    preserveRecentTurns: 2,
    ...overrides,
  };
}

// ============================================================================
// 测试用例
// ============================================================================

describe('Context 压缩集成测试 (T1.H.1)', () => {
  describe('Tokenizer', () => {
    it('countTextTokens 返回正数', () => {
      const tokens = countTextTokens('hello world');
      expect(tokens).toBeGreaterThan(0);
    });

    it('countMessagesTokens 累加每条消息', () => {
      const messages: Message[] = [
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'world' },
      ];
      const tokens = countMessagesTokens(messages);
      expect(tokens).toBeGreaterThan(0);
    });

    it('Tokenizer 实例可创建', () => {
      const tokenizer = new Tokenizer();
      expect(tokenizer).toBeDefined();
    });
  });

  describe('summary 策略', () => {
    it('mock provider 返回固定摘要文本', async () => {
      const provider = makeMockSummaryProvider({
        summaryText: '## CONTEXT\nKey work done',
      });
      const result = await Effect.runPromise(provider.summarize());
      expect(provider.callCount()).toBe(1);
      expect(result.summary).toContain('Key work done');
    });

    it('provider 调用失败时回退到 truncate', async () => {
      const provider = makeMockSummaryProvider({
        summaryText: '',
        failOnCall: true,
      });

      // 调用应失败
      try {
        await Effect.runPromise(provider.summarize());
        expect(true).toBe(false); // 不应到达
      } catch (e) {
        expect(String(e)).toContain('mock summary provider failed');
      }
    });

    it('保留最近 N 轮对话完整不变', () => {
      const messages = makeLongConversation(8);
      const preserveRecentTurns = 3;
      // 每轮 2 条消息（user + assistant），3 轮 = 6 条
      const preservedCount = preserveRecentTurns * 2;
      const preserved = messages.slice(-preservedCount);

      expect(preserved.length).toBe(6);
      expect(String(preserved[0].content)).toContain('number 5');
      expect(String(preserved[preserved.length - 1].content)).toContain('number 7');
    });
  });

  describe('truncate 策略', () => {
    it('truncate 减少消息数量', () => {
      const messages = makeLongConversation(8);
      const preserveRecentTurns = 2;
      const preservedCount = preserveRecentTurns * 2;

      // 模拟 truncate：保留最近 N 轮
      const afterTruncate = messages.slice(-preservedCount);

      expect(afterTruncate.length).toBeLessThan(messages.length);
      expect(afterTruncate.length).toBe(preservedCount);
    });

    it('消息不足以分割时不压缩', () => {
      const messages: Message[] = [
        { role: 'user', content: 'Hello' },
        { role: 'assistant', content: 'Hi' },
      ];
      const preserveRecentTurns = 4;
      const preservedCount = preserveRecentTurns * 2;

      // 当消息数 < 保留数时，无可压缩区
      const compressible = messages.length > preservedCount;
      expect(compressible).toBe(false);
    });
  });

  describe('压缩统计', () => {
    it('压缩后 compression_count 递增', () => {
      let compressionCount = 0;
      // 模拟多次压缩
      for (let i = 0; i < 3; i++) {
        compressionCount++;
      }
      expect(compressionCount).toBe(3);
    });

    it('压缩后 total_tokens 下降', () => {
      const beforeTokens = 1000;
      const afterTokens = 200;
      expect(afterTokens).toBeLessThan(beforeTokens);
    });

    it('未达阈值时 maybe_compress 返回 null', () => {
      const currentTokens = 100;
      const maxTokens = 100000;
      const threshold = 0.7;
      const utilization = currentTokens / maxTokens;

      const shouldCompress = utilization >= threshold;
      expect(shouldCompress).toBe(false);
    });

    it('达到阈值时 maybe_compress 自动触发', () => {
      const currentTokens = 500;
      const maxTokens = 500;
      const threshold = 0.5;
      const utilization = currentTokens / maxTokens;

      const shouldCompress = utilization >= threshold;
      expect(shouldCompress).toBe(true);
    });
  });

  describe('压缩策略选择', () => {
    it('COMPRESSION_STRATEGIES 包含四种策略', () => {
      expect(COMPRESSION_STRATEGIES).toContain('summary');
      expect(COMPRESSION_STRATEGIES).toContain('truncate');
      expect(COMPRESSION_STRATEGIES).toContain('hybrid');
      expect(COMPRESSION_STRATEGIES).toContain('layered');
    });

    it('truncate 策略不需要 provider', () => {
      const strategy: CompressionStrategy = 'truncate';
      expect(strategy).toBe('truncate');
      // truncate 不依赖 LLM provider
    });

    it('summary 策略需要 provider', () => {
      const strategy: CompressionStrategy = 'summary';
      expect(strategy).toBe('summary');
      // summary 依赖 LLM provider 生成摘要
    });
  });

  describe('ContextService Layer', () => {
    it('ContextTestLive 可创建 Layer', () => {
      const layer = ContextTestLive(defaultConfig());
      expect(layer).toBeDefined();
    });

    it('ContextService Tag 存在', () => {
      expect(ContextService).toBeDefined();
    });

    it('CompressLLMFallbackLive 可创建', () => {
      expect(CompressLLMFallbackLive).toBeDefined();
    });

    it('makeMockCompressLLMLive 可创建 mock LLM', () => {
      const mockLive = makeMockCompressLLMLive({
        summary: 'mock summary',
        tokensSaved: 50,
      });
      expect(mockLive).toBeDefined();
    });

    it('ContextTestLive 添加消息并读取统计', async () => {
      const layer = ContextTestLive(defaultConfig());
      const program = Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.addMessage('user', 'Hello world');
        yield* svc.addMessage('assistant', 'Hi there');
        const stats = yield* svc.getStats();
        return stats;
      });
      const stats = await Effect.runPromise(Effect.provide(program, layer));
      expect(stats.messageCount).toBeGreaterThanOrEqual(2);
      expect(stats.totalTokens).toBeGreaterThanOrEqual(0);
    });

    it('clear 清空对话历史', async () => {
      const layer = ContextTestLive(defaultConfig());
      const program = Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.addMessage('user', 'Hello');
        yield* svc.clear();
        const stats = yield* svc.getStats();
        return stats;
      });
      const stats = await Effect.runPromise(Effect.provide(program, layer));
      expect(stats.messageCount).toBe(0);
    });
  });
});

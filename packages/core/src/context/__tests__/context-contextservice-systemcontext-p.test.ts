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


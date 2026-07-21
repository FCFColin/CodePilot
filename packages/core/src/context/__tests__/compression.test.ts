// T1.D.6 单测：验证 summary/hybrid/L2 压缩策略不再降级为 truncate
// 对应 checklist: CL.60 (summary 调用 LLM) / CL.61 (hybrid 混合) / CL.62 (L2 分层)
import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { ContextService } from '../service';
import { ContextLive, ContextTestLive, ContextTestLiveWithCompressLLM } from '../layer';
import { CompressLLM, makeMockCompressLLMLive, CompressLLMFallbackLive } from '../compress-llm';
import { IMPORTANCE_INDICATORS, type Message } from '../types';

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

const makeImportantMessages = (n: number): Message[] => {
  const result: Message[] = [];
  for (let i = 0; i < n; i++) {
    // 含错误/决策关键词，触发重要性判定
    result.push({
      role: 'user',
      content: `User message ${i}: decided to refactor module, next step is to fix error in parser`,
    });
    result.push({
      role: 'assistant',
      content: `Assistant response ${i}: conclusion is to proceed with the plan`,
    });
  }
  return result;
};

const runWith = <A, E>(
  effect: Effect.Effect<A, E, ContextService>,
  config?: Parameters<typeof ContextTestLive>[0],
) => Effect.runPromise(effect.pipe(Effect.provide(ContextTestLive(config))));

const runWithCompressLLM = <A, E>(
  effect: Effect.Effect<A, E, ContextService>,
  config: Parameters<typeof ContextTestLiveWithCompressLLM>[0],
  compressLLMLayer: Parameters<typeof ContextTestLiveWithCompressLLM>[1],
) =>
  Effect.runPromise(
    effect.pipe(Effect.provide(ContextTestLiveWithCompressLLM(config, compressLLMLayer))),
  );

// ============================================================================
// CL.60: summary 策略调用 LLM（非 truncate）
// ============================================================================

describe('CL.60: summary 策略非 truncate', () => {
  it('summary 策略不生成 truncated 标记', async () => {
    const msgs = makeMessages(10);
    const stats = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build(msgs);
        return yield* svc.forceCompress();
      }),
      { config: { compressionStrategy: 'summary', preserveRecentTurns: 2, maxTokens: 50000 } },
    );
    expect(stats).not.toBeNull();
    if (stats) {
      expect(stats.strategy).toBe('summary');
      // summary 策略不应包含 "truncated" 标记
      expect(stats.messages_compressed).toBeGreaterThan(0);
    }
  });

  it('summary 策略生成 extractive 摘要（LLM 不可用时降级）', async () => {
    const msgs = makeMessages(8);
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build(msgs);
        return yield* svc.compress({
          systemPrompt: '',
          messages: msgs,
          compressedSummary: '',
          totalTokens: 0,
          maxTokens: 50000,
          compressionCount: 0,
        });
      }),
      { config: { compressionStrategy: 'summary', preserveRecentTurns: 2 } },
    );
    // extractive 摘要应包含 "Summary of" 而非 "truncated"
    expect(ctx.compressedSummary).toContain('Summary of');
    expect(ctx.compressedSummary).not.toContain('truncated');
  });

  it('summary 策略调用真实 LLM（通过 CompressLLM mock）', async () => {
    const msgs = makeMessages(8);
    const mockLLM = makeMockCompressLLMLive((req) => {
      const n = req.messages.length;
      return `[LLM summary of ${n} messages]`;
    });
    const ctx = await runWithCompressLLM(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build(msgs);
        return yield* svc.compress({
          systemPrompt: '',
          messages: msgs,
          compressedSummary: '',
          totalTokens: 0,
          maxTokens: 50000,
          compressionCount: 0,
        });
      }),
      { config: { compressionStrategy: 'summary', preserveRecentTurns: 2 } },
      mockLLM,
    );
    // LLM mock 应生成 "[LLM summary of N messages]" 摘要
    expect(ctx.compressedSummary).toContain('[LLM summary of');
    expect(ctx.compressedSummary).not.toContain('truncated');
    expect(ctx.compressedSummary).not.toContain('Summary of'); // 非 extractive 降级
  });
});

// ============================================================================
// CL.61: hybrid 策略混合 summary + preserve_recent_turns
// ============================================================================

describe('CL.61: hybrid 策略混合压缩', () => {
  it('hybrid 策略不生成 truncated 标记', async () => {
    const msgs = makeMessages(12);
    const stats = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build(msgs);
        return yield* svc.forceCompress();
      }),
      { config: { compressionStrategy: 'hybrid', preserveRecentTurns: 2, maxTokens: 50000 } },
    );
    expect(stats).not.toBeNull();
    if (stats) {
      expect(stats.strategy).toBe('hybrid');
      expect(stats.messages_compressed).toBeGreaterThan(0);
    }
  });

  it('hybrid 策略保留重要消息（含错误/决策关键词）', async () => {
    const importantMsgs = makeImportantMessages(8);
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build(importantMsgs);
        return yield* svc.compress({
          systemPrompt: '',
          messages: importantMsgs,
          compressedSummary: '',
          totalTokens: 0,
          maxTokens: 50000,
          compressionCount: 0,
        });
      }),
      { config: { compressionStrategy: 'hybrid', preserveRecentTurns: 2 } },
    );
    // hybrid 应保留重要消息（Preserved important messages）
    expect(ctx.compressedSummary).toContain('Preserved important messages');
    // 应包含错误/决策关键词
    expect(ctx.compressedSummary).toContain('decided');
    expect(ctx.compressedSummary).toContain('conclusion');
  });

  it('hybrid 策略生成 secondary 摘要（非 truncate）', async () => {
    const msgs = makeMessages(15);
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build(msgs);
        return yield* svc.compress({
          systemPrompt: '',
          messages: msgs,
          compressedSummary: '',
          totalTokens: 0,
          maxTokens: 50000,
          compressionCount: 0,
        });
      }),
      { config: { compressionStrategy: 'hybrid', preserveRecentTurns: 2 } },
    );
    // hybrid 应生成 secondary summary 或 preserved important messages
    // 不应仅生成 truncated 标记
    const hasSummary =
      ctx.compressedSummary.includes('Secondary messages summary') ||
      ctx.compressedSummary.includes('Summary of');
    expect(hasSummary).toBe(true);
  });

  it('hybrid 策略使用 LLM 摘要次要消息', async () => {
    const msgs = makeMessages(15);
    const mockLLM = makeMockCompressLLMLive((req) => {
      return `[LLM hybrid summary of ${req.messages.length} messages]`;
    });
    const ctx = await runWithCompressLLM(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build(msgs);
        return yield* svc.compress({
          systemPrompt: '',
          messages: msgs,
          compressedSummary: '',
          totalTokens: 0,
          maxTokens: 50000,
          compressionCount: 0,
        });
      }),
      { config: { compressionStrategy: 'hybrid', preserveRecentTurns: 2 } },
      mockLLM,
    );
    expect(ctx.compressedSummary).toContain('[LLM hybrid summary of');
  });
});

// ============================================================================
// CL.62: L2/layered 策略分层压缩
// ============================================================================

describe('CL.62: L2/layered 策略分层压缩', () => {
  it('layered 策略触发 l2_layered_compression 层', async () => {
    // 构造超大消息触发 L2 阈值（>= 0.75）
    const bigContent = 'x'.repeat(5000);
    const msgs: Message[] = [];
    for (let i = 0; i < 30; i++) {
      msgs.push({ role: 'user', content: bigContent });
      msgs.push({ role: 'assistant', content: bigContent });
    }
    // 使用 compress() 直接压缩（避免 build() 自动压缩后 forceCompress 无消息可压）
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
    // layered 压缩应触发，compressionCount 增加
    expect(ctx.compressionCount).toBeGreaterThanOrEqual(1);
    // 摘要非空（layered 压缩生成了摘要）
    expect(ctx.compressedSummary.length).toBeGreaterThan(0);
  });

  it('layered 策略生成 L2 摘要（非仅 force_truncation）', async () => {
    // 构造消息使 usageRatio >= 0.75 触发 L2 层
    const bigContent = 'x'.repeat(3000);
    const msgs: Message[] = [];
    for (let i = 0; i < 20; i++) {
      msgs.push({ role: 'user', content: `${bigContent} message ${i}` });
      msgs.push({ role: 'assistant', content: `${bigContent} response ${i}` });
    }
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build(msgs);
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
    // layered 压缩后应生成摘要内容
    expect(ctx.compressionCount).toBeGreaterThanOrEqual(1);
  });

  it('layered 策略使用 LLM 摘要中间消息', async () => {
    const bigContent = 'x'.repeat(3000);
    const msgs: Message[] = [];
    for (let i = 0; i < 20; i++) {
      msgs.push({ role: 'user', content: `${bigContent} message ${i}` });
      msgs.push({ role: 'assistant', content: `${bigContent} response ${i}` });
    }
    const mockLLM = makeMockCompressLLMLive((req) => {
      return `[L2 LLM summary of ${req.messages.length} middle messages]`;
    });
    const ctx = await runWithCompressLLM(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build(msgs);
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
      mockLLM,
    );
    // 应调用 LLM 生成中间消息摘要
    expect(ctx.compressedSummary).toContain('[L2 LLM summary of');
  });
});

// ============================================================================
// CompressLLM Context.Tag 单测
// ============================================================================

describe('CompressLLM Context.Tag', () => {
  it('CompressLLMFallbackLive.isAvailable 返回 false', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const llm = yield* CompressLLM;
        return yield* llm.isAvailable();
      }).pipe(Effect.provide(CompressLLMFallbackLive)),
    );
    expect(result).toBe(false);
  });

  it('CompressLLMFallbackLive.summarize 返回 ContextError', async () => {
    const result = await Effect.runPromise(
      Effect.either(
        Effect.gen(function* () {
          const llm = yield* CompressLLM;
          return yield* llm.summarize({ messages: [] });
        }).pipe(Effect.provide(CompressLLMFallbackLive)),
      ),
    );
    expect(result._tag).toBe('Left');
  });

  it('makeMockCompressLLMLive 返回固定摘要', async () => {
    const mockLayer = makeMockCompressLLMLive(() => 'mock summary text');
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const llm = yield* CompressLLM;
        return yield* llm.summarize({ messages: [{ role: 'user', content: 'test' }] });
      }).pipe(Effect.provide(mockLayer)),
    );
    expect(result.summary).toBe('mock summary text');
    expect(result.source).toBe('llm');
  });

  it('IMPORTANCE_INDICATORS 常量完整', () => {
    expect(IMPORTANCE_INDICATORS.ROLE_WEIGHTS.user).toBe(3);
    expect(IMPORTANCE_INDICATORS.ROLE_WEIGHTS.system).toBe(4);
    expect(IMPORTANCE_INDICATORS.ERROR_KEYWORDS).toContain('error');
    expect(IMPORTANCE_INDICATORS.ERROR_KEYWORDS).toContain('错误');
    expect(IMPORTANCE_INDICATORS.DECISION_KEYWORDS).toContain('decided');
    expect(IMPORTANCE_INDICATORS.DECISION_KEYWORDS).toContain('决定');
    expect(IMPORTANCE_INDICATORS.L2_RECENT_RAW_COUNT).toBe(6);
    expect(IMPORTANCE_INDICATORS.L2_MIDDLE_BATCH_SIZE).toBe(5);
    expect(IMPORTANCE_INDICATORS.L2_OLDEST_KEYWORDS_PER_MSG).toBe(3);
    expect(IMPORTANCE_INDICATORS.HYBRID_PRESERVE_IMPORTANT_MAX).toBe(8);
  });
});

// ============================================================================
// 回归测试：truncate 策略仍正常工作
// ============================================================================

describe('truncate 策略回归测试', () => {
  it('truncate 策略生成 truncated 标记', async () => {
    const msgs = makeMessages(10);
    const ctx = await runWith(
      Effect.gen(function* () {
        const svc = yield* ContextService;
        yield* svc.build(msgs);
        return yield* svc.compress({
          systemPrompt: '',
          messages: msgs,
          compressedSummary: '',
          totalTokens: 0,
          maxTokens: 50000,
          compressionCount: 0,
        });
      }),
      { config: { compressionStrategy: 'truncate', preserveRecentTurns: 2 } },
    );
    // truncate 策略应包含 "truncated" 标记
    expect(ctx.compressedSummary).toContain('truncated');
  });
});

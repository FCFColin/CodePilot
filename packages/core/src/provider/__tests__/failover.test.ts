// failover.test.ts — T4.3.3: FailoverProvider 集成测试
// 覆盖: 顺序故障切换 + health_check_interval 自动恢复
// 核心场景: 主 provider 失败 → 切换 → 恢复 → 切回
//
// 测试策略:
// - 注入虚拟时钟 (now 函数) 避免真实 sleep
// - 使用 makeProviderDescription 构造 mock provider

import { describe, it, expect } from 'bun:test';
import { Effect, Fiber, Stream } from 'effect';
import { makeFailoverProvider, BackpressureError } from '../failover';
import { makeProviderDescription, type LLMProviderService } from '@codepilot/llm';
import { FailoverError, type LLMEvent, type LLMRequest, ProviderError } from '@codepilot/llm';

// ============================================================================
// 虚拟时钟辅助
// ============================================================================

function virtualClock() {
  let t = 0;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

// ============================================================================
// Mock provider 工厂
// ============================================================================

function makeRequest(): LLMRequest {
  return {
    model: { provider: 'test', model: 'm1' },
    messages: [{ role: 'user', content: 'hi' }],
    systemPrompt: '',
    tools: [],
    stream: true,
    maxTokens: 8,
    temperature: 0.7,
  } as unknown as LLMRequest;
}

function okProvider(id: string, text: string): LLMProviderService {
  return makeProviderDescription({
    id,
    stream: () =>
      Stream.fromIterable<LLMEvent>([
        { _tag: 'TextDelta', text },
        { _tag: 'Done', stopReason: 'stop' },
      ]),
    generate: () =>
      Effect.succeed([
        { _tag: 'TextDelta', text },
        { _tag: 'Done', stopReason: 'stop' },
      ] as ReadonlyArray<LLMEvent>),
    formatToolResult: () => ({}),
    formatAssistantMessage: () => ({}),
  });
}

function failProvider(id: string): LLMProviderService {
  return makeProviderDescription({
    id,
    stream: () => Stream.fail(new ProviderError({ message: `${id} down` })),
    generate: () => Effect.fail(new ProviderError({ message: `${id} down` })),
    formatToolResult: () => ({}),
    formatAssistantMessage: () => ({}),
  });
}

// ============================================================================
// 构造
// ============================================================================

describe('makeFailoverProvider 构造', () => {
  it('空 provider 列表返回 FailoverError', async () => {
    const program = makeFailoverProvider([]);
    await expect(Effect.runPromise(program as never)).rejects.toThrow();
  });

  it('单个 provider 构造成功', async () => {
    const fo = await Effect.runPromise(makeFailoverProvider([okProvider('a', 'hello')]));
    expect(fo.id).toBe('failover');
  });
});

// ============================================================================
// generate (非流式) 故障切换
// ============================================================================

describe('FailoverProvider generate 故障切换', () => {
  it('第一个 provider 成功时直接返回', async () => {
    const fo = await Effect.runPromise(makeFailoverProvider([okProvider('a', 'hello')]));
    const result = await Effect.runPromise(fo.generate(makeRequest()));
    expect(result.length).toBe(2);
    expect((result[0] as { text: string }).text).toBe('hello');
  });

  it('第一个失败时切换到第二个', async () => {
    const fo = await Effect.runPromise(
      makeFailoverProvider([failProvider('a'), okProvider('b', 'from-b')]),
    );
    const result = await Effect.runPromise(fo.generate(makeRequest()));
    expect((result[0] as { text: string }).text).toBe('from-b');
  });

  it('全部失败时抛 FailoverError', async () => {
    const fo = await Effect.runPromise(
      makeFailoverProvider([failProvider('a'), failProvider('b')]),
    );
    await expect(Effect.runPromise(fo.generate(makeRequest()))).rejects.toThrow();
  });
});

// ============================================================================
// stream (流式) 故障切换
// ============================================================================

describe('FailoverProvider stream 故障切换', () => {
  it('第一个成功时返回其流', async () => {
    const fo = await Effect.runPromise(makeFailoverProvider([okProvider('a', 's1')]));
    const events = await Effect.runPromise(Stream.runCollect(fo.stream(makeRequest())));
    const arr = Array.from(events);
    expect((arr[0] as { text: string }).text).toBe('s1');
  });

  it('第一个流失败时切换到第二个', async () => {
    const fo = await Effect.runPromise(
      makeFailoverProvider([failProvider('a'), okProvider('b', 's2')]),
    );
    const events = await Effect.runPromise(Stream.runCollect(fo.stream(makeRequest())));
    const arr = Array.from(events);
    expect((arr[0] as { text: string }).text).toBe('s2');
  });

  it('已提交事件后不再切换 (透传错误)', async () => {
    const flaky: LLMProviderService = makeProviderDescription({
      id: 'flaky',
      stream: () =>
        Stream.fromIterable<LLMEvent>([{ _tag: 'TextDelta', text: 'partial' }]).pipe(
          Stream.concat(Stream.fail(new ProviderError({ message: 'mid-stream fail' }))),
        ),
      generate: () => Effect.fail(new ProviderError({ message: 'x' })),
      formatToolResult: () => ({}),
      formatAssistantMessage: () => ({}),
    });
    const backup = okProvider('b', 'backup');
    const fo = await Effect.runPromise(makeFailoverProvider([flaky, backup]));
    await expect(Effect.runPromise(Stream.runCollect(fo.stream(makeRequest())))).rejects.toThrow();
  });
});

// ============================================================================
// 核心场景: 主 provider 失败 → 切换 → 恢复 → 切回
// (使用虚拟时钟, 避免真实 sleep)
// ============================================================================

describe('健康检查自动恢复 (核心场景)', () => {
  it('主 provider 失败 → 切换 → 经过 healthCheckInterval → 恢复 → 切回', async () => {
    const clk = virtualClock();
    // 主 provider 第一次失败, 之后恢复成功
    let primaryCallCount = 0;
    const primary: LLMProviderService = makeProviderDescription({
      id: 'primary',
      stream: () => {
        primaryCallCount++;
        if (primaryCallCount === 1) {
          // 第一次: 失败
          return Stream.fail(new ProviderError({ message: 'primary down' }));
        }
        // 之后: 成功
        return Stream.fromIterable<LLMEvent>([
          { _tag: 'TextDelta', text: 'primary recovered' },
          { _tag: 'Done', stopReason: 'stop' },
        ]);
      },
      generate: () => {
        primaryCallCount++;
        if (primaryCallCount === 1) {
          return Effect.fail(new ProviderError({ message: 'primary down' }));
        }
        return Effect.succeed([
          { _tag: 'TextDelta', text: 'primary recovered' },
          { _tag: 'Done', stopReason: 'stop' },
        ] as ReadonlyArray<LLMEvent>);
      },
      formatToolResult: () => ({}),
      formatAssistantMessage: () => ({}),
    });
    const backup = okProvider('backup', 'backup-ok');

    const fo = await Effect.runPromise(
      makeFailoverProvider([primary, backup], {
        healthCheckIntervalMs: 60_000,
        now: clk.now,
      }),
    );

    // 1. 主 provider 第一次调用失败 → 切换到 backup
    const r1 = await Effect.runPromise(fo.generate(makeRequest()));
    expect((r1[0] as { text: string }).text).toBe('backup-ok');

    // 2. 未到 healthCheckInterval, 主 provider 仍不健康 → 继续用 backup
    clk.advance(30_000); // 30s < 60s
    const r2 = await Effect.runPromise(fo.generate(makeRequest()));
    expect((r2[0] as { text: string }).text).toBe('backup-ok');

    // 3. 经过 healthCheckInterval, 主 provider 恢复健康 → 切回主 provider
    clk.advance(31_000); // 累计 61s > 60s
    const r3 = await Effect.runPromise(fo.generate(makeRequest()));
    expect((r3[0] as { text: string }).text).toBe('primary recovered');
  });

  it('未到 healthCheckInterval 时, 不健康 provider 不被尝试', async () => {
    const clk = virtualClock();
    let primaryCalls = 0;
    const primary: LLMProviderService = makeProviderDescription({
      id: 'primary',
      stream: () =>
        Stream.fromIterable<LLMEvent>([
          { _tag: 'TextDelta', text: 'primary' },
          { _tag: 'Done', stopReason: 'stop' },
        ]),
      generate: () => {
        primaryCalls++;
        if (primaryCalls === 1) {
          return Effect.fail(new ProviderError({ message: 'primary down' }));
        }
        return Effect.succeed([
          { _tag: 'TextDelta', text: 'primary' },
          { _tag: 'Done', stopReason: 'stop' },
        ] as ReadonlyArray<LLMEvent>);
      },
      formatToolResult: () => ({}),
      formatAssistantMessage: () => ({}),
    });
    const backup = okProvider('backup', 'backup-ok');

    const fo = await Effect.runPromise(
      makeFailoverProvider([primary, backup], {
        healthCheckIntervalMs: 60_000,
        now: clk.now,
      }),
    );

    // 第一次失败 → 切换到 backup
    await Effect.runPromise(fo.generate(makeRequest()));
    expect(primaryCalls).toBe(1);

    // 未到 interval, primary 不被尝试, 仍用 backup
    clk.advance(59_000);
    await Effect.runPromise(fo.generate(makeRequest()));
    // primaryCalls 仍为 1 (未被尝试)
    expect(primaryCalls).toBe(1);
  });

  it('所有 provider 都不健康时抛 FailoverError', async () => {
    const clk = virtualClock();
    const fo = await Effect.runPromise(
      makeFailoverProvider([failProvider('a'), failProvider('b')], {
        healthCheckIntervalMs: 60_000,
        now: clk.now,
      }),
    );
    await expect(Effect.runPromise(fo.generate(makeRequest()))).rejects.toThrow();
    // 即使经过 interval, 仍全部失败
    clk.advance(120_000);
    await expect(Effect.runPromise(fo.generate(makeRequest()))).rejects.toThrow();
  });

  it('恢复后再次失败可重新切换', async () => {
    const clk = virtualClock();
    let primaryCalls = 0;
    const primary: LLMProviderService = makeProviderDescription({
      id: 'primary',
      stream: () =>
        Stream.fromIterable<LLMEvent>([
          { _tag: 'TextDelta', text: 'primary' },
          { _tag: 'Done', stopReason: 'stop' },
        ]),
      generate: () => {
        primaryCalls++;
        // 第 1、3 次失败, 第 2、4 次成功
        if (primaryCalls === 1 || primaryCalls === 3) {
          return Effect.fail(new ProviderError({ message: 'primary down' }));
        }
        return Effect.succeed([
          { _tag: 'TextDelta', text: 'primary' },
          { _tag: 'Done', stopReason: 'stop' },
        ] as ReadonlyArray<LLMEvent>);
      },
      formatToolResult: () => ({}),
      formatAssistantMessage: () => ({}),
    });
    const backup = okProvider('backup', 'backup-ok');

    const fo = await Effect.runPromise(
      makeFailoverProvider([primary, backup], {
        healthCheckIntervalMs: 60_000,
        now: clk.now,
      }),
    );

    // 第1次: primary 失败 → backup
    const r1 = await Effect.runPromise(fo.generate(makeRequest()));
    expect((r1[0] as { text: string }).text).toBe('backup-ok');

    // 经过 interval, primary 恢复 → 第2次 primary 成功
    clk.advance(61_000);
    const r2 = await Effect.runPromise(fo.generate(makeRequest()));
    expect((r2[0] as { text: string }).text).toBe('primary');

    // 再次 primary 失败 → backup (第3次失败)
    const r3 = await Effect.runPromise(fo.generate(makeRequest()));
    expect((r3[0] as { text: string }).text).toBe('backup-ok');
  });
});

// ============================================================================
// T4.1 (#20): resilience 消费 + Queue.dropping 背压控制
// 验证: makeFailoverProvider 消费 @codepilot/llm resilience.ts retry + rateLimit
//       + 使用 Queue.dropping 实现背压控制 (与 T3.3 事件总线协调)
// ============================================================================

describe('T4.1 (#20): resilience 消费验证', () => {
  it('启用 resilience (retry + rateLimit) 后单请求成功 (消费验证)', async () => {
    const fo = await Effect.runPromise(
      makeFailoverProvider([okProvider('a', 'hello')], {
        resilience: {
          retry: { attempts: 3, delay: 10, factor: 2, maxDelay: 100 },
          rateLimit: { count: 10, periodMs: 60_000 },
        },
      }),
    );
    const result = await Effect.runPromise(fo.generate(makeRequest()));
    expect((result[0] as { text: string }).text).toBe('hello');
  });

  it('启用 resilience 后 rateLimit count=1 不阻断单请求', async () => {
    const fo = await Effect.runPromise(
      makeFailoverProvider([okProvider('a', 'rl-ok')], {
        resilience: {
          retry: { attempts: 3, delay: 10, factor: 2, maxDelay: 100 },
          rateLimit: { count: 1, periodMs: 60_000 },
        },
      }),
    );
    const result = await Effect.runPromise(fo.generate(makeRequest()));
    expect((result[0] as { text: string }).text).toBe('rl-ok');
  });

  it('未启用 resilience 时单请求成功 (向后兼容)', async () => {
    const fo = await Effect.runPromise(makeFailoverProvider([okProvider('a', 'no-resilience')]));
    const result = await Effect.runPromise(fo.generate(makeRequest()));
    expect((result[0] as { text: string }).text).toBe('no-resilience');
  });

  it('启用 resilience 后 stream (流式) 单请求成功', async () => {
    const fo = await Effect.runPromise(
      makeFailoverProvider([okProvider('a', 'stream-ok')], {
        resilience: {
          retry: { attempts: 3, delay: 10, factor: 2, maxDelay: 100 },
          rateLimit: { count: 10, periodMs: 60_000 },
        },
      }),
    );
    const events = await Effect.runPromise(Stream.runCollect(fo.stream(makeRequest())));
    const arr = Array.from(events);
    expect((arr[0] as { text: string }).text).toBe('stream-ok');
  });
});

describe('T4.1 (#20): Queue.dropping 背压控制', () => {
  it('启用 backpressure (capacity=16) 后单请求成功 (消费验证)', async () => {
    const fo = await Effect.runPromise(
      makeFailoverProvider([okProvider('a', 'bp-ok')], {
        backpressure: { capacity: 16 },
      }),
    );
    const result = await Effect.runPromise(fo.generate(makeRequest()));
    expect((result[0] as { text: string }).text).toBe('bp-ok');
  });

  it('capacity=1 + 第一个请求 hang → 第二个请求被拒绝 (BackpressureError, Queue.dropping 满)', async () => {
    // 构造可控的 hang provider (generate 等 hangPromise resolve 才返回), 用 firstStarted flag 确保第一个请求占用了槽位
    let firstStarted = false;
    let resolveHang: () => void = () => {};
    const hangPromise = new Promise<void>((resolve) => {
      resolveHang = resolve;
    });

    const hangProvider: LLMProviderService = makeProviderDescription({
      id: 'hang',
      stream: () => Stream.never,
      generate: () =>
        Effect.gen(function* () {
          firstStarted = true;
          return yield* Effect.promise(() =>
            hangPromise.then(
              () => [{ _tag: 'Done', stopReason: 'stop' }] as ReadonlyArray<LLMEvent>,
            ),
          );
        }) as unknown as Effect.Effect<ReadonlyArray<LLMEvent>, never, never>,
      formatToolResult: () => ({}),
      formatAssistantMessage: () => ({}),
    });

    const fo = await Effect.runPromise(
      makeFailoverProvider([hangProvider], {
        backpressure: { capacity: 1 },
      }),
    );

    // 第一个请求 hang (占用 backpressure 槽位, Queue.dropping 容量=1)
    // 用 Effect.runPromise 启动 (不 await, 用 .catch 忽略), firstStarted 会在 generate 开始时设置
    const firstPromise = Effect.runPromise(
      fo.generate(makeRequest()) as unknown as Effect.Effect<unknown, never, never>,
    ).catch(() => null);

    // 等待第一个请求的 generate 被调用 (意味着 Queue.offer 已成功, 占用唯一槽位)
    for (let i = 0; i < 200 && !firstStarted; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(firstStarted).toBe(true);

    // 第二个请求应被拒绝 (Queue.dropping 满, offer 返回 false → BackpressureError)
    try {
      await Effect.runPromise(
        fo.generate(makeRequest()) as unknown as Effect.Effect<unknown, never, never>,
      );
      // 不应该到达这里
      expect('__UNREACHABLE__').toBe('应该被 BackpressureError 拒绝');
    } catch (err) {
      // Effect.runPromise 拒绝时包装为 FiberFailure。
      // T4.1 (#20): 实现将 BackpressureError 映射为 FailoverError (message="背压拒绝: ...")
      // 以匹配 LLMProviderService.generate 签名 (Effect<..., LLMError, ...>)，见 failover.ts mapError。
      const errStr = String(err);
      expect(errStr).toContain('背压拒绝');
      expect(errStr).toContain('FailoverError');
    } finally {
      // 清理: 释放 hang 的 promise, 让第一个请求完成
      resolveHang();
      await firstPromise;
    }
  });

  it('capacity=1 + 串行两个快请求 → 都成功 (Queue.dropping 槽位释放)', async () => {
    const fo = await Effect.runPromise(
      makeFailoverProvider([okProvider('a', 'fast')], {
        backpressure: { capacity: 1 },
      }),
    );
    // 第一个请求完成 (Effect.ensuring 释放槽位, Queue.take 移除元素)
    const r1 = await Effect.runPromise(fo.generate(makeRequest()));
    expect((r1[0] as { text: string }).text).toBe('fast');
    // 第二个请求 (槽位已释放, Queue.dropping 可 offer)
    const r2 = await Effect.runPromise(fo.generate(makeRequest()));
    expect((r2[0] as { text: string }).text).toBe('fast');
  });

  it('resilience + backpressure 同时启用 → 单请求成功 (韧性链: backpressure → rateLimit → retry → provider)', async () => {
    const fo = await Effect.runPromise(
      makeFailoverProvider([okProvider('a', 'both-ok')], {
        resilience: {
          retry: { attempts: 3, delay: 10, factor: 2, maxDelay: 100 },
          rateLimit: { count: 10, periodMs: 60_000 },
        },
        backpressure: { capacity: 16 },
      }),
    );
    const result = await Effect.runPromise(fo.generate(makeRequest()));
    expect((result[0] as { text: string }).text).toBe('both-ok');
  });
});

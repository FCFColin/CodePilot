import { describe, it, expect } from 'bun:test';
import { Clock, Console, Context, Effect, Layer } from 'effect';

import { runTest, makeCapturingConsole, makeFixedClock } from '../test-effect';
import { testEffect, testEffectShared, it as defaultIt } from '../test-effect-factory';
import { awaitWithTimeout, pollWithTimeout, withTmpdir, createTmpFile } from '../test-utils';
import { recordedTests, hasCassette, loadCassette, type Cassette } from '../recorded-tests';

// ============================================================================
// 测试用的示例 Service
// ============================================================================

class TestService extends Context.Tag('TestService')<
  TestService,
  { readonly getValue: () => Effect.Effect<string, never, never> }
>() {}

const TestServiceLive = Layer.succeed(TestService, {
  getValue: () => Effect.succeed('hello-from-service'),
});

// ============================================================================
// testEffect 工厂
// ============================================================================

describe('testEffect factory', () => {
  const it = testEffect(TestServiceLive);

  it.effect('在虚拟时钟下运行 Effect 并访问 TestService', () =>
    Effect.gen(function* () {
      const svc = yield* TestService;
      const value = yield* svc.getValue();
      expect(value).toBe('hello-from-service');
    }),
  );

  it.live('在真实时钟下运行 Effect 并访问 TestService', () =>
    Effect.gen(function* () {
      const svc = yield* TestService;
      const value = yield* svc.getValue();
      expect(value).toBe('hello-from-service');
    }),
  );
});

describe('默认 it 实例（无额外 Layer）', () => {
  defaultIt.effect('运行简单 Effect', () =>
    Effect.gen(function* () {
      yield* Console.log('test message');
      const time = yield* Clock.currentTimeMillis;
      // 虚拟时钟固定在 0
      expect(time).toBe(0);
    }),
  );
});

// ============================================================================
// testEffectShared
// ============================================================================

describe('testEffectShared', () => {
  const it = testEffectShared(TestServiceLive);

  it.effect('通过共享 memoMap 访问 TestService', () =>
    Effect.gen(function* () {
      const svc = yield* TestService;
      const value = yield* svc.getValue();
      expect(value).toBe('hello-from-service');
    }),
  );
});

// ============================================================================
// test-utils
// ============================================================================

describe('awaitWithTimeout', () => {
  it('未超时时返回值', async () => {
    const result = await Effect.runPromise(
      awaitWithTimeout(Effect.succeed(42), '超时', '1 second'),
    );
    expect(result).toBe(42);
  });

  it('超时时以指定消息失败', async () => {
    const slowEffect = Effect.sleep('5 seconds').pipe(Effect.as('done'));
    await expect(
      Effect.runPromise(awaitWithTimeout(slowEffect, '操作超时', '50 millis')),
    ).rejects.toThrow('操作超时');
  });
});

describe('pollWithTimeout', () => {
  it('立即就绪时返回值', async () => {
    const result = await Effect.runPromise(
      pollWithTimeout(Effect.succeed('ready' as string | undefined), '未就绪', '1 second'),
    );
    expect(result).toBe('ready');
  });

  it('轮询后就绪时返回值', async () => {
    let count = 0;
    const result = await Effect.runPromise(
      pollWithTimeout(
        Effect.sync(() => {
          count++;
          return count >= 3 ? ('ready' as string | undefined) : undefined;
        }),
        '轮询超时',
        '1 second',
      ),
    );
    expect(result).toBe('ready');
    expect(count).toBeGreaterThanOrEqual(3);
  });

  it('超时时以指定消息失败', async () => {
    await expect(
      Effect.runPromise(
        pollWithTimeout(
          Effect.succeed(undefined as string | undefined),
          '永远未就绪',
          '100 millis',
        ),
      ),
    ).rejects.toThrow('永远未就绪');
  });
});

describe('withTmpdir', () => {
  it('创建临时目录并清理', async () => {
    let createdDir = '';
    const result = await Effect.runPromise(
      withTmpdir((dir) =>
        Effect.gen(function* () {
          createdDir = dir;
          const fs = yield* Effect.tryPromise({
            try: async () => {
              const f = await import('node:fs/promises');
              await f.writeFile(`${dir}/test.txt`, 'content');
              return true;
            },
            catch: () => false,
          });
          return { dir, written: fs };
        }),
      ),
    );
    expect(result.written).toBe(true);
    expect(result.dir).toContain('codepilot-test-');

    // 验证目录已被清理
    const fs = await import('node:fs/promises');
    const exists = await fs
      .access(createdDir)
      .then(() => true)
      .catch(() => false);
    expect(exists).toBe(false);
  });

  it('支持自定义前缀', async () => {
    const result = await Effect.runPromise(
      withTmpdir(
        (dir) =>
          Effect.gen(function* () {
            return dir;
          }),
        { prefix: 'custom-prefix-' },
      ),
    );
    expect(result).toContain('custom-prefix-');
  });
});

describe('createTmpFile', () => {
  it('创建临时文件并写入内容', async () => {
    const handle = await Effect.runPromise(createTmpFile('{"key":"value"}', '.json'));
    expect(handle.path).toMatch(/\.json$/);

    const fs = await import('node:fs/promises');
    const content = await fs.readFile(handle.path, 'utf-8');
    expect(content).toBe('{"key":"value"}');

    await Effect.runPromise(handle.cleanup);

    const exists = await fs
      .access(handle.path)
      .then(() => true)
      .catch(() => false);
    expect(exists).toBe(false);
  });
});

// ============================================================================
// recordedTests
// ============================================================================

describe('recordedTests', () => {
  const recorded = recordedTests({
    prefix: 'test-skeleton',
    requires: ['FAKE_API_KEY'],
  });

  recorded.effect('骨架 effect 测试（无 cassette 时跳过）', () =>
    Effect.gen(function* () {
      yield* Console.log('recorded test body');
    }),
  );

  recorded.live('骨架 live 测试', () =>
    Effect.gen(function* () {
      yield* Console.log('recorded live test body');
    }),
  );

  it('hasCassette 对不存在的 cassette 返回 false', () => {
    const exists = hasCassette('nonexistent-cassette-xyz');
    expect(exists).toBe(false);
  });

  it('loadCassette 对不存在的文件返回 null', async () => {
    const data = await loadCassette('nonexistent-cassette-xyz');
    expect(data).toBeNull();
  });

  it('Cassette 接口类型正确', () => {
    const cassette: Cassette = {
      metadata: { provider: 'openai' },
      interactions: [
        {
          request: { method: 'GET', url: 'https://example.com' },
          response: { status: 200, body: 'ok' },
        },
      ],
    };
    expect(cassette.interactions.length).toBe(1);
    expect(cassette.interactions[0].request.method).toBe('GET');
  });
});

// ============================================================================
// runTest（原有基础设施仍正常）
// ============================================================================

describe('runTest（原有）', () => {
  it('捕获 Console 输出', async () => {
    const { logs } = await runTest(Console.log('hello'));
    expect(logs[0].text).toBe('hello');
  });
});

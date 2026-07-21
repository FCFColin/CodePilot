import { Clock, Console, Effect, Layer, Ref } from 'effect';

/**
 * 测试辅助：Effect TestClock + 捕获式 Console 工厂。
 *
 * ADR-028 (测试基础设施迁移 pytest→bun:test) 下的 Effect 测试运行时辅助。
 * 由于 effect@3.21.4 未提供 TestConsole（仅 TestClock/TestConfig/TestSized），
 * 本模块自实现捕获式 Console，配合 TestClock 与可选固定时间，提供：
 *
 * - `runTest(effect)`：运行 Effect，提供捕获式 Console + 固定 Clock，返回
 *   `{ value, logs }`
 * - `TestLayer`：可组合的 Layer，提供捕获式 Console（用于 bun:test 中需要
 *   持久上下文的场景）
 * - `makeCapturingConsole()`：构造捕获式 Console 实例
 *
 * 设计参考：Python `testing/vcr.py` 中 VCRManager.log_request 的请求日志
 * 思路；TS 中改为对 Console 输出的捕获，便于断言 UI 行为。
 */

// ---------------------------------------------------------------------------
// 捕获式 Console
// ---------------------------------------------------------------------------

/** 捕获到的 Console 输出行。 */
export interface CapturedLog {
  readonly level: 'log' | 'info' | 'warn' | 'error' | 'debug' | 'trace';
  readonly text: string;
}

/** 捕获式 Console 句柄：包含 Console 实现和读取接口。 */
export interface CapturingConsole {
  readonly console: Console.Console;
  /** 读取已捕获的行（按 level 过滤可选）。 */
  readonly getLines: Effect.Effect<ReadonlyArray<CapturedLog>>;
  /** 读取已捕获的纯文本行（按时间顺序，level 标注前缀）。 */
  readonly getTextLines: Effect.Effect<ReadonlyArray<string>>;
  /** 清空已捕获的行。 */
  readonly clear: Effect.Effect<void>;
}

const formatArg = (a: unknown): string => {
  if (typeof a === 'string') return a;
  if (a instanceof Error) return a.message;
  try {
    return JSON.stringify(a);
  } catch {
    return String(a);
  }
};

const formatArgs = (args: ReadonlyArray<unknown>): string => args.map(formatArg).join(' ');

/**
 * 构造捕获式 Console 实例。所有 log/info/warn/error/debug/trace 调用都被
 * 记录到内部 Ref，可由 getLines 读取。其他方法（assert/clear/count/group/
 * table/time*）为 no-op。
 */
export const makeCapturingConsole = Effect.gen(function* () {
  const linesRef = yield* Ref.make<ReadonlyArray<CapturedLog>>([]);

  const capture =
    (level: CapturedLog['level']) =>
    (...args: ReadonlyArray<unknown>): Effect.Effect<void> =>
      Ref.update(linesRef, (lines) => [...lines, { level, text: formatArgs(args) } as CapturedLog]);

  const console: Console.Console = {
    [Console.TypeId]: Console.TypeId,
    assert: (condition, ...args) =>
      condition ? Effect.void : capture('error')('Assertion failed:', ...args),
    clear: Ref.update(linesRef, () => []),
    count: () => Effect.void,
    countReset: () => Effect.void,
    debug: capture('debug'),
    dir: () => Effect.void,
    dirxml: capture('debug'),
    error: capture('error'),
    group: () => Effect.void,
    groupEnd: Effect.void,
    info: capture('info'),
    log: capture('log'),
    table: () => Effect.void,
    time: () => Effect.void,
    timeEnd: () => Effect.void,
    timeLog: () => Effect.void,
    trace: capture('trace'),
    warn: capture('warn'),
    unsafe: {
      assert: () => {},
      clear: () => {},
      count: () => {},
      countReset: () => {},
      debug: () => {},
      dir: () => {},
      dirxml: () => {},
      error: () => {},
      group: () => {},
      groupCollapsed: () => {},
      groupEnd: () => {},
      info: () => {},
      log: () => {},
      table: () => {},
      time: () => {},
      timeEnd: () => {},
      timeLog: () => {},
      trace: () => {},
      warn: () => {},
    },
  };

  const getLines: Effect.Effect<ReadonlyArray<CapturedLog>> = Ref.get(linesRef);
  const getTextLines: Effect.Effect<ReadonlyArray<string>> = Effect.gen(function* () {
    const lines = yield* Ref.get(linesRef);
    return lines.map((l) => `[${l.level}] ${l.text}`);
  });
  const clear: Effect.Effect<void> = Ref.update(linesRef, () => []);

  return { console, getLines, getTextLines, clear } satisfies CapturingConsole;
});

// ---------------------------------------------------------------------------
// 固定 Clock
// ---------------------------------------------------------------------------

/**
 * 构造固定时间 Clock（毫秒）。所有 currentTimeMillis/currentTimeNanos 返回
 * 固定值，sleep 立即返回。
 */
export const makeFixedClock = (timeMillis: number = 0): Clock.Clock => {
  const nanos = BigInt(timeMillis) * 1_000_000n;
  return {
    [Clock.ClockTypeId]: Clock.ClockTypeId,
    currentTimeMillis: Effect.succeed(timeMillis),
    currentTimeNanos: Effect.succeed(nanos),
    sleep: () => Effect.void,
    unsafe: {
      currentTimeMillis: () => timeMillis,
      currentTimeNanos: () => nanos,
    },
  } as unknown as Clock.Clock;
};

// ---------------------------------------------------------------------------
// TestLayer：捕获式 Console + 固定 Clock
// ---------------------------------------------------------------------------

/**
 * TestLayer — 提供捕获式 Console 与固定 Clock。
 *
 * 用法：
 * ```ts
 * const program = Console.log("hello")
 * const { value, logs } = await runTest(program)
 * ```
 *
 * 由于 Console.setConsole 返回 `Layer<never>`（覆盖默认服务），需通过
 * Effect.provideService 显式注入到测试 Effect。
 */
export interface TestServices {
  readonly console: Console.Console;
  readonly clock: Clock.Clock;
}

/**
 * 运行测试 Effect，提供捕获式 Console + 固定 Clock。
 *
 * 返回：
 * - `value`: Effect 成功值（失败时抛出原 Error）
 * - `logs`: 捕获的 Console 输出（CapturedLog 数组）
 * - `textLines`: 捕获的纯文本行（带 level 前缀）
 *
 * @param effect 待测 Effect（需 Console 或 Clock 服务）
 * @param opts.timeMillis 固定 Clock 时间（毫秒），默认 0
 */
export async function runTest<A, E>(
  effect: Effect.Effect<A, E, Console.Console | Clock.Clock>,
  opts: { readonly timeMillis?: number } = {},
): Promise<{
  readonly value: A;
  readonly logs: ReadonlyArray<CapturedLog>;
  readonly textLines: ReadonlyArray<string>;
}> {
  const handler = await Effect.runPromise(
    Effect.gen(function* () {
      const cc = yield* makeCapturingConsole;
      const clock = makeFixedClock(opts.timeMillis ?? 0);
      // Console & Clock 是 Effect 的 default services（DefaultServices），
      // 不能用 Effect.provideService 覆盖（default service 优先于 context）。
      // 必须用 Console.withConsole / Effect.withClock 这些专用 override 函数。
      // 注：withConsole/withClock 在运行时覆盖 default service，但 TypeScript
      // 不会从 R 中移除 Console/Clock，因此将 effect cast 为 R=never。
      const value = yield* Console.withConsole(
        Effect.withClock(effect as unknown as Effect.Effect<A, E, never>, clock),
        cc.console,
      );
      const logs = yield* cc.getLines;
      const textLines = yield* cc.getTextLines;
      return { value, logs, textLines };
    }),
  );
  return handler;
}

/**
 * 运行测试 Effect 并断言失败。返回失败值与捕获的日志。
 */
export async function runTestExpectFailure<A, E>(
  effect: Effect.Effect<A, E, Console.Console | Clock.Clock>,
  opts: { readonly timeMillis?: number } = {},
): Promise<{
  readonly error: E;
  readonly logs: ReadonlyArray<CapturedLog>;
  readonly textLines: ReadonlyArray<string>;
}> {
  try {
    const result = await runTest(
      Effect.either(effect) as Effect.Effect<
        { readonly _tag: 'Right'; readonly right: A } | { readonly _tag: 'Left'; readonly left: E },
        never,
        Console.Console | Clock.Clock
      >,
      opts,
    );
    if (result.value._tag === 'Left') {
      return {
        error: (result.value as { readonly _tag: 'Left'; readonly left: E }).left,
        logs: result.logs,
        textLines: result.textLines,
      };
    }
    throw new Error('Expected effect to fail, but it succeeded');
  } catch (e) {
    throw e;
  }
}

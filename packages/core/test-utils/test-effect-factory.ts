import { test, type TestOptions } from 'bun:test';
import { Cause, Console, Effect, Exit, Layer } from 'effect';
import * as Scope from 'effect/Scope';
import { makeCapturingConsole, makeFixedClock } from './test-effect';

/**
 * testEffect 工厂 — bun:test 与 Effect 测试运行时集成（ADR-028）。
 *
 * 迁移自 CodePilot `packages/core/test/lib/effect.ts` 与
 * `packages/codepilot/test/lib/effect.ts`，适配本项目 effect@3.21.4：
 *
 * - effect@3.21.4 未提供 `effect/testing/TestConsole` 与 `effect/testing/TestClock`，
 *   改用本项目自建的 `makeCapturingConsole` + `makeFixedClock`
 *   （通过 `Console.withConsole` / `Effect.withClock` 在 Effect 级别覆盖默认服务）
 * - `testEffect(layer)` 返回 `{ effect, live }` 测试 API：
 *   - `it.effect(name, effect)` — 虚拟 Clock + 捕获式 Console
 *   - `it.live(name, effect)` — 真实 Clock + 捕获式 Console
 * - `testEffectShared(layer)` — 共享 memoMap，跨测试缓存 Layer
 *
 * 设计参考：
 * - CodePilot `packages/core/test/lib/effect.ts`
 * - CodePilot `packages/codepilot/test/lib/effect.ts`
 */

// ---------------------------------------------------------------------------
// 类型定义
// ---------------------------------------------------------------------------

type Body<A, E, R> = Effect.Effect<A, E, R> | (() => Effect.Effect<A, E, R>);

const body = <A, E, R>(value: Body<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.suspend(() => (typeof value === 'function' ? value() : value));

interface RunConfig<R, E> {
  /** 额外 Layer（可选） */
  readonly layer?: Layer.Layer<R, E>;
  /** 使用虚拟 Clock（true）或真实 Clock（false） */
  readonly useTestClock?: boolean;
}

/** 测试 API：effect（虚拟时钟）+ live（真实时钟） */
export interface TestApi<R, E> {
  /** 虚拟 Clock + 捕获式 Console 测试 */
  readonly effect: <A, E2>(
    name: string,
    value: Body<A, E2, R | Scope.Scope>,
    opts?: number | TestOptions,
  ) => void;
  /** 真实 Clock + 捕获式 Console 测试 */
  readonly live: <A, E2>(
    name: string,
    value: Body<A, E2, R | Scope.Scope>,
    opts?: number | TestOptions,
  ) => void;
}

// ---------------------------------------------------------------------------
// 运行器：isolated（每次构建新 Layer）
// ---------------------------------------------------------------------------

const isolatedRun = <A, E, R, E2>(
  value: Body<A, E, R | Scope.Scope>,
  config: RunConfig<R, E2>,
): Promise<A> =>
  Effect.gen(function* () {
    const cc = yield* makeCapturingConsole;
    const useTestClock = config.useTestClock ?? true;
    const clock = useTestClock ? makeFixedClock(0) : null;

    // 构建 program：body → scoped → provide layer
    let program = body(value).pipe(Effect.scoped) as Effect.Effect<A, E, never>;
    if (config.layer) {
      program = program.pipe(Effect.provide(config.layer)) as typeof program;
    }

    // Console & Clock 是 default services，需用 withConsole/withClock 覆盖
    let withServices = Console.withConsole(
      program as unknown as Effect.Effect<A, E, never>,
      cc.console,
    ) as typeof program;
    if (clock) {
      withServices = Effect.withClock(
        withServices as unknown as Effect.Effect<A, E, never>,
        clock,
      ) as typeof program;
    }

    const exit = yield* withServices.pipe(Effect.exit);
    if (Exit.isFailure(exit)) {
      for (const err of Cause.prettyErrors(exit.cause)) {
        yield* Effect.logError(err);
      }
    }
    return yield* exit;
  }).pipe(Effect.runPromise) as Promise<A>;

// ---------------------------------------------------------------------------
// 运行器：shared（共享 memoMap，跨测试缓存 Layer）
// ---------------------------------------------------------------------------

/**
 * 模块级共享 MemoMap（进程内单例）。
 *
 * 通过 `Layer.makeMemoMap` 创建（effect@3.21.4 的 API；
 * CodePilot 使用 `Layer.makeMemoMapUnsafe()`，本项目需 `Effect.runSync`）。
 *
 * 用于 `testEffectShared`，使多个测试共享同一个 Layer 构建结果
 * （如 Bus/Session 等有状态服务），与 Server.Default 的实例一致。
 */
const sharedMemoMap = Effect.runSync(Layer.makeMemoMap);

const sharedRun = <A, E, R, E2>(
  value: Body<A, E, R | Scope.Scope>,
  config: RunConfig<R, E2>,
): Promise<A> =>
  Effect.gen(function* () {
    if (!config.layer) {
      throw new Error('testEffectShared requires a layer');
    }

    const cc = yield* makeCapturingConsole;
    const useTestClock = config.useTestClock ?? true;
    const clock = useTestClock ? makeFixedClock(0) : null;

    // 通过共享 memoMap 构建 Layer（缓存服务实例）
    const scope = yield* Scope.make();
    const ctx = yield* Layer.buildWithMemoMap(config.layer, sharedMemoMap, scope);

    let program = body(value).pipe(Effect.scoped, Effect.provide(ctx)) as Effect.Effect<
      A,
      E,
      never
    >;

    let withServices = Console.withConsole(
      program as unknown as Effect.Effect<A, E, never>,
      cc.console,
    ) as typeof program;
    if (clock) {
      withServices = Effect.withClock(
        withServices as unknown as Effect.Effect<A, E, never>,
        clock,
      ) as typeof program;
    }

    const exit = yield* withServices.pipe(Effect.exit);
    yield* Scope.close(scope, Exit.void);

    if (Exit.isFailure(exit)) {
      for (const err of Cause.prettyErrors(exit.cause)) {
        yield* Effect.logError(err);
      }
    }
    return yield* exit;
  }).pipe(Effect.runPromise) as Promise<A>;

// ---------------------------------------------------------------------------
// test.only 守护：仅当 ALLOW_TEST_ONLY=true 时启用，否则退化为 test.skip
// ---------------------------------------------------------------------------

/**
 * 守护式 test.only —— 防止误提交 test.only 导致其他测试被跳过。
 *
 * 仅当 `process.env.ALLOW_TEST_ONLY === "true"` 时调用 `test.only`，
 * 否则退化为 `test.skip` 并在名称后追加 `[disabled testOnly]` 标记。
 */
const guardedTestOnly = <A, E2>(
  name: string,
  runner: () => Promise<A>,
  opts?: number | TestOptions,
): void => {
  if (process.env.ALLOW_TEST_ONLY === 'true') {
    test.only(name, runner, opts);
  } else {
    test.skip(`${name} [disabled testOnly]`, runner, opts);
  }
};

// ---------------------------------------------------------------------------
// 工厂：make
// ---------------------------------------------------------------------------

const make = <R, E>(
  testLayer: Layer.Layer<R, E> | undefined,
  liveLayer: Layer.Layer<R, E> | undefined,
  runner: typeof isolatedRun = isolatedRun,
): TestApi<R, E> => {
  const effect = <A, E2>(
    name: string,
    value: Body<A, E2, R | Scope.Scope>,
    opts?: number | TestOptions,
  ) => test(name, () => runner(value, { layer: testLayer, useTestClock: true }), opts);

  effect.only = <A, E2>(
    name: string,
    value: Body<A, E2, R | Scope.Scope>,
    opts?: number | TestOptions,
  ) => guardedTestOnly(name, () => runner(value, { layer: testLayer, useTestClock: true }), opts);

  effect.skip = <A, E2>(
    name: string,
    value: Body<A, E2, R | Scope.Scope>,
    opts?: number | TestOptions,
  ) => test.skip(name, () => runner(value, { layer: testLayer, useTestClock: true }), opts);

  const live = <A, E2>(
    name: string,
    value: Body<A, E2, R | Scope.Scope>,
    opts?: number | TestOptions,
  ) => test(name, () => runner(value, { layer: liveLayer, useTestClock: false }), opts);

  live.only = <A, E2>(
    name: string,
    value: Body<A, E2, R | Scope.Scope>,
    opts?: number | TestOptions,
  ) => guardedTestOnly(name, () => runner(value, { layer: liveLayer, useTestClock: false }), opts);

  live.skip = <A, E2>(
    name: string,
    value: Body<A, E2, R | Scope.Scope>,
    opts?: number | TestOptions,
  ) => test.skip(name, () => runner(value, { layer: liveLayer, useTestClock: false }), opts);

  return { effect, live };
};

// ---------------------------------------------------------------------------
// 默认实例（无额外 Layer）
// ---------------------------------------------------------------------------

/** 默认测试 API（无额外 Layer，仅 TestClock + 捕获式 Console） */
export const it = make<never, never>(undefined, undefined);

// ---------------------------------------------------------------------------
// 工厂：testEffect / testEffectShared
// ---------------------------------------------------------------------------

/**
 * testEffect 工厂 — 创建带额外 Layer 的测试 API。
 *
 * 用法：
 * ```ts
 * const it = testEffect(Layer.mergeAll(MyService.defaultLayer))
 *
 * describe("my service", () => {
 *   it.effect("does the thing", () =>
 *     Effect.gen(function* () {
 *       const svc = yield* MyService
 *       const out = yield* svc.run()
 *       expect(out).toEqual("ok")
 *     }),
 *   )
 * })
 * ```
 *
 * @param layer 额外提供的 Layer（合并到 TestClock + 捕获式 Console 之上）
 */
export const testEffect = <R, E>(layer: Layer.Layer<R, E>): TestApi<R, E> => make(layer, layer);

/**
 * testEffectShared 工厂 — 使用共享 memoMap 的测试 API。
 *
 * 与 `testEffect` 的区别：Layer 通过进程级共享 memoMap 构建，
 * 使多个测试共享同一个服务实例（如 Bus/Session）。
 * 用于需要 pub/sub 身份一致性的测试（与 Server.Default 实例相同）。
 *
 * 注意：大多数测试应使用 `testEffect`，仅在需要跨测试共享有状态服务时使用。
 *
 * @param layer 额外提供的 Layer（通过共享 memoMap 构建）
 */
export const testEffectShared = <R, E>(layer: Layer.Layer<R, E>): TestApi<R, E> =>
  make(layer, layer, sharedRun);

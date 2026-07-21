import { Duration, Effect } from 'effect';
import * as nodeFs from 'node:fs/promises';
import * as nodeOs from 'node:os';
import * as nodePath from 'node:path';
import { randomUUID } from 'node:crypto';

/**
 * 测试工具函数（ADR-028 测试基础设施）。
 *
 * 迁移自 CodePilot `test/lib/effect.ts` 中 `awaitWithTimeout` / `pollWithTimeout`，
 * 并新增 `withTmpdir` / `createTmpFile` 用于临时文件管理。
 *
 * 设计参考：
 * - CodePilot `packages/codepilot/test/lib/effect.ts` 的 awaitWithTimeout/pollWithTimeout
 * - CodePilot `packages/codepilot/test/fixture/fixture.ts` 的 tmpdir 模式
 */

// ---------------------------------------------------------------------------
// 超时工具
// ---------------------------------------------------------------------------

/**
 * 为 Effect 添加超时，超时后以指定消息失败。
 *
 * 用法：
 * ```ts
 * const result = yield* awaitWithTimeout(longRunningEffect, "操作超时", "5 seconds")
 * ```
 *
 * @param self 待超时的 Effect
 * @param message 超时错误消息
 * @param duration 超时时长（Duration.Input，默认 2 秒）
 */
export const awaitWithTimeout = <A, E, R>(
  self: Effect.Effect<A, E, R>,
  message: string,
  duration: Duration.DurationInput = '2 seconds',
): Effect.Effect<A, E | Error, R> =>
  self.pipe(
    Effect.timeoutFail({
      duration,
      onTimeout: () => new Error(message),
    }),
  );

/**
 * 轮询 Effect 直到返回非 undefined 值或超时。
 *
 * 用于等待异步状态就绪（替代 `Effect.sleep(N)` 竞态 hack）。
 * 每 20ms 轮询一次，超时后以指定消息失败。
 *
 * 用法：
 * ```ts
 * const ready = yield* pollWithTimeout(
 *   Effect.gen(function* () {
 *     const s = yield* getStatus(sessionID)
 *     return s.type === "ready" ? s : undefined
 *   }),
 *   "session 未就绪",
 *   "10 seconds",
 * )
 * ```
 *
 * @param self 返回 `A | undefined` 的 Effect（undefined 表示未就绪）
 * @param message 超时错误消息
 * @param duration 超时时长（默认 5 秒）
 */
export const pollWithTimeout = <A, E, R>(
  self: Effect.Effect<A | undefined, E, R>,
  message: string,
  duration: Duration.DurationInput = '5 seconds',
): Effect.Effect<A, E | Error, R> =>
  Effect.gen(function* () {
    while (true) {
      const result = yield* self;
      if (result !== undefined) return result;
      yield* Effect.sleep('20 millis');
    }
  }).pipe(
    Effect.timeoutFail({
      duration,
      onTimeout: () => new Error(message),
    }),
  );

// ---------------------------------------------------------------------------
// 临时目录/文件管理
// ---------------------------------------------------------------------------

/** 临时目录选项 */
export interface TmpdirOptions {
  /** 目录名前缀（默认 "codepilot-test-"） */
  readonly prefix?: string;
  /** 初始化函数（在目录创建后执行） */
  readonly init?: (dir: string) => Effect.Effect<unknown, never, never>;
}

/**
 * 创建临时目录，在其中运行 Effect，完成后自动清理。
 *
 * 用法：
 * ```ts
 * const result = yield* withTmpdir(function* (dir) {
 *   yield* Effect.tryPromise(() => fs.writeFile(nodePath.join(dir, "test.txt"), "data"))
 *   return dir
 * })
 * ```
 *
 * @param effect 接收目录路径的 Effect 工厂
 * @param opts 临时目录选项
 */
export const withTmpdir = <A, E, R>(
  effect: (dir: string) => Effect.Effect<A, E, R>,
  opts: TmpdirOptions = {},
): Effect.Effect<A, E | Error, R> =>
  Effect.gen(function* () {
    const prefix = opts.prefix ?? 'codepilot-test-';
    const dir = nodePath.join(nodeOs.tmpdir(), `${prefix}${randomUUID()}`);

    yield* Effect.tryPromise({
      try: async () => {
        await nodeFs.mkdir(dir, { recursive: true });
      },
      catch: (e) => new Error(`创建临时目录失败: ${String(e)}`),
    });

    if (opts.init) {
      yield* opts.init(dir);
    }

    try {
      return yield* effect(dir);
    } finally {
      yield* Effect.tryPromise({
        try: async () => {
          await nodeFs.rm(dir, { recursive: true, force: true }).catch(() => {});
        },
        catch: () => new Error('cleanup failed'),
      }).pipe(Effect.catchAll(() => Effect.succeed(undefined)));
    }
  });

/** 临时文件句柄 */
export interface TmpFileHandle {
  /** 临时文件绝对路径 */
  readonly path: string;
  /** 清理函数（删除临时文件） */
  readonly cleanup: Effect.Effect<void>;
}

/**
 * 创建临时文件并写入内容，返回路径与清理函数。
 *
 * 用法：
 * ```ts
 * const file = yield* createTmpFile(JSON.stringify({ key: "value" }), ".json")
 * try {
 *   const config = yield* loadConfig({ configPath: file.path })
 *   expect(config.provider).toBe("deepseek")
 * } finally {
 *   yield* file.cleanup
 * }
 * ```
 *
 * @param content 文件内容
 * @param ext 文件扩展名（如 ".json"，默认 ".txt"）
 */
export const createTmpFile = (
  content: string,
  ext: string = '.txt',
): Effect.Effect<TmpFileHandle, Error, never> =>
  Effect.gen(function* () {
    const tmpDir = nodeOs.tmpdir();
    const path = nodePath.join(tmpDir, `cp-test-${randomUUID()}${ext}`);

    yield* Effect.tryPromise({
      try: async () => {
        await nodeFs.writeFile(path, content, 'utf-8');
      },
      catch: (e) => new Error(`创建临时文件失败: ${String(e)}`),
    });

    const cleanup = Effect.tryPromise({
      try: async () => {
        await nodeFs.unlink(path).catch(() => {});
      },
      catch: () => new Error('cleanup failed'),
    }).pipe(Effect.catchAll(() => Effect.succeed(undefined)));

    return { path, cleanup } satisfies TmpFileHandle;
  });

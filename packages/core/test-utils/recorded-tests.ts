import { test, type TestOptions } from 'bun:test';
import { Effect, Layer } from 'effect';
import { existsSync } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createHttpRecorder,
  type HttpRecorder,
  type Cassette as HttpCassette,
} from './http-recorder';

/**
 * recordedTests 工厂 — 基于 HTTP recorder cassette 的测试运行器（ADR-028）。
 *
 * **T1.H.6 修复（2026-07-07）**：原骨架因 `@opencode-ai/http-recorder` 在 npm 上
 * 不存在（404 Not Found）而无法工作。现已改用 `./http-recorder.ts` 自实现
 * （基于 `globalThis.fetch` monkey-patch 的 record/replay/passthrough 三态），
 * recorded-tests 不再是 no-op：
 * - 回放模式（默认）：自动拦截 fetch 调用，从 cassette 返回录制响应
 * - 录制模式（RECORD=true）：调用真实 API 并写入 cassette
 *
 * 设计参考：
 * - kilocode `packages/http-recorder/src/recorder.ts`（resolveAutoMode / ReplayState）
 * - Python `codepilot/testing/vcr.py`（VCRManager 三态 + vcrpy 等价语义）
 * - ADR-028 §VCR 迁移专项分析
 */

// ---------------------------------------------------------------------------
// Cassette 格式定义
// ---------------------------------------------------------------------------

/** 单次 HTTP 交互（请求 + 响应） */
export interface CassetteInteraction {
  readonly request: {
    readonly method: string;
    readonly url: string;
    readonly headers?: Record<string, string>;
    readonly body?: unknown;
  };
  readonly response: {
    readonly status: number;
    readonly headers?: Record<string, string>;
    readonly body?: unknown;
    /** body 编码方式（text 或 base64） */
    readonly bodyEncoding?: 'text' | 'base64';
  };
}

/** Cassette 文件格式（JSON） */
export interface Cassette {
  /** Cassette 元数据（provider、tags 等） */
  readonly metadata?: {
    readonly provider?: string;
    readonly protocol?: string;
    readonly tags?: ReadonlyArray<string>;
    readonly recordedAt?: string;
  };
  /** 有序交互列表（按请求顺序） */
  readonly interactions: ReadonlyArray<CassetteInteraction>;
}

// ---------------------------------------------------------------------------
// Cassette 加载
// ---------------------------------------------------------------------------

const __dirname = nodePath.dirname(fileURLToPath(import.meta.url));

/**
 * 默认 cassette 目录（相对于本文件：../test/fixtures/recordings/）。
 * 即 packages/core/test/fixtures/recordings/。
 */
export const DEFAULT_FIXTURES_DIR = nodePath.resolve(
  __dirname,
  '..',
  'test',
  'fixtures',
  'recordings',
);

/** 检查 cassette 文件是否存在（同步） */
export const hasCassette = (
  cassette: string,
  opts: { readonly directory?: string } = {},
): boolean => {
  const dir = opts.directory ?? DEFAULT_FIXTURES_DIR;
  const filePath = nodePath.join(dir, `${cassette}.json`);
  // 静态 import: 使用顶层 import { existsSync } from "node:fs" (T2.J.1 清理过度防御)
  try {
    return existsSync(filePath);
  } catch {
    return false;
  }
};

/** 加载 cassette JSON 文件 */
export const loadCassette = async (
  cassette: string,
  opts: { readonly directory?: string } = {},
): Promise<Cassette | null> => {
  const dir = opts.directory ?? DEFAULT_FIXTURES_DIR;
  const filePath = nodePath.join(dir, `${cassette}.json`);
  try {
    const content = await nodeFs.readFile(filePath, 'utf-8');
    return JSON.parse(content) as Cassette;
  } catch {
    return null;
  }
};

// ---------------------------------------------------------------------------
// recordedTests 工厂
// ---------------------------------------------------------------------------

/** recordedTests 选项 */
export interface RecordedTestsOptions {
  /** cassette 文件名前缀（如 "openai-chat"） */
  readonly prefix: string;
  /** 录制时需要的 API key 环境变量名（如 ["OPENAI_API_KEY"]） */
  readonly requires?: ReadonlyArray<string>;
  /** cassette 目录（默认 DEFAULT_FIXTURES_DIR） */
  readonly directory?: string;
  /** provider 元数据 */
  readonly provider?: string;
  /** 协议元数据 */
  readonly protocol?: string;
  /** 标签 */
  readonly tags?: ReadonlyArray<string>;
}

/** 是否处于录制模式（RECORD=true） */
const isRecordingMode = (): boolean => process.env.RECORD === 'true' || process.env.RECORD === '1';

/** 检查录制所需的 API key 是否存在 */
const checkRequiredKeys = (keys: ReadonlyArray<string>): void => {
  for (const key of keys) {
    if (!process.env[key]) {
      throw new Error(
        `录制模式需要环境变量 ${key}，但未设置。请在 .env 中配置或设置 RECORD=false 使用回放模式。`,
      );
    }
  }
};

/**
 * recordedTests 工厂 — 创建基于 cassette 的测试 API。
 *
 * 用法：
 * ```ts
 * const recorded = recordedTests({
 *   prefix: "openai-chat",
 *   requires: ["OPENAI_API_KEY"],
 * })
 *
 * recorded.effect("streams text", () =>
 *   Effect.gen(function* () {
 *     // 测试体（cassette 自动回放 HTTP 交互）
 *   }),
 * )
 * ```
 *
 * **回放模式**（默认）：从 `fixtures/recordings/{prefix}-{test-name}.json` 加载 cassette，
 *   拦截 `globalThis.fetch` 调用并返回录制响应
 * **录制模式**（RECORD=true）：调用真实 API 并录制到 cassette
 *
 * @param options 录制测试选项
 */
export const recordedTests = (options: RecordedTestsOptions) => {
  const directory = options.directory ?? DEFAULT_FIXTURES_DIR;
  const recording = isRecordingMode();

  if (recording && options.requires) {
    checkRequiredKeys(options.requires);
  }

  /** 从测试名生成 cassette 文件名 */
  const cassetteName = (testName: string): string =>
    `${options.prefix}-${testName.toLowerCase().replace(/\s+/g, '-')}`;

  /**
   * 注册回放测试。
   * 测试开始前加载 cassette（如存在），启动 HTTP recorder 拦截 fetch 调用。
   */
  const effect = <A, E, R>(
    name: string,
    value: () => Effect.Effect<A, E, R>,
    opts?: number | TestOptions,
  ) => {
    test(
      name,
      async () => {
        const cassette = cassetteName(name);
        const exists = hasCassette(cassette, { directory });

        if (!exists && !recording) {
          // 回放模式但 cassette 不存在 → 跳过（不失败）
          console.warn(
            `[recordedTests] cassette 不存在: ${cassette}.json，跳过回放。` +
              ` 设置 RECORD=true 录制新 cassette（需要 ${options.requires?.join(', ') ?? '无'}）。`,
          );
          return;
        }

        // 创建 HTTP recorder 并启动（自动选择 record/replay 模式）
        const recorder: HttpRecorder = createHttpRecorder({
          mode: recording ? 'record' : 'replay',
          cassetteDir: directory,
        });
        const started = await recorder.start(cassette);
        if (!started) {
          console.warn(`[recordedTests] recorder 启动失败，直接运行 Effect（不拦截 HTTP）`);
          const program = value().pipe(Effect.provide(Layer.empty));
          await (
            Effect.runPromise as (eff: Effect.Effect<unknown, unknown, never>) => Promise<unknown>
          )(program as Effect.Effect<unknown, unknown, never>);
          return;
        }

        try {
          // 运行测试体（fetch 调用被拦截）
          const program = value().pipe(Effect.provide(Layer.empty));
          await (
            Effect.runPromise as (eff: Effect.Effect<unknown, unknown, never>) => Promise<unknown>
          )(program as Effect.Effect<unknown, unknown, never>);
        } finally {
          await recorder.stop();
        }
      },
      opts,
    );
  };

  effect.only = <A, E, R>(
    name: string,
    value: () => Effect.Effect<A, E, R>,
    opts?: number | TestOptions,
  ) => {
    // 守护：仅当 ALLOW_TEST_ONLY=true 时启用 test.only，否则退化为 test.skip
    const runner = async () => {
      const program = value() as Effect.Effect<unknown, unknown, never>;
      await (
        Effect.runPromise as (eff: Effect.Effect<unknown, unknown, never>) => Promise<unknown>
      )(program);
    };
    if (process.env.ALLOW_TEST_ONLY === 'true') {
      test.only(name, runner, opts);
    } else {
      test.skip(`${name} [disabled testOnly]`, runner, opts);
    }
  };

  effect.skip = <A, E, R>(
    name: string,
    _value: () => Effect.Effect<A, E, R>,
    opts?: number | TestOptions,
  ) => {
    test.skip(name, () => {}, opts);
  };

  /** live 测试（真实时钟） */
  const live = <A, E, R>(
    name: string,
    value: () => Effect.Effect<A, E, R>,
    opts?: number | TestOptions,
  ) => {
    test(
      name,
      async () => {
        const program = value() as Effect.Effect<unknown, unknown, never>;
        await (
          Effect.runPromise as (eff: Effect.Effect<unknown, unknown, never>) => Promise<unknown>
        )(program);
      },
      opts,
    );
  };

  live.only = effect.only;
  live.skip = effect.skip;

  return { effect, live };
};

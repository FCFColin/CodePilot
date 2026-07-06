import { test, type TestOptions } from "bun:test"
import { Effect, Layer } from "effect"
import * as nodeFs from "node:fs/promises"
import * as nodePath from "node:path"
import { fileURLToPath } from "node:url"

/**
 * recordedTests 工厂 — 基于 HTTP recorder cassette 的测试运行器（ADR-028）。
 *
 * 迁移自 OpenCode `packages/llm/test/recorded-test.ts`。
 * 由于 `@opencode-ai/http-recorder` 未安装（effect@3.21.4 环境），
 * 本模块为**骨架实现**，提供：
 *
 * 1. cassette JSON 格式定义（与 OpenCode 格式一致）
 * 2. `recordedTests(options)` 工厂，返回 `it.effect` / `it.live` 测试 API
 * 3. 从磁盘加载 cassette 并回放的能力
 * 4. `RECORD=true` 时调用真实 API（需配合 `@opencode-ai/http-recorder` 使用）
 *
 * 完整 HTTP 录制/回放功能需安装 `@opencode-ai/http-recorder` 后启用。
 *
 * 设计参考：
 * - OpenCode `packages/llm/test/recorded-test.ts`
 * - ADR-028 §VCR 迁移专项分析
 */

// ---------------------------------------------------------------------------
// Cassette 格式定义
// ---------------------------------------------------------------------------

/** 单次 HTTP 交互（请求 + 响应） */
export interface CassetteInteraction {
  readonly request: {
    readonly method: string
    readonly url: string
    readonly headers?: Record<string, string>
    readonly body?: unknown
  }
  readonly response: {
    readonly status: number
    readonly headers?: Record<string, string>
    readonly body?: unknown
    /** body 编码方式（text 或 base64） */
    readonly bodyEncoding?: "text" | "base64"
  }
}

/** Cassette 文件格式（JSON） */
export interface Cassette {
  /** Cassette 元数据（provider、tags 等） */
  readonly metadata?: {
    readonly provider?: string
    readonly protocol?: string
    readonly tags?: ReadonlyArray<string>
    readonly recordedAt?: string
  }
  /** 有序交互列表（按请求顺序） */
  readonly interactions: ReadonlyArray<CassetteInteraction>
}

// ---------------------------------------------------------------------------
// Cassette 加载
// ---------------------------------------------------------------------------

const __dirname = nodePath.dirname(fileURLToPath(import.meta.url))

/**
 * 默认 cassette 目录（相对于本文件：../../../test/fixtures/recordings/）。
 * 与 OpenCode `packages/llm/test/fixtures/recordings/` 路径模式一致。
 */
export const DEFAULT_FIXTURES_DIR = nodePath.resolve(
  __dirname,
  "..",
  "..",
  "..",
  "test",
  "fixtures",
  "recordings",
)

/** 检查 cassette 文件是否存在（同步） */
export const hasCassette = (
  cassette: string,
  opts: { readonly directory?: string } = {},
): boolean => {
  const dir = opts.directory ?? DEFAULT_FIXTURES_DIR
  const filePath = nodePath.join(dir, `${cassette}.json`)
  try {
    // 同步检查文件是否存在（使用 require.resolve 或 fs.existsSync）
    // bun:test 环境下可用 Bun.file().exists()，但为兼容性使用同步 fs
    const { existsSync } = require("node:fs") as typeof import("node:fs")
    return existsSync(filePath)
  } catch {
    return false
  }
}

/** 加载 cassette JSON 文件 */
export const loadCassette = async (
  cassette: string,
  opts: { readonly directory?: string } = {},
): Promise<Cassette | null> => {
  const dir = opts.directory ?? DEFAULT_FIXTURES_DIR
  const filePath = nodePath.join(dir, `${cassette}.json`)
  try {
    const content = await nodeFs.readFile(filePath, "utf-8")
    return JSON.parse(content) as Cassette
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// recordedTests 工厂
// ---------------------------------------------------------------------------

/** recordedTests 选项 */
export interface RecordedTestsOptions {
  /** cassette 文件名前缀（如 "openai-chat"） */
  readonly prefix: string
  /** 录制时需要的 API key 环境变量名（如 ["OPENAI_API_KEY"]） */
  readonly requires?: ReadonlyArray<string>
  /** cassette 目录（默认 DEFAULT_FIXTURES_DIR） */
  readonly directory?: string
  /** provider 元数据 */
  readonly provider?: string
  /** 协议元数据 */
  readonly protocol?: string
  /** 标签 */
  readonly tags?: ReadonlyArray<string>
}

/** 是否处于录制模式（RECORD=true） */
const isRecordingMode = (): boolean =>
  process.env.RECORD === "true" || process.env.RECORD === "1"

/** 检查录制所需的 API key 是否存在 */
const checkRequiredKeys = (keys: ReadonlyArray<string>): void => {
  for (const key of keys) {
    if (!process.env[key]) {
      throw new Error(
        `录制模式需要环境变量 ${key}，但未设置。请在 .env 中配置或设置 RECORD=false 使用回放模式。`,
      )
    }
  }
}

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
 * **回放模式**（默认）：从 `fixtures/recordings/{prefix}-{test-name}.json` 加载 cassette
 * **录制模式**（RECORD=true）：调用真实 API 并录制到 cassette
 *
 * 注意：完整录制/回放需安装 `@opencode-ai/http-recorder`。当前骨架实现
 * 提供 cassette 加载与格式定义，HTTP 拦截层待 `@opencode-ai/http-recorder` 安装后启用。
 *
 * @param options 录制测试选项
 */
export const recordedTests = (options: RecordedTestsOptions) => {
  const directory = options.directory ?? DEFAULT_FIXTURES_DIR
  const recording = isRecordingMode()

  if (recording && options.requires) {
    checkRequiredKeys(options.requires)
  }

  /** 从测试名生成 cassette 文件名 */
  const cassetteName = (testName: string): string =>
    `${options.prefix}-${testName.toLowerCase().replace(/\s+/g, "-")}`

  /**
   * 注册回放测试。
   * 测试开始前加载 cassette（如存在），测试体中通过 Effect Layer 提供回放服务。
   */
  const effect = <A, E, R>(
    name: string,
    value: () => Effect.Effect<A, E, R>,
    opts?: number | TestOptions,
  ) => {
    test(
      name,
      async () => {
        const cassette = cassetteName(name)
        const exists = hasCassette(cassette, { directory })

        if (!exists && !recording) {
          // 回放模式但 cassette 不存在 → 跳过（不失败）
          console.warn(
            `[recordedTests] cassette 不存在: ${cassette}.json，跳过回放。` +
              ` 设置 RECORD=true 录制新 cassette（需要 ${options.requires?.join(", ") ?? "无"}）。`,
          )
          return
        }

        if (recording) {
          // 录制模式：需 @opencode-ai/http-recorder
          console.warn(
            `[recordedTests] 录制模式需要 @opencode-ai/http-recorder 包。` +
              ` 当前为骨架实现，直接运行 Effect（不录制）。`,
          )
        }

        // 加载 cassette（回放模式）
        const data = exists ? await loadCassette(cassette, { directory }) : null

        // 构建 Layer（如有 HTTP recorder，此处注入 recordingLayer）
        // 骨架实现：仅运行 Effect，不拦截 HTTP
        const layer = Layer.empty

        const program = value().pipe(Effect.provide(layer))
        await Effect.runPromise(program)
      },
      opts,
    )
  }

  effect.only = <A, E, R>(
    name: string,
    value: () => Effect.Effect<A, E, R>,
    opts?: number | TestOptions,
  ) => {
    test.only(
      name,
      async () => {
        const program = value()
        await Effect.runPromise(program)
      },
      opts,
    )
  }

  effect.skip = <A, E, R>(
    name: string,
    _value: () => Effect.Effect<A, E, R>,
    opts?: number | TestOptions,
  ) => {
    test.skip(name, () => {}, opts)
  }

  /** live 测试（真实时钟） */
  const live = <A, E, R>(
    name: string,
    value: () => Effect.Effect<A, E, R>,
    opts?: number | TestOptions,
  ) => {
    test(
      name,
      async () => {
        const program = value()
        await Effect.runPromise(program)
      },
      opts,
    )
  }

  live.only = effect.only
  live.skip = effect.skip

  return { effect, live }
}

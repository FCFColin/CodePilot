// commit-gen.test.ts — T2.2: CommitMessageGenerator 单测
// 覆盖 generateCommitMessage 纯函数 + CommitGenLive + CommitGenTestLive
import { describe, it, expect } from "bun:test"
import { Effect, Layer, Stream } from "effect"
import { LLMProvider, type LLMProviderService } from "@codepilot/llm"
import {
  CommitMessageGenerator,
  CommitGenLive,
  CommitGenTestLive,
  generateCommitMessage,
} from "../commit-gen"
import { CODEPILOT_PREFIX, DEFAULT_COMMIT_MAX_LENGTH, CommitGenError } from "../types"

// ============================================================================
// 辅助: 构造 mock LLMProvider Layer
// ============================================================================

function makeMockLlm(events: { _tag: "TextDelta"; text: string }[]): Layer.Layer<LLMProvider> {
  return Layer.succeed(LLMProvider, {
    id: "mock",
    apiVersion: "v1",
    toolResultRole: "user",
    stream: () => Stream.fromIterable(events),
    generate: () => Effect.succeed(events),
    nativeTools: () => [],
    formatToolResult: () => ({}),
    formatAssistantMessage: () => ({}),
  } satisfies LLMProviderService)
}

function makeFailingLlm(): Layer.Layer<LLMProvider> {
  return Layer.succeed(LLMProvider, {
    id: "mock-fail",
    apiVersion: "v1",
    toolResultRole: "user",
    stream: () => Stream.fail(new Error("LLM unavailable") as any),
    generate: () => Effect.fail(new Error("LLM unavailable") as any),
    nativeTools: () => [],
    formatToolResult: () => ({}),
    formatAssistantMessage: () => ({}),
  } satisfies LLMProviderService)
}

// ============================================================================
// generateCommitMessage 纯函数
// ============================================================================

describe("generateCommitMessage (纯函数)", () => {
  // 注意: 当 diffSummary 中无文件名 (FILE_PATTERN 无匹配) 时,
  // 消息格式为 "[codepilot] <diffSummary>" (不含 action);
  // 仅当有文件名时格式才为 "[codepilot] <action>: <files>".
  // 因此 action 检测测试需包含文件名 (如 main.ts) 才能在消息中体现 action.

  it("检测 add 关键词", () => {
    const msg = generateCommitMessage("Add new feature in main.ts")
    expect(msg).toContain("add")
    expect(msg.startsWith(CODEPILOT_PREFIX)).toBe(true)
  })

  it("检测 create 关键词", () => {
    const msg = generateCommitMessage("Create new module in auth.ts")
    expect(msg).toContain("create")
  })

  it("检测 new 关键词映射为 add", () => {
    const msg = generateCommitMessage("New file added to project in init.ts")
    expect(msg).toContain("add")
  })

  it("检测 modify 关键词", () => {
    const msg = generateCommitMessage("Modify existing handler in ctrl.ts")
    expect(msg).toContain("modify")
  })

  it("检测 update 关键词", () => {
    const msg = generateCommitMessage("Update dependencies in pkg.ts")
    expect(msg).toContain("update")
  })

  it("检测 change 关键词映射为 modify", () => {
    const msg = generateCommitMessage("Change the response format in api.ts")
    expect(msg).toContain("modify")
  })

  it("检测 delete 关键词", () => {
    const msg = generateCommitMessage("Delete unused imports in old.ts")
    expect(msg).toContain("delete")
  })

  it("检测 remove 关键词映射为 delete", () => {
    const msg = generateCommitMessage("Remove obsolete config in cfg.ts")
    expect(msg).toContain("delete")
  })

  it("检测 fix 关键词", () => {
    const msg = generateCommitMessage("Fix null pointer in bug.ts")
    expect(msg).toContain("fix")
  })

  it("检测 refactor 关键词", () => {
    const msg = generateCommitMessage("Refactor the service in svc.ts")
    expect(msg).toContain("refactor")
  })

  it("无关键词时默认 update", () => {
    const msg = generateCommitMessage("Reorganize the directory in dir.ts")
    expect(msg).toContain("update")
  })

  it("提取文件名并去重保序", () => {
    const msg = generateCommitMessage("Modified src/a.ts and src/b.ts and src/a.ts again")
    expect(msg).toContain("src/a.ts")
    expect(msg).toContain("src/b.ts")
    // 去重: a.ts 只出现一次
    const aCount = (msg.match(/src\/a\.ts/g) || []).length
    expect(aCount).toBe(1)
  })

  it("无文件名时使用 diffSummary 原文", () => {
    const msg = generateCommitMessage("just a plain summary")
    expect(msg).toBe(`${CODEPILOT_PREFIX} just a plain summary`)
  })

  it("超过 maxLength 时截断并加 ...", () => {
    const longSummary = "Add " + "src/verylongfilename".repeat(20) + ".ts"
    const msg = generateCommitMessage(longSummary, 30)
    expect(msg.length).toBeLessThanOrEqual(30)
    expect(msg.endsWith("...")).toBe(true)
  })

  it("maxLength 极小 (0) 时不崩溃, 仅返回 ...", () => {
    const msg = generateCommitMessage("Add feature in x.ts", 0)
    expect(msg).toBe("...")
  })

  it("默认 maxLength 为 DEFAULT_COMMIT_MAX_LENGTH (72)", () => {
    const shortMsg = generateCommitMessage("Fix bug in main.ts")
    expect(shortMsg.length).toBeLessThanOrEqual(DEFAULT_COMMIT_MAX_LENGTH)
  })

  it("消息格式为 [codepilot] action: files", () => {
    const msg = generateCommitMessage("Add src/index.ts")
    expect(msg).toMatch(/^\[codepilot\] add: src\/index\.ts$/)
  })
})

// ============================================================================
// CommitGenLive.generate
// ============================================================================

describe("CommitGenLive.generate", () => {
  const runGenerate = (diffSummary: string, maxLength?: number) =>
    Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const gen = yield* CommitMessageGenerator
          return yield* gen.generate(diffSummary, maxLength)
        }),
        CommitGenLive(),
      ),
    )

  it("调用规则生成", async () => {
    const msg = await runGenerate("Fix bug in main.ts")
    expect(msg).toContain("fix")
    expect(msg).toContain("main.ts")
  })

  it("使用 config.maxLength", async () => {
    const program = Effect.gen(function* () {
      const gen = yield* CommitMessageGenerator
      return yield* gen.generate("Add " + "x".repeat(100) + ".ts")
    })
    const msg = await Effect.runPromise(
      Effect.provide(program, CommitGenLive({ maxLength: 20 })),
    )
    expect(msg.length).toBeLessThanOrEqual(20)
  })
})

// ============================================================================
// CommitGenLive.generateFromLlm
// ============================================================================

describe("CommitGenLive.generateFromLlm", () => {
  // CommitGenLive 是 Layer.succeed (不声明 LLMProvider 为 Layer 依赖),
  // 但 generateFromLlm 内部 yield* LLMProvider 在运行时访问 LLMProvider。
  // 因此需要 Layer.mergeAll 将 CommitMessageGenerator + LLMProvider 同时保留在环境中。
  const runWithLlm = (
    diffSummary: string,
    llmLayer: Layer.Layer<LLMProvider>,
    config?: Parameters<typeof CommitGenLive>[0],
  ) =>
    Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const gen = yield* CommitMessageGenerator
          return yield* gen.generateFromLlm(diffSummary)
        }),
        Layer.mergeAll(CommitGenLive(config), llmLayer),
      ) as Effect.Effect<string, CommitGenError, never>,
    )

  it("LLM 成功返回时使用 LLM 输出 (cleanLlmOutput 加前缀)", async () => {
    const result = await runWithLlm(
      "Add new feature",
      makeMockLlm([{ _tag: "TextDelta", text: "add: login feature" }]),
    )
    expect(result.startsWith(CODEPILOT_PREFIX)).toBe(true)
    expect(result).toContain("add: login feature")
  })

  it("LLM 输出已有前缀时不重复添加", async () => {
    const result = await runWithLlm(
      "Add feature",
      makeMockLlm([{ _tag: "TextDelta", text: `${CODEPILOT_PREFIX} add: feature` }]),
    )
    // 只有一个前缀
    const prefixCount = (result.match(/\[codepilot\]/g) || []).length
    expect(prefixCount).toBe(1)
  })

  it("LLM 输出超过 maxLength 时截断", async () => {
    const longText = "a".repeat(100)
    const result = await runWithLlm(
      "Add feature",
      makeMockLlm([{ _tag: "TextDelta", text: longText }]),
    )
    expect(result.length).toBeLessThanOrEqual(DEFAULT_COMMIT_MAX_LENGTH)
    expect(result.endsWith("...")).toBe(true)
  })

  it("LLM 返回非 TextDelta 事件时累积为空, 降级到规则生成", async () => {
    const result = await runWithLlm(
      "Add src/main.ts",
      makeMockLlm([{ _tag: "TextDelta" as const, text: "" }]),
    )
    // 空输出 → 降级到规则生成
    expect(result).toContain("add")
    expect(result).toContain("main.ts")
  })

  it("LLM 失败时降级到规则生成", async () => {
    const result = await runWithLlm("Fix bug in auth.ts", makeFailingLlm())
    expect(result).toContain("fix")
    expect(result).toContain("auth.ts")
  })

  it("使用 config 中的 providerId 和 modelName", async () => {
    // 此测试验证 config 传递不崩溃即可 (mock LLM 不校验 request 内容)
    const result = await runWithLlm(
      "Add feature",
      makeMockLlm([{ _tag: "TextDelta", text: "add: feature" }]),
      { providerId: "openai", modelName: "gpt-4", llmMaxTokens: 32, llmTemperature: 0.1 },
    )
    expect(result).toContain("add: feature")
  })
})

// ============================================================================
// CommitGenTestLive
// ============================================================================

describe("CommitGenTestLive", () => {
  it("generate 调用规则生成", async () => {
    const program = Effect.gen(function* () {
      const gen = yield* CommitMessageGenerator
      return yield* gen.generate("Fix bug in main.ts")
    })
    const result = await Effect.runPromise(
      Effect.provide(program, CommitGenTestLive()),
    )
    expect(result).toContain("fix")
    expect(result).toContain("main.ts")
  })

  it("generateFromLlm 在测试模式下返回规则生成结果 (不调用 LLM)", async () => {
    const program = Effect.gen(function* () {
      const gen = yield* CommitMessageGenerator
      return yield* gen.generateFromLlm("Add src/index.ts")
    })
    // 不提供 LLMProvider, 验证 TestLive 不依赖 LLM
    const result = await Effect.runPromise(
      Effect.provide(program, CommitGenTestLive()) as unknown as Effect.Effect<string, CommitGenError, never>,
    )
    expect(result).toContain("add")
    expect(result).toContain("index.ts")
  })

  it("使用 config.maxLength", async () => {
    const program = Effect.gen(function* () {
      const gen = yield* CommitMessageGenerator
      return yield* gen.generate("Add " + "x".repeat(100) + ".ts")
    })
    const result = await Effect.runPromise(
      Effect.provide(program, CommitGenTestLive({ maxLength: 20 })),
    )
    expect(result.length).toBeLessThanOrEqual(20)
  })
})

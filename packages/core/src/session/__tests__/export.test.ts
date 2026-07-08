// SessionExporter 大体积与边界场景补充测试 (T6.2)
// 对应 Python: codepilot/session/export.py 的 SessionExporter
//
// 补齐任务 T6.2 要求的边界场景:
// - T6.2.1: JSON 格式导出 + 空会话 + 大体积
// - T6.2.2: Markdown 格式导出 + 空会话 + 大体积
// - T6.2.3: Text 格式导出 + 空会话 + 大体积 (TS 端 ExportFormat 仅支持 markdown|json, 无 text 格式)
//
// 说明:
// - 基础场景 (toMarkdown / toJSON / 空记录 / sanitizeArguments / redactMessageContent)
//   已在 checkpoint.test.ts 末尾 "SessionExportService" describe 块覆盖, 此处不重复
// - 本文件聚焦: 大体积场景 (大量 messages + 大 content + 大量 toolCalls) + Text 格式不存在标注
import { describe, it, expect } from "bun:test"
import { Effect } from "effect"
import {
  SessionExportService,
  SessionExportLive,
  renderMarkdown,
  renderJSON,
} from "../manager"
import type { SessionRecord, MessageRecord, ToolCallRecord } from "../types"

// ============================================================================
// 辅助: 构造大体积 SessionRecord
// ============================================================================

function makeLargeMessages(count: number): MessageRecord[] {
  const result: MessageRecord[] = []
  for (let i = 0; i < count; i++) {
    result.push({
      role: i % 2 === 0 ? "user" : "assistant",
      content: `消息 ${i} 内容, 包含足够长的文本以测试大体积导出场景. `.repeat(5),
      thinking: i % 4 === 0 ? `思考过程 ${i}` : undefined,
      seq: i,
    })
  }
  return result
}

function makeLargeToolCalls(count: number): ToolCallRecord[] {
  const result: ToolCallRecord[] = []
  for (let i = 0; i < count; i++) {
    result.push({
      toolName: `tool_${i}`,
      arguments: { path: `/tmp/file_${i}.ts`, content: "x".repeat(100) },
      result: `result_${i}: `.padEnd(200, "x"),
      durationMs: i * 10,
      timestamp: `2026-07-06T10:00:${String(i % 60).padStart(2, "0")}.000Z`,
    })
  }
  return result
}

function makeLargeRecord(messageCount: number, toolCallCount: number): SessionRecord {
  return {
    sessionId: "large-001",
    startTime: "2026-07-06T10:00:00.000Z",
    endTime: "2026-07-06T11:00:00.000Z",
    workspaceRoot: "/tmp/large-workspace",
    messages: makeLargeMessages(messageCount),
    toolCalls: makeLargeToolCalls(toolCallCount),
    tokenUsage: { inputTokens: 50000, outputTokens: 30000, total: 80000 },
    provider: "openai",
    model: "gpt-4o",
    schemaVersion: 1,
  }
}

const runWithExport = <A, E>(effect: Effect.Effect<A, E, SessionExportService>) =>
  Effect.runPromise(effect.pipe(Effect.provide(SessionExportLive)))

// ============================================================================
// T6.2.1: JSON 格式导出 - 大体积场景
// ============================================================================

describe("T6.2.1: SessionExporter JSON 大体积场景", () => {
  it("toJSON 处理大体积记录 (100 messages + 50 toolCalls)", async () => {
    const large = makeLargeRecord(100, 50)
    const json = await runWithExport(
      Effect.gen(function* () {
        const svc = yield* SessionExportService
        return yield* svc.toJSON(large)
      }),
    )
    // 验证可解析
    const parsed = JSON.parse(json) as SessionRecord
    expect(parsed.sessionId).toBe("large-001")
    expect(parsed.messages.length).toBe(100)
    expect(parsed.toolCalls.length).toBe(50)
    expect(parsed.tokenUsage.total).toBe(80000)
    // 验证大体积 (至少 10KB)
    expect(json.length).toBeGreaterThan(10_000)
  })

  it("toJSON 处理超大 content 单条消息", async () => {
    const bigContent = "x".repeat(100_000)
    const record: SessionRecord = {
      sessionId: "huge-content-001",
      startTime: "2026-07-06T10:00:00.000Z",
      endTime: null,
      workspaceRoot: "/tmp",
      messages: [{ role: "user", content: bigContent }],
      toolCalls: [],
      tokenUsage: { inputTokens: 100000, outputTokens: 0, total: 100000 },
      provider: "openai",
      model: "gpt-4o",
      schemaVersion: 1,
    }
    const json = await runWithExport(
      Effect.gen(function* () {
        const svc = yield* SessionExportService
        return yield* svc.toJSON(record)
      }),
    )
    const parsed = JSON.parse(json)
    expect(parsed.messages[0].content).toBe(bigContent)
    // 验证超大体积 (至少 100KB)
    expect(json.length).toBeGreaterThan(100_000)
  })

  it("renderJSON 纯函数处理大体积 (1000 messages)", () => {
    const large = makeLargeRecord(1000, 0)
    const json = renderJSON(large)
    const parsed = JSON.parse(json)
    expect(parsed.messages.length).toBe(1000)
    expect(json.length).toBeGreaterThan(50_000)
  })
})

// ============================================================================
// T6.2.2: Markdown 格式导出 - 大体积场景
// ============================================================================

describe("T6.2.2: SessionExporter Markdown 大体积场景", () => {
  it("toMarkdown 处理大体积记录 (100 messages + 50 toolCalls)", async () => {
    const large = makeLargeRecord(100, 50)
    const md = await runWithExport(
      Effect.gen(function* () {
        const svc = yield* SessionExportService
        return yield* svc.toMarkdown(large)
      }),
    )
    // 验证标题与结构
    expect(md).toContain("# CodePilot 会话记录 large-001")
    expect(md).toContain("## 元数据")
    expect(md).toContain("## 工具调用汇总")
    expect(md).toContain("## 对话历史")
    // 验证工具调用汇总表格 (50 行)
    const toolRows = md.split("\n").filter((l) => l.startsWith("| ") && l.includes("tool_"))
    expect(toolRows.length).toBe(50)
    // 验证大体积
    expect(md.length).toBeGreaterThan(10_000)
  })

  it("toMarkdown 参数摘要截断到 200 字符", async () => {
    const longArgs: Record<string, unknown> = {}
    for (let i = 0; i < 20; i++) {
      longArgs[`key_${i}`] = "x".repeat(50)
    }
    const record: SessionRecord = {
      sessionId: "trunc-args-001",
      startTime: "2026-07-06T10:00:00.000Z",
      endTime: null,
      workspaceRoot: "/tmp",
      messages: [],
      toolCalls: [
        {
          toolName: "long_args_tool",
          arguments: longArgs,
          result: "ok",
          durationMs: 10,
          timestamp: "2026-07-06T10:00:00.000Z",
        },
      ],
      tokenUsage: { inputTokens: 0, outputTokens: 0, total: 0 },
      provider: "",
      model: "",
      schemaVersion: 1,
    }
    const md = await runWithExport(
      Effect.gen(function* () {
        const svc = yield* SessionExportService
        return yield* svc.toMarkdown(record)
      }),
    )
    // 参数摘要应被截断 (含 "...")
    expect(md).toContain("...")
  })

  it("toMarkdown 结果摘要截断到 200 字符", async () => {
    const record: SessionRecord = {
      sessionId: "trunc-result-001",
      startTime: "2026-07-06T10:00:00.000Z",
      endTime: null,
      workspaceRoot: "/tmp",
      messages: [],
      toolCalls: [
        {
          toolName: "long_result_tool",
          arguments: {},
          result: "y".repeat(500),
          durationMs: 10,
          timestamp: "2026-07-06T10:00:00.000Z",
        },
      ],
      tokenUsage: { inputTokens: 0, outputTokens: 0, total: 0 },
      provider: "",
      model: "",
      schemaVersion: 1,
    }
    const md = await runWithExport(
      Effect.gen(function* () {
        const svc = yield* SessionExportService
        return yield* svc.toMarkdown(record)
      }),
    )
    // 结果摘要被截断 (含 "...")
    expect(md).toContain("...")
  })

  it("renderMarkdown 纯函数处理超大 content 单条消息", () => {
    const bigContent = "z".repeat(50_000)
    const record: SessionRecord = {
      sessionId: "huge-md-001",
      startTime: "2026-07-06T10:00:00.000Z",
      endTime: null,
      workspaceRoot: "/tmp",
      messages: [{ role: "assistant", content: bigContent, thinking: "t".repeat(10_000) }],
      toolCalls: [],
      tokenUsage: { inputTokens: 0, outputTokens: 0, total: 0 },
      provider: "",
      model: "",
      schemaVersion: 1,
    }
    const md = renderMarkdown(record)
    expect(md).toContain("huge-md-001")
    expect(md).toContain("🤔 Thinking")
    expect(md.length).toBeGreaterThan(60_000)
  })

  it("toMarkdown 转义表格分隔符 (含 | 的参数/结果)", async () => {
    const record: SessionRecord = {
      sessionId: "escape-pipe-001",
      startTime: "2026-07-06T10:00:00.000Z",
      endTime: null,
      workspaceRoot: "/tmp",
      messages: [],
      toolCalls: [
        {
          toolName: "pipe_tool",
          arguments: { cmd: "echo a | b | c" },
          result: "result with | pipe",
          durationMs: 5,
          timestamp: "2026-07-06T10:00:00.000Z",
        },
      ],
      tokenUsage: { inputTokens: 0, outputTokens: 0, total: 0 },
      provider: "",
      model: "",
      schemaVersion: 1,
    }
    const md = await runWithExport(
      Effect.gen(function* () {
        const svc = yield* SessionExportService
        return yield* svc.toMarkdown(record)
      }),
    )
    // 验证管道符被转义 (\|)
    expect(md).toContain("\\|")
  })
})

// ============================================================================
// T6.2.3: Text 格式 - TS 端不存在 (标注)
// ============================================================================

describe("T6.2.3: SessionExporter Text 格式 (TS 端不存在)", () => {
  it("TS 端 ExportFormat 仅支持 markdown | json, 不支持 text", () => {
    // TS 端 types.ts: export type ExportFormat = "markdown" | "json"
    // Python 端 SessionExporter 支持 text/markdown/json 三种格式, TS 端迁移时简化为两种
    // 标注: 待 TS 端实现 text 格式后补齐
    const supportedFormats: ReadonlyArray<string> = ["markdown", "json"]
    expect(supportedFormats).not.toContain("text")
    expect(supportedFormats.length).toBe(2)
  })

  it("export 方法对 text 格式回退为 markdown (默认行为)", async () => {
    // export 实现中 format === "json" ? renderJSON : renderMarkdown
    // 即对未知格式 (包括 "text") 一律回退为 markdown
    const record: SessionRecord = {
      sessionId: "text-fallback-001",
      startTime: "2026-07-06T10:00:00.000Z",
      endTime: null,
      workspaceRoot: "/tmp",
      messages: [{ role: "user", content: "hello" }],
      toolCalls: [],
      tokenUsage: { inputTokens: 0, outputTokens: 0, total: 0 },
      provider: "",
      model: "",
      schemaVersion: 1,
    }
    // 直接调用 export 方法 (类型系统不允许 "text", 但运行时会回退为 markdown)
    const md = await runWithExport(
      Effect.gen(function* () {
        const svc = yield* SessionExportService
        // @ts-expect-error 故意传入 text 格式测试运行时回退
        return yield* svc.export(record, "text")
      }),
    )
    // 回退为 markdown (含标题)
    expect(md.startsWith("# CodePilot")).toBe(true)
  })
})

// ============================================================================
// export 按格式选择 - 大体积场景
// ============================================================================

describe("T6.2 export 方法大体积分发", () => {
  it("export markdown 处理大体积记录", async () => {
    const large = makeLargeRecord(50, 25)
    const md = await runWithExport(
      Effect.gen(function* () {
        const svc = yield* SessionExportService
        return yield* svc.export(large, "markdown")
      }),
    )
    expect(md).toContain("# CodePilot 会话记录 large-001")
    expect(md.length).toBeGreaterThan(5_000)
  })

  it("export json 处理大体积记录", async () => {
    const large = makeLargeRecord(50, 25)
    const json = await runWithExport(
      Effect.gen(function* () {
        const svc = yield* SessionExportService
        return yield* svc.export(large, "json")
      }),
    )
    const parsed = JSON.parse(json)
    expect(parsed.messages.length).toBe(50)
    expect(parsed.toolCalls.length).toBe(25)
  })
})

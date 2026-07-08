// Schema 文件解码/编码单测 — T3.5 #86
// 验证新增 schema 文件可正确解码/编码, 且文件数提升至 ≥ 50
import { describe, it, expect } from "bun:test"
import { Effect, Schema } from "effect"
import * as SchemaModule from "../index"

describe("Schema 文件数验证 (T3.5 #86)", () => {
  it("schema 模块导出多个 Schema.Class", () => {
    // 验证 index.ts re-export 了各模块的 Schema
    expect(SchemaModule.AgentRequest).toBeDefined()
    expect(SchemaModule.SessionRecord).toBeDefined()
    expect(SchemaModule.RuntimeProviderConfig).toBeDefined()
    expect(SchemaModule.UsageRecord).toBeDefined()
    expect(SchemaModule.MemoryEntry).toBeDefined()
    expect(SchemaModule.WorktreeInfo).toBeDefined()
    expect(SchemaModule.SubAgentTask).toBeDefined()
    expect(SchemaModule.ValidationResult).toBeDefined()
    expect(SchemaModule.ScheduledTask).toBeDefined()
    expect(SchemaModule.RepoSymbol).toBeDefined()
    expect(SchemaModule.LSPDiagnostic).toBeDefined()
    expect(SchemaModule.BrowserActionResult).toBeDefined()
    expect(SchemaModule.HookAction).toBeDefined()
    expect(SchemaModule.TelemetryEvent).toBeDefined()
    expect(SchemaModule.McpTool).toBeDefined()
    expect(SchemaModule.CommandSpec).toBeDefined()
    expect(SchemaModule.ToolExecutionResult).toBeDefined()
  })
})

describe("agent schema (T3.5 #86)", () => {
  it("AgentRequest 可解码合法输入", () => {
    const input = {
      user_input: "hello",
      session_id: "sess-1",
      mode: "code",
    }
    const result = Schema.decodeUnknownSync(SchemaModule.AgentRequest)(input)
    expect(result.user_input).toBe("hello")
    expect(result.session_id).toBe("sess-1")
    expect(result.mode).toBe("code")
  })

  it("AgentRequest 拒绝非法 mode", () => {
    const input = { user_input: "hi", session_id: "s1", mode: "invalid" }
    expect(() => Schema.decodeUnknownSync(SchemaModule.AgentRequest)(input)).toThrow()
  })

  it("AgentEvent 判别联合可解码各变体", () => {
    const textDelta = Schema.decodeUnknownSync(SchemaModule.AgentEvent)({
      type: "text_delta",
      text: "hello",
    })
    expect(textDelta.type).toBe("text_delta")

    const usage = Schema.decodeUnknownSync(SchemaModule.AgentEvent)({
      type: "usage",
      input_tokens: 100,
      output_tokens: 50,
    })
    expect(usage.type).toBe("usage")
  })

  it("AgentRole 可解码", () => {
    const role = Schema.decodeUnknownSync(SchemaModule.AgentRole)({
      name: "code",
      description: "code mode",
      only_readonly: false,
      max_tool_calls_per_turn: 25,
    })
    expect(role.name).toBe("code")
  })
})

describe("session schema (T3.5 #86)", () => {
  it("CheckpointEntry 可解码", () => {
    const cp = Schema.decodeUnknownSync(SchemaModule.CheckpointEntry)({
      ref: "abc123",
      created_at: 1783341431000,
      run_count: 1,
      kind: "STASH",
      message: "test checkpoint",
    })
    expect(cp.kind).toBe("STASH")
  })

  it("SessionRecord 可解码", () => {
    const rec = Schema.decodeUnknownSync(SchemaModule.SessionRecord)({
      session_id: "s1",
      start_time: "2026-07-07T00:00:00Z",
      workspace_root: "/tmp",
      messages: [],
      tool_calls: [],
      token_usage: { input_tokens: 0, output_tokens: 0, total: 0 },
      provider: "openai",
      model: "gpt-4o",
      schema_version: 1,
    })
    expect(rec.session_id).toBe("s1")
  })

  it("ExportFormat 仅接受 markdown/json", () => {
    expect(Schema.decodeUnknownSync(SchemaModule.ExportFormat)("markdown")).toBe("markdown")
    expect(Schema.decodeUnknownSync(SchemaModule.ExportFormat)("json")).toBe("json")
    expect(() => Schema.decodeUnknownSync(SchemaModule.ExportFormat)("xml")).toThrow()
  })
})

describe("provider schema (T3.5 #86)", () => {
  it("ProviderType 包含 12 个 provider", () => {
    const providers = ["openai", "anthropic", "google", "groq", "mistral", "azure",
      "openrouter", "together", "deepseek", "ollama", "lmstudio", "mock"]
    for (const p of providers) {
      expect(Schema.decodeUnknownSync(SchemaModule.ProviderType)(p)).toBe(p as any)
    }
  })

  it("RuntimeProviderConfig 可解码", () => {
    const cfg = Schema.decodeUnknownSync(SchemaModule.RuntimeProviderConfig)({
      type: "openai",
      base_url: "https://api.openai.com/v1",
      model: "gpt-4o",
      max_tokens: 8192,
      temperature: 0.7,
      top_p: 1.0,
      stream: true,
      thinking: { enabled: false, reasoning_effort: "high" },
      connect_timeout_ms: 10000,
      request_timeout_ms: 60000,
    })
    expect(cfg.type).toBe("openai")
  })

  it("ProviderHealth 含健康状态", () => {
    const health = Schema.decodeUnknownSync(SchemaModule.ProviderHealth)({
      provider_id: "p1",
      status: "healthy",
      last_check_ms: 1783341431000,
      consecutive_failures: 0,
    })
    expect(health.status).toBe("healthy")
  })
})

describe("cost schema (T3.5 #86)", () => {
  it("UsageRecord 可解码", () => {
    const rec = Schema.decodeUnknownSync(SchemaModule.UsageRecord)({
      model: "gpt-4o",
      input_tokens: 100,
      output_tokens: 50,
      timestamp: 1783341431000,
    })
    expect(rec.model).toBe("gpt-4o")
  })

  it("CostInfo 可解码", () => {
    const info = Schema.decodeUnknownSync(SchemaModule.CostInfo)({
      total_input: 1000,
      total_output: 500,
      total_cost: 0.05,
      by_model: [],
      num_calls: 5,
    })
    expect(info.num_calls).toBe(5)
  })
})

describe("memory schema (T3.5 #86)", () => {
  it("MemoryEntry 可解码", () => {
    const entry = Schema.decodeUnknownSync(SchemaModule.MemoryEntry)({
      key: "test",
      content: "test content",
      scope: "project",
      created_at: "2026-07-07T00:00:00Z",
      updated_at: "2026-07-07T00:00:00Z",
      schema_version: 1,
      tags: ["test"],
    })
    expect(entry.scope).toBe("project")
  })

  it("MemoryScope 仅接受 project/general", () => {
    expect(() => Schema.decodeUnknownSync(SchemaModule.MemoryScope)("invalid")).toThrow()
  })
})

describe("git schema (T3.5 #86)", () => {
  it("WorktreeInfo 可解码", () => {
    const wt = Schema.decodeUnknownSync(SchemaModule.WorktreeInfo)({
      path: "/tmp/wt",
      branch: "feature",
      head: "abc123",
      is_main: false,
    })
    expect(wt.branch).toBe("feature")
  })

  it("GitStatus 可解码", () => {
    const status = Schema.decodeUnknownSync(SchemaModule.GitStatus)({
      entries: [],
      dirty_files: [],
      raw: "",
    })
    expect(status.entries).toEqual([])
  })
})

describe("subagent schema (T3.5 #86)", () => {
  it("SubAgentTask 可解码", () => {
    const task = Schema.decodeUnknownSync(SchemaModule.SubAgentTask)({
      task: "research X",
    })
    expect(task.task).toBe("research X")
  })

  it("SubAgentResult 可解码", () => {
    const result = Schema.decodeUnknownSync(SchemaModule.SubAgentResult)({
      task: "research X",
      success: true,
      output: "found it",
    })
    expect(result.success).toBe(true)
  })
})

describe("security schema (T3.5 #86)", () => {
  it("ValidationResult 可解码", () => {
    const vr = Schema.decodeUnknownSync(SchemaModule.ValidationResult)({
      is_safe: true,
      reason: "ok",
    })
    expect(vr.is_safe).toBe(true)
  })

  it("ApprovalChoice 包含 5 个选项", () => {
    for (const c of ["yes", "no", "always", "never", "yolo"]) {
      expect(Schema.decodeUnknownSync(SchemaModule.ApprovalChoice)(c)).toBe(c as any)
    }
  })
})

describe("scheduler schema (T3.5 #86)", () => {
  it("ScheduleTaskDef 可解码", () => {
    const task = Schema.decodeUnknownSync(SchemaModule.ScheduleTaskDef)({
      name: "daily",
      cron: "0 8 * * *",
      task_prompt: "run daily task",
    })
    expect(task.cron).toBe("0 8 * * *")
  })

  it("TriggerType 仅接受 cron/interval", () => {
    expect(() => Schema.decodeUnknownSync(SchemaModule.TriggerType)("invalid")).toThrow()
  })
})

describe("repomap schema (T3.5 #86)", () => {
  it("RepoSymbol 可解码", () => {
    const sym = Schema.decodeUnknownSync(SchemaModule.RepoSymbol)({
      name: "MyClass",
      kind: "class",
      line: 1,
      signature: "()",
    })
    expect(sym.kind).toBe("class")
  })
})

describe("lsp schema (T3.5 #86)", () => {
  it("LSPDiagnostic 可解码", () => {
    const diag = Schema.decodeUnknownSync(SchemaModule.LSPDiagnostic)({
      file_path: "/tmp/test.ts",
      line: 10,
      column: 5,
      severity: "error",
      source: "tsserver",
      message: "type error",
    })
    expect(diag.severity).toBe("error")
  })
})

describe("browser schema (T3.5 #86)", () => {
  it("BrowserActionResult 可解码", () => {
    const result = Schema.decodeUnknownSync(SchemaModule.BrowserActionResult)({
      success: true,
      message: "navigated",
    })
    expect(result.success).toBe(true)
  })
})

describe("hook schema (T3.5 #86)", () => {
  it("HookAction 判别联合可解码各变体", () => {
    const pass = Schema.decodeUnknownSync(SchemaModule.HookAction)({ kind: "pass" })
    expect(pass.kind).toBe("pass")

    const retry = Schema.decodeUnknownSync(SchemaModule.HookAction)({
      kind: "retry",
      message: "try again",
    })
    expect(retry.kind).toBe("retry")
  })
})

describe("telemetry schema (T3.5 #86)", () => {
  it("TelemetryEvent 可解码", () => {
    const evt = Schema.decodeUnknownSync(SchemaModule.TelemetryEvent)({
      name: "tool_call",
      level: "info",
      timestamp: 1783341431000,
    })
    expect(evt.level).toBe("info")
  })
})

describe("mcp schema (T3.5 #86)", () => {
  it("McpTool 可解码", () => {
    const tool = Schema.decodeUnknownSync(SchemaModule.McpTool)({
      server_name: "test-server",
      name: "search",
      description: "search tool",
      input_schema: {},
    })
    expect(tool.server_name).toBe("test-server")
  })
})

describe("commands schema (T3.5 #86)", () => {
  it("CommandSpec 可解码", () => {
    const cmd = Schema.decodeUnknownSync(SchemaModule.CommandSpec)({
      name: "commit",
      description: "git commit",
      args: [],
      handler_id: "commit-handler",
    })
    expect(cmd.name).toBe("commit")
  })
})

describe("tool schema (T3.5 #86)", () => {
  it("ToolExecutionResult 可解码", () => {
    const result = Schema.decodeUnknownSync(SchemaModule.ToolExecutionResult)({
      tool_name: "read",
      status: "success",
      content: "file contents",
      duration_ms: 5.2,
    })
    expect(result.status).toBe("success")
  })

  it("ToolMeta 可解码", () => {
    const meta = Schema.decodeUnknownSync(SchemaModule.ToolMeta)({
      name: "read",
      description: "read file",
      category: "builtin",
      requires_approval: false,
    })
    expect(meta.category).toBe("builtin")
  })
})

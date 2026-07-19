/**
 * LSP 工具测试（Task P0-3）。
 *
 * 测试策略（CI-safe）：
 * - 不启动真实 LSP server（避免 CI 环境无 typescript-language-server 等依赖）
 * - Mock SandboxService：所有路径校验通过
 * - Mock LspManagerService：预定义 sendRequest 返回值，验证工具格式化逻辑
 * - 测试无 LspManagerService 时返回明确错误
 *
 * 覆盖：
 * - 工具定义校验（name/description/execute/isReadOnly）
 * - 输入校验（位置操作缺 line/character → ToolValidationError）
 * - 无 manager 优雅降级（"LSP server manager not available"）
 * - manager 返回 undefined（"No LSP server available"）
 * - hover/goToDefinition/findReferences/documentSymbol 格式化
 * - incomingCalls 两步请求（prepareCallHierarchy → callHierarchy/incomingCalls）
 */
import { describe, it, expect } from "bun:test"
import { Effect } from "effect"
import { SandboxService } from "@codepilot/security"
import { LspTool, execute } from "../lsp"
import { LspManagerService } from "../../lsp"
import type { ToolContext } from "@codepilot/tool"

// ============================================================================
// Mock SandboxService — 所有路径/命令都允许
// ============================================================================

const mockSandbox: typeof SandboxService.Service = {
  validatePath: () => Effect.succeed({ isSafe: true, reason: "OK" }),
  validateCommand: () => Effect.succeed({ isSafe: true, reason: "OK" }),
}

const ctx: ToolContext = {
  sessionID: "s1",
  agentID: "a1",
  messageID: "m1",
  toolCallID: "t1",
  workdir: process.cwd(),
}

// ============================================================================
// Mock LspManagerService — 预定义行为
// ============================================================================

/** 构造 mock LspManagerService，sendRequest 按 method 返回预设值。 */
function makeMockManager(
  responses: Record<string, unknown>,
  opts: { fileOpen?: boolean; openFileResult?: Effect.Effect<void, never> } = {},
): typeof LspManagerService.Service {
  return {
    startServer: () => Effect.succeed({} as never),
    sendRequest: (_filePath, method) => {
      // 返回 undefined 模拟 "无可用 server"
      if (method in responses) return Effect.succeed(responses[method])
      return Effect.succeed(undefined)
    },
    sendNotification: () => Effect.succeed(undefined),
    openFile: () => opts.openFileResult ?? Effect.succeed(undefined),
    closeFile: () => Effect.succeed(undefined),
    isFileOpen: () => Effect.succeed(opts.fileOpen ?? true), // 默认已打开，跳过文件读取
    shutdownAll: () => Effect.succeed(undefined),
  }
}

// ============================================================================
// 运行辅助
// ============================================================================

/** 无 LspManagerService 运行（仅 mock sandbox）。 */
const runNoManager = (input: unknown) =>
  Effect.runPromise(
    Effect.either(
      execute(input, ctx).pipe(Effect.provideService(SandboxService, mockSandbox)),
    ),
  )

/** 有 mock LspManagerService 运行。 */
const runWithManager = (input: unknown, manager: typeof LspManagerService.Service) =>
  Effect.runPromise(
    Effect.either(
      execute(input, ctx).pipe(
        Effect.provideService(SandboxService, mockSandbox),
        Effect.provideService(LspManagerService, manager),
      ),
    ),
  )

// ============================================================================
// 测试
// ============================================================================

describe("LspTool definition", () => {
  it("should be a valid ToolDefinition", () => {
    expect(LspTool.name).toBe("lsp")
    expect(typeof LspTool.description).toBe("string")
    expect(LspTool.description.length).toBeGreaterThan(0)
    expect(typeof LspTool.execute).toBe("function")
  })

  it("should be read-only and concurrency-safe", () => {
    expect(LspTool.isReadOnly?.({})).toBe(true)
    expect(LspTool.isConcurrencySafe?.({})).toBe(true)
    expect(LspTool.isDestructive?.({})).toBe(false)
  })

  it("should mention all 9 operations in description", () => {
    expect(LspTool.description).toMatch(/goToDefinition/)
    expect(LspTool.description).toMatch(/findReferences/)
    expect(LspTool.description).toMatch(/hover/)
    expect(LspTool.description).toMatch(/documentSymbol/)
    expect(LspTool.description).toMatch(/workspaceSymbol/)
    expect(LspTool.description).toMatch(/goToImplementation/)
    expect(LspTool.description).toMatch(/prepareCallHierarchy/)
    expect(LspTool.description).toMatch(/incomingCalls/)
    expect(LspTool.description).toMatch(/outgoingCalls/)
  })

  it("should provide activity description", () => {
    const desc = LspTool.getActivityDescription?.({ operation: "hover" })
    expect(desc).toBe("LSP hover")
  })
})

describe("LspTool.execute — input validation", () => {
  it("should fail with ToolValidationError when operation is missing", async () => {
    const either = await runNoManager({ filePath: "/tmp/test.ts" })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })

  it("should fail when position operation lacks line/character", async () => {
    const either = await runNoManager({
      operation: "goToDefinition",
      filePath: "/tmp/test.ts",
    })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
      expect(either.left.message).toMatch(/line.*character/i)
    }
  })

  it("should fail when position operation lacks character", async () => {
    const either = await runNoManager({
      operation: "hover",
      filePath: "/tmp/test.ts",
      line: 10,
    })
    expect(either._tag).toBe("Left")
    if (either._tag === "Left") {
      expect(either.left._tag).toBe("ToolValidationError")
    }
  })

  it("should not require line/character for documentSymbol", async () => {
    // documentSymbol 不需要位置，应通过验证阶段
    // （最终会因无 manager 而返回错误 result，但不是 validation error）
    const either = await runNoManager({
      operation: "documentSymbol",
      filePath: "/tmp/test.ts",
    })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.isError).toBe(true)
      expect(either.right.output).toMatch(/not available/i)
    }
  })
})

describe("LspTool.execute — no LspManagerService (graceful degradation)", () => {
  it("should return clear error when LspManagerService is not provided", async () => {
    const either = await runNoManager({
      operation: "hover",
      filePath: "/tmp/test.ts",
      line: 1,
      character: 1,
    })
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.isError).toBe(true)
      expect(either.right.output).toMatch(/LSP server manager not available/)
    }
  })
})

describe("LspTool.execute — no server available (undefined result)", () => {
  it("should return 'No LSP server available' when sendRequest returns undefined", async () => {
    const manager = makeMockManager({}) // 无预设响应 → 全部返回 undefined
    const either = await runWithManager(
      { operation: "hover", filePath: "/tmp/test.ts", line: 1, character: 1 },
      manager,
    )
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.isError).toBe(true)
      expect(either.right.output).toMatch(/No LSP server available/)
    }
  })
})

describe("LspTool.execute — hover formatting", () => {
  it("should format hover result with markup content", async () => {
    const manager = makeMockManager({
      "textDocument/hover": {
        contents: { kind: "markdown", value: "**string**: a type" },
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 6 } },
      },
    })
    const either = await runWithManager(
      { operation: "hover", filePath: "/tmp/test.ts", line: 1, character: 1 },
      manager,
    )
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.isError).toBeFalsy()
      expect(either.right.output).toMatch(/Hover info at 1:1/)
      expect(either.right.output).toMatch(/\*\*string\*\*: a type/)
    }
  })

  it("should return 'No hover information' when hover result is null", async () => {
    const manager = makeMockManager({
      "textDocument/hover": null,
    })
    const either = await runWithManager(
      { operation: "hover", filePath: "/tmp/test.ts", line: 1, character: 1 },
      manager,
    )
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toMatch(/No hover information/)
    }
  })
})

describe("LspTool.execute — goToDefinition formatting", () => {
  it("should format single definition location", async () => {
    const manager = makeMockManager({
      "textDocument/definition": {
        uri: "file:///src/foo.ts",
        range: { start: { line: 4, character: 9 }, end: { line: 4, character: 12 } },
      },
    })
    const either = await runWithManager(
      { operation: "goToDefinition", filePath: "/tmp/test.ts", line: 1, character: 1 },
      manager,
    )
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toMatch(/Defined in/)
      expect(either.right.output).toMatch(/foo\.ts:5:10/) // line 4+1, char 9+1
    }
  })

  it("should format multiple definitions", async () => {
    const manager = makeMockManager({
      "textDocument/definition": [
        { uri: "file:///src/a.ts", range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } } },
        { uri: "file:///src/b.ts", range: { start: { line: 9, character: 4 }, end: { line: 9, character: 8 } } },
      ],
    })
    const either = await runWithManager(
      { operation: "goToDefinition", filePath: "/tmp/test.ts", line: 1, character: 1 },
      manager,
    )
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toMatch(/Found 2 definitions/)
    }
  })

  it("should return 'No definition found' when result is null", async () => {
    const manager = makeMockManager({
      "textDocument/definition": null,
    })
    const either = await runWithManager(
      { operation: "goToDefinition", filePath: "/tmp/test.ts", line: 1, character: 1 },
      manager,
    )
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toMatch(/No definition found/)
    }
  })
})

describe("LspTool.execute — findReferences formatting", () => {
  it("should format references grouped by file", async () => {
    const manager = makeMockManager({
      "textDocument/references": [
        { uri: "file:///src/a.ts", range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } } },
        { uri: "file:///src/a.ts", range: { start: { line: 5, character: 2 }, end: { line: 5, character: 5 } } },
        { uri: "file:///src/b.ts", range: { start: { line: 1, character: 0 }, end: { line: 1, character: 3 } } },
      ],
    })
    const either = await runWithManager(
      { operation: "findReferences", filePath: "/tmp/test.ts", line: 1, character: 1 },
      manager,
    )
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toMatch(/Found 3 references across 2 files/)
    }
  })
})

describe("LspTool.execute — documentSymbol formatting", () => {
  it("should format hierarchical document symbols", async () => {
    const manager = makeMockManager({
      "textDocument/documentSymbol": [
        {
          name: "MyClass",
          kind: 5, // Class
          range: { start: { line: 0, character: 0 }, end: { line: 10, character: 0 } },
          selectionRange: { start: { line: 0, character: 6 }, end: { line: 0, character: 13 } },
          children: [
            {
              name: "method",
              kind: 6, // Method
              range: { start: { line: 1, character: 2 }, end: { line: 3, character: 2 } },
              selectionRange: { start: { line: 1, character: 2 }, end: { line: 1, character: 8 } },
            },
          ],
        },
      ],
    })
    const either = await runWithManager(
      { operation: "documentSymbol", filePath: "/tmp/test.ts" },
      manager,
    )
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toMatch(/Document symbols:/)
      expect(either.right.output).toMatch(/MyClass \(Class\)/)
      expect(either.right.output).toMatch(/method \(Method\)/)
    }
  })
})

describe("LspTool.execute — incomingCalls two-step request", () => {
  it("should first prepareCallHierarchy then request callHierarchy/incomingCalls", async () => {
    const manager = makeMockManager({
      "textDocument/prepareCallHierarchy": [
        {
          name: "myFunc",
          kind: 12, // Function
          uri: "file:///src/test.ts",
          range: { start: { line: 0, character: 0 }, end: { line: 5, character: 0 } },
          selectionRange: { start: { line: 0, character: 9 }, end: { line: 0, character: 15 } },
        },
      ],
      "callHierarchy/incomingCalls": [
        {
          from: {
            name: "caller",
            kind: 12,
            uri: "file:///src/caller.ts",
            range: { start: { line: 2, character: 0 }, end: { line: 4, character: 0 } },
            selectionRange: { start: { line: 2, character: 9 }, end: { line: 2, character: 15 } },
          },
          fromRanges: [{ start: { line: 3, character: 4 }, end: { line: 3, character: 10 } }],
        },
      ],
    })
    const either = await runWithManager(
      { operation: "incomingCalls", filePath: "/tmp/test.ts", line: 1, character: 1 },
      manager,
    )
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toMatch(/Found 1 incoming call/)
      expect(either.right.output).toMatch(/caller/)
    }
  })

  it("should return 'No call hierarchy item' when prepareCallHierarchy returns empty", async () => {
    const manager = makeMockManager({
      "textDocument/prepareCallHierarchy": [],
    })
    const either = await runWithManager(
      { operation: "incomingCalls", filePath: "/tmp/test.ts", line: 1, character: 1 },
      manager,
    )
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toMatch(/No call hierarchy item/)
    }
  })
})

describe("LspTool.execute — workspaceSymbol", () => {
  it("should format workspace symbols", async () => {
    const manager = makeMockManager({
      "workspace/symbol": [
        {
          name: "MyClass",
          kind: 5,
          location: { uri: "file:///src/foo.ts", range: { start: { line: 0, character: 0 }, end: { line: 0, character: 7 } } },
          containerName: "FooModule",
        },
      ],
    })
    const either = await runWithManager(
      { operation: "workspaceSymbol", filePath: "/tmp/test.ts", query: "MyClass" },
      manager,
    )
    expect(either._tag).toBe("Right")
    if (either._tag === "Right") {
      expect(either.right.output).toMatch(/MyClass/)
      expect(either.right.output).toMatch(/Class/)
    }
  })
})

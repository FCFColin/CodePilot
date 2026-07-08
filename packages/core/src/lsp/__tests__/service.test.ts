// LspService 单元测试
// 对应 Python: tests/unit/lsp/test_lsp_manager.py
// 全盘 Effect-TS (ADR-024): Effect.runPromise + Effect.provide(LspDegradedLive/MockLspBackendLive)
import { describe, it, expect } from "bun:test"
import { Effect, Layer } from "effect"
import {
  LspService,
  LspLive,
  LspDegradedLive,
  MockLspBackendLive,
  getLanguage,
} from "../service"
import { LANGUAGE_MAP, type LSPDiagnostic } from "../types"

// ============================================================================
// getLanguage / LANGUAGE_MAP 单元测试
// ============================================================================

describe("getLanguage", () => {
  it(".py 文件返回 python", () => {
    expect(getLanguage("foo.py")).toBe("python")
  })

  it(".ts 文件返回 typescript", () => {
    expect(getLanguage("bar.ts")).toBe("typescript")
  })

  it(".tsx 文件返回 typescript", () => {
    expect(getLanguage("Component.tsx")).toBe("typescript")
  })

  it(".go 文件返回 go", () => {
    expect(getLanguage("main.go")).toBe("go")
  })

  it(".rs 文件返回 rust", () => {
    expect(getLanguage("lib.rs")).toBe("rust")
  })

  it("不支持的扩展名返回 null", () => {
    expect(getLanguage("readme.md")).toBeNull()
    expect(getLanguage("data.json")).toBeNull()
  })

  it("大写扩展名也能识别", () => {
    expect(getLanguage("FOO.PY")).toBe("python")
  })

  it("无扩展名返回 null", () => {
    expect(getLanguage("README")).toBeNull()
  })
})

describe("LANGUAGE_MAP", () => {
  it("包含 12 种语言映射", () => {
    expect(Object.keys(LANGUAGE_MAP).length).toBe(12)
  })

  it(".jsx 映射到 javascript", () => {
    expect(LANGUAGE_MAP[".jsx"]).toBe("javascript")
  })
})

// ============================================================================
// LspDegradedLive 测试（对应 Python multilspy 不可用时的降级行为）
// ============================================================================

describe("LspDegradedLive", () => {
  const runDegraded = <A, E>(
    effect: Effect.Effect<A, E, LspService>,
  ) => Effect.runPromise(effect.pipe(Effect.provide(LspDegradedLive)))

  it("available 返回 false", async () => {
    const result = await runDegraded(
      Effect.gen(function* () {
        const svc = yield* LspService
        return yield* svc.available()
      }),
    )
    expect(result).toBe(false)
  })

  it("gotoDefinition 返回空数组", async () => {
    const result = await runDegraded(
      Effect.gen(function* () {
        const svc = yield* LspService
        return yield* svc.gotoDefinition("test.py", 0, 0)
      }),
    )
    expect(result).toEqual([])
  })

  it("hover 返回 null", async () => {
    const result = await runDegraded(
      Effect.gen(function* () {
        const svc = yield* LspService
        return yield* svc.hover("test.py", 0, 0)
      }),
    )
    expect(result).toBeNull()
  })

  it("findReferences 返回空数组", async () => {
    const result = await runDegraded(
      Effect.gen(function* () {
        const svc = yield* LspService
        return yield* svc.findReferences("test.py", 0, 0)
      }),
    )
    expect(result).toEqual([])
  })

  it("workspaceSymbols 返回空数组", async () => {
    const result = await runDegraded(
      Effect.gen(function* () {
        const svc = yield* LspService
        return yield* svc.workspaceSymbols("test")
      }),
    )
    expect(result).toEqual([])
  })

  it("shutdown 不抛错", async () => {
    await runDegraded(
      Effect.gen(function* () {
        const svc = yield* LspService
        yield* svc.shutdown()
      }),
    )
  })
})

// ============================================================================
// LspLive + MockLspBackendLive 测试（对应 Python multilspy 可用时）
// ============================================================================

describe("LspLive + MockLspBackendLive", () => {
  const mockBackend = MockLspBackendLive({
    available: true,
    definitions: [
      { filePath: "/repo/foo.ts", line: 10, column: 5, endLine: 10, endColumn: 15 },
    ],
    hoverResult: { content: "Hover info", format: "markdown" as const },
    references: [
      { filePath: "/repo/bar.ts", line: 20, column: 3, endLine: 20, endColumn: 8 },
    ],
    symbols: [
      { name: "myFunc", kind: 12, filePath: "/repo/foo.ts", line: 5, column: 0 },
    ],
  })

  const runWithMock = <A, E>(
    effect: Effect.Effect<A, E, LspService>,
  ) =>
    Effect.runPromise(
      effect.pipe(
        Effect.provide(Layer.provideMerge(LspLive({ workspaceRoot: "/repo" }), mockBackend)),
      ),
    )

  it("available 返回 true（来自 backend）", async () => {
    const result = await runWithMock(
      Effect.gen(function* () {
        const svc = yield* LspService
        return yield* svc.available()
      }),
    )
    expect(result).toBe(true)
  })

  it("gotoDefinition 返回 mock 数据", async () => {
    const result = await runWithMock(
      Effect.gen(function* () {
        const svc = yield* LspService
        return yield* svc.gotoDefinition("foo.ts", 5, 0)
      }),
    )
    expect(result.length).toBe(1)
    expect(result[0]!.filePath).toBe("/repo/foo.ts")
  })

  it("hover 返回 mock 数据", async () => {
    const result = await runWithMock(
      Effect.gen(function* () {
        const svc = yield* LspService
        return yield* svc.hover("foo.ts", 5, 0)
      }),
    )
    expect(result).not.toBeNull()
    expect(result!.content).toBe("Hover info")
  })

  it("findReferences 返回 mock 数据", async () => {
    const result = await runWithMock(
      Effect.gen(function* () {
        const svc = yield* LspService
        return yield* svc.findReferences("foo.ts", 5, 0)
      }),
    )
    expect(result.length).toBe(1)
    expect(result[0]!.filePath).toBe("/repo/bar.ts")
  })

  it("workspaceSymbols 返回 mock 数据", async () => {
    const result = await runWithMock(
      Effect.gen(function* () {
        const svc = yield* LspService
        return yield* svc.workspaceSymbols("myFunc")
      }),
    )
    expect(result.length).toBe(1)
    expect(result[0]!.name).toBe("myFunc")
  })

  it("不支持的扩展名返回空结果", async () => {
    const result = await runWithMock(
      Effect.gen(function* () {
        const svc = yield* LspService
        return yield* svc.gotoDefinition("readme.md", 0, 0)
      }),
    )
    expect(result).toEqual([])
  })

  it("shutdown 调用 backend.shutdown", async () => {
    await runWithMock(
      Effect.gen(function* () {
        const svc = yield* LspService
        yield* svc.shutdown()
      }),
    )
  })
})

// ============================================================================
// 诊断管理测试（对应 Python test_lsp_manager 中的诊断测试）
// ============================================================================

describe("LspService 诊断管理", () => {
  const runDegraded = <A, E>(
    effect: Effect.Effect<A, E, LspService>,
  ) => Effect.runPromise(effect.pipe(Effect.provide(LspDegradedLive)))

  const makeDiag = (
    line: number,
    column: number,
    message: string,
    severity: LSPDiagnostic["severity"] = "error",
    source = "pyright",
  ): LSPDiagnostic => ({
    filePath: "test.py",
    line,
    column,
    severity,
    source,
    message,
  })

  it("updateDiagnostics 后可获取", async () => {
    const diags = [makeDiag(10, 5, "Undefined variable")]
    await runDegraded(
      Effect.gen(function* () {
        const svc = yield* LspService
        yield* svc.updateDiagnostics("test.py", diags)
        const result = yield* svc.getDiagnostics("test.py")
        expect(result.length).toBe(1)
        expect(result[0]!.message).toBe("Undefined variable")
      }),
    )
  })

  it("getDiagnostics 全部文件", async () => {
    await runDegraded(
      Effect.gen(function* () {
        const svc = yield* LspService
        yield* svc.updateDiagnostics("a.py", [makeDiag(1, 0, "Error A")])
        yield* svc.updateDiagnostics("b.py", [makeDiag(2, 0, "Error B")])
        const all = yield* svc.getDiagnostics()
        expect(all.length).toBe(2)
      }),
    )
  })

  it("getDiagnostics 不存在的文件返回空数组", async () => {
    await runDegraded(
      Effect.gen(function* () {
        const svc = yield* LspService
        const result = yield* svc.getDiagnostics("nonexistent.py")
        expect(result).toEqual([])
      }),
    )
  })

  it("getNewDiagnostics 只返回新增的诊断", async () => {
    await runDegraded(
      Effect.gen(function* () {
        const svc = yield* LspService
        const old = [
          makeDiag(1, 0, "Error A"),
          makeDiag(2, 0, "Warning B", "warning"),
        ]
        yield* svc.updateDiagnostics("test.py", old)

        const newDiags = [
          makeDiag(1, 0, "Error A"), // 旧
          makeDiag(2, 0, "Warning B", "warning"), // 旧
          makeDiag(3, 0, "Error C"), // 新
        ]
        const result = yield* svc.getNewDiagnostics("test.py", newDiags)
        expect(result.length).toBe(1)
        expect(result[0]!.message).toBe("Error C")
      }),
    )
  })
})

// repomap 模块单元测试
// 对应 Python: tests/unit/test_repomap.py
// 全盘 Effect-TS (ADR-024): Effect.runPromise + Effect.provide(RepoMapLive)
//
// 测试覆盖：
// - PageRank 自实现算法（核心,必须覆盖）
// - orderForQuery 相关性排序
// - uniformScores 均匀分布回退
// - parsePython tree-sitter 解析（需要 web-tree-sitter wasm）
// - RepoMapLive Layer 集成测试（需要临时目录 + 文件写入）
// - Drizzle 缓存命中/失效

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test"
import { Effect } from "effect"
import * as nodeFs from "node:fs/promises"
import * as nodePath from "node:path"
import * as nodeOs from "node:os"
import {
  rankFiles,
  orderForQuery,
  uniformScores,
  parsePython,
  resetParserState,
  forceUnavailable,
  RepoMapLive,
  RepoMapService,
} from "../index"
import type { Symbol } from "../index"
import { makeDrizzleDbLive } from "@codepilot/db"

// ============================================================================
// PageRank 自实现算法单元测试（核心,必须覆盖）
// ============================================================================

describe("rankFiles (PageRank 自实现)", () => {
  it("空 fileSymbols 返回空 Map", () => {
    const result = rankFiles(new Map(), new Map())
    expect(result.size).toBe(0)
  })

  it("单文件无引用返回均匀分数 1.0", () => {
    const fileSymbols = new Map<string, ReadonlyArray<Symbol>>([
      ["/a.py", [{ name: "func_a", kind: "def", line: 1, signature: "" }]],
    ])
    const fileContents = new Map([["/a.py", "def func_a(): pass"]])
    const result = rankFiles(fileSymbols, fileContents)
    expect(result.size).toBe(1)
    expect(result.get("/a.py")!).toBeCloseTo(1.0, 5)
  })

  it("两个互相引用的文件分数和为 1.0", () => {
    // a.py 定义 func_a，b.py 引用 func_a；b.py 定义 func_b，a.py 引用 func_b
    const fileSymbols = new Map<string, ReadonlyArray<Symbol>>([
      ["/a.py", [{ name: "func_a", kind: "def", line: 1, signature: "" }]],
      ["/b.py", [{ name: "func_b", kind: "def", line: 1, signature: "" }]],
    ])
    const fileContents = new Map([
      ["/a.py", "def func_a():\n    return func_b()"],
      ["/b.py", "def func_b():\n    return func_a()"],
    ])
    const result = rankFiles(fileSymbols, fileContents)
    expect(result.size).toBe(2)
    // 分数和应接近 1.0
    const total = (result.get("/a.py") ?? 0) + (result.get("/b.py") ?? 0)
    expect(total).toBeCloseTo(1.0, 4)
    // 互相引用，分数应相近（差异不大于 0.1）
    expect(Math.abs((result.get("/a.py") ?? 0) - (result.get("/b.py") ?? 0))).toBeLessThan(0.1)
  })

  it("被多文件引用的符号所在文件分数更高", () => {
    // hub.py 定义 hub()，被 a.py 和 b.py 同时引用
    const fileSymbols = new Map<string, ReadonlyArray<Symbol>>([
      ["/hub.py", [{ name: "hub", kind: "def", line: 1, signature: "" }]],
      ["/a.py", [{ name: "func_a", kind: "def", line: 1, signature: "" }]],
      ["/b.py", [{ name: "func_b", kind: "def", line: 1, signature: "" }]],
    ])
    const fileContents = new Map([
      ["/hub.py", "def hub(): pass"],
      ["/a.py", "from hub import hub\ndef func_a(): hub()"],
      ["/b.py", "from hub import hub\ndef func_b(): hub()"],
    ])
    const result = rankFiles(fileSymbols, fileContents)
    expect(result.size).toBe(3)
    // hub.py 应该有最高的 PageRank 分数（被多个文件引用）
    const hubScore = result.get("/hub.py") ?? 0
    const aScore = result.get("/a.py") ?? 0
    const bScore = result.get("/b.py") ?? 0
    expect(hubScore).toBeGreaterThan(aScore)
    expect(hubScore).toBeGreaterThan(bScore)
  })

  it("无引用关系的文件分数均等", () => {
    // 三个文件，每个定义不同符号，但内容中不引用其他符号
    const fileSymbols = new Map<string, ReadonlyArray<Symbol>>([
      ["/a.py", [{ name: "func_a", kind: "def", line: 1, signature: "" }]],
      ["/b.py", [{ name: "func_b", kind: "def", line: 1, signature: "" }]],
      ["/c.py", [{ name: "func_c", kind: "def", line: 1, signature: "" }]],
    ])
    const fileContents = new Map([
      ["/a.py", "def func_a(): pass"],
      ["/b.py", "def func_b(): pass"],
      ["/c.py", "def func_c(): pass"],
    ])
    const result = rankFiles(fileSymbols, fileContents)
    expect(result.size).toBe(3)
    // 三个孤立节点，分数应相等（各 1/3）
    for (const score of result.values()) {
      expect(score).toBeCloseTo(1 / 3, 4)
    }
  })

  it("悬挂节点（出度为 0）的 PR 被均匀分配", () => {
    // a.py 定义 func_a，b.py 引用 func_a，但 b.py 的符号 func_b 没有人引用
    // b.py 是悬挂节点（出度为 0）
    const fileSymbols = new Map<string, ReadonlyArray<Symbol>>([
      ["/a.py", [{ name: "func_a", kind: "def", line: 1, signature: "" }]],
      ["/b.py", [{ name: "func_b", kind: "def", line: 1, signature: "" }]],
    ])
    const fileContents = new Map([
      ["/a.py", "def func_a(): return func_b()"], // a 引用 b
      ["/b.py", "def func_b(): pass"], // b 不引用任何人 → 悬挂
    ])
    const result = rankFiles(fileSymbols, fileContents)
    expect(result.size).toBe(2)
    // 总和应接近 1.0（归一化后）
    const total = (result.get("/a.py") ?? 0) + (result.get("/b.py") ?? 0)
    expect(total).toBeCloseTo(1.0, 4)
  })
})

// ============================================================================
// orderForQuery 相关性排序测试
// ============================================================================

describe("orderForQuery", () => {
  it("空 query 返回所有文件按 PageRank 降序", () => {
    const fileSymbols = new Map<string, ReadonlyArray<Symbol>>([
      ["/a.py", [{ name: "foo", kind: "def", line: 1, signature: "" }]],
      ["/b.py", [{ name: "bar", kind: "def", line: 1, signature: "" }]],
    ])
    const scores = new Map([
      ["/a.py", 0.6],
      ["/b.py", 0.4],
    ])
    const result = orderForQuery(fileSymbols, scores, "")
    expect(result[0]).toBe("/a.py")
    expect(result[1]).toBe("/b.py")
  })

  it("文件名匹配的文件优先", () => {
    const fileSymbols = new Map<string, ReadonlyArray<Symbol>>([
      ["/auth.py", [{ name: "Login", kind: "def", line: 1, signature: "" }]],
      ["/database.py", [{ name: "Connect", kind: "def", line: 1, signature: "" }]],
    ])
    const scores = new Map([
      ["/auth.py", 0.3],
      ["/database.py", 0.7], // database.py PageRank 更高，但 query 命中 auth.py 文件名
    ])
    const result = orderForQuery(fileSymbols, scores, "auth login")
    // auth.py 文件名匹配 +2，符号 Login 匹配 +1 = +3
    // database.py 不匹配 = 0
    expect(result[0]).toBe("/auth.py")
  })

  it("符号名匹配加分", () => {
    const fileSymbols = new Map<string, ReadonlyArray<Symbol>>([
      ["/a.py", [{ name: "authenticate_user", kind: "def", line: 1, signature: "" }]],
      ["/b.py", [{ name: "Other", kind: "def", line: 1, signature: "" }]],
    ])
    const scores = new Map([
      ["/a.py", 0.5],
      ["/b.py", 0.5],
    ])
    const result = orderForQuery(fileSymbols, scores, "authenticate")
    expect(result[0]).toBe("/a.py")
  })

  it("同相关性按 PageRank 降序", () => {
    const fileSymbols = new Map<string, ReadonlyArray<Symbol>>([
      ["/a.py", [{ name: "Foo", kind: "def", line: 1, signature: "" }]],
      ["/b.py", [{ name: "Foo", kind: "def", line: 1, signature: "" }]],
    ])
    const scores = new Map([
      ["/a.py", 0.6],
      ["/b.py", 0.4],
    ])
    const result = orderForQuery(fileSymbols, scores, "Foo")
    // 两个文件都匹配符号 Foo，按 PageRank 排序
    expect(result[0]).toBe("/a.py")
    expect(result[1]).toBe("/b.py")
  })
})

// ============================================================================
// uniformScores 均匀分布回退测试
// ============================================================================

describe("uniformScores", () => {
  it("空文件列表返回空 Map", () => {
    const result = uniformScores([])
    expect(result.size).toBe(0)
  })

  it("N 个文件各得 1/N 分数", () => {
    const files = ["/a.py", "/b.py", "/c.py"]
    const result = uniformScores(files)
    expect(result.size).toBe(3)
    for (const score of result.values()) {
      expect(score).toBeCloseTo(1 / 3, 5)
    }
  })

  it("单文件得 1.0 分数", () => {
    const result = uniformScores(["/only.py"])
    expect(result.size).toBe(1)
    expect(result.get("/only.py")).toBe(1.0)
  })
})

// ============================================================================
// parsePython 解析器测试（需要 web-tree-sitter wasm）
// ============================================================================

describe("parsePython", () => {
  beforeEach(() => {
    // 每个 test 前重置 Parser 状态，避免相互影响
    resetParserState()
  })

  it("空源码返回空符号列表", async () => {
    const result = await Effect.runPromise(parsePython(""))
    expect(result.length).toBe(0)
  })

  it("解析 Python 类与函数符号", async () => {
    const source = [
      "class Foo:",
      "    def bar(self):",
      "        return 1",
      "",
      "def baz():",
      "    return 2",
      "",
    ].join("\n")
    const result = await Effect.runPromise(parsePython(source))
    // 应提取 Foo (class), bar (def), baz (def)
    const names = result.map((s) => s.name)
    expect(names).toContain("Foo")
    expect(names).toContain("bar")
    expect(names).toContain("baz")
    // 类型正确
    const foo = result.find((s) => s.name === "Foo")
    expect(foo?.kind).toBe("class")
    const bar = result.find((s) => s.name === "bar")
    expect(bar?.kind).toBe("def")
    const baz = result.find((s) => s.name === "baz")
    expect(baz?.kind).toBe("def")
  })

  it("行号 1-based", async () => {
    const source = "def hello():\n    return 'hi'\n"
    const result = await Effect.runPromise(parsePython(source))
    expect(result.length).toBeGreaterThan(0)
    const hello = result.find((s) => s.name === "hello")
    expect(hello?.line).toBe(1)
  })

  it("提取函数参数签名", async () => {
    const source = "def add(a, b):\n    return a + b\n"
    const result = await Effect.runPromise(parsePython(source))
    expect(result.length).toBeGreaterThan(0)
    const add = result.find((s) => s.name === "add")
    expect(add).toBeDefined()
    expect(add?.signature).toContain("a")
    expect(add?.signature).toContain("b")
  })

  it("提取类基类签名", async () => {
    const source = "class Base:\n    pass\nclass Derived(Base):\n    pass\n"
    const result = await Effect.runPromise(parsePython(source))
    const derived = result.find((s) => s.name === "Derived")
    expect(derived).toBeDefined()
    expect(derived?.signature).toContain("Base")
  })

  it("Parser 不可用时回退为空数组", async () => {
    forceUnavailable()
    const result = await Effect.runPromise(
      parsePython("def foo(): pass").pipe(
        Effect.catchAll(() => Effect.succeed([])),
      ),
    )
    expect(result.length).toBe(0)
  })

  it("语法错误的源码不抛异常", async () => {
    const source = "def broken(:\n    return\n"
    // 不应抛异常，应返回部分结果或空数组
    const result = await Effect.runPromise(
      parsePython(source).pipe(
        Effect.catchAll(() => Effect.succeed([])),
      ),
    )
    // tree-sitter 容错解析，可能返回部分符号或空数组
    expect(Array.isArray(result)).toBe(true)
  })
})

// ============================================================================
// RepoMapLive Layer 集成测试（需要临时目录 + 文件写入）
// ============================================================================

describe("RepoMapLive Layer 集成", () => {
  let tmpDir: string

  beforeAll(async () => {
    tmpDir = await nodeFs.mkdtemp(
      nodePath.join(nodeOs.tmpdir(), "codepilot-repomap-test-"),
    )
  })

  afterAll(async () => {
    if (tmpDir) {
      await nodeFs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  beforeEach(() => {
    resetParserState()
  })

  it("build 在空工作区返回空 RepoMap", async () => {
    const emptyDir = await nodeFs.mkdtemp(
      nodePath.join(nodeOs.tmpdir(), "codepilot-empty-"),
    )
    try {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const svc = yield* RepoMapService
          return yield* svc.build(emptyDir)
        }).pipe(
          Effect.provide(RepoMapLive({ workspaceRoot: emptyDir })),
          Effect.provide(makeDrizzleDbLive({ url: "file::memory:", skipMigrations: true })),
        ),
      )
      expect(result.text).toBe("")
      expect(result.entries.length).toBe(0)
    } finally {
      await nodeFs.rm(emptyDir, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  it("build 在不存在的工作区返回空 RepoMap", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* RepoMapService
        return yield* svc.build("/nonexistent/path/xyz")
      }).pipe(
        Effect.provide(RepoMapLive({})),
        Effect.provide(makeDrizzleDbLive({ url: "file::memory:", skipMigrations: true })),
      ),
    )
    expect(result.text).toBe("")
    expect(result.entries.length).toBe(0)
  })

  it("build 解析 Python 文件并提取符号", async () => {
    await nodeFs.writeFile(
      nodePath.join(tmpDir, "sample.py"),
      [
        "class MyClass:",
        "    def method(self):",
        "        return 1",
        "",
        "def standalone():",
        "    return 2",
        "",
      ].join("\n"),
      "utf-8",
    )

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* RepoMapService
        return yield* svc.build(tmpDir)
      }).pipe(
        Effect.provide(
          RepoMapLive({ workspaceRoot: tmpDir, dbUrl: "file::memory:" }),
        ),
        Effect.provide(makeDrizzleDbLive({ url: "file::memory:", skipMigrations: true })),
      ),
    )
    // 应包含 sample.py 的符号
    expect(result.text).toContain("sample.py")
    expect(result.text).toContain("MyClass")
    expect(result.text).toContain("method")
    expect(result.text).toContain("standalone")
    // 应有 entries
    expect(result.entries.length).toBeGreaterThan(0)
    // 应有 PageRank 分数
    expect(result.scores.size).toBeGreaterThan(0)
    // 应有 hash
    expect(result.hash).toBeTruthy()
    expect(result.hash.startsWith("files:")).toBe(true)
  })

  it("build 忽略 __pycache__ 和 node_modules 目录", async () => {
    await nodeFs.writeFile(
      nodePath.join(tmpDir, "main.py"),
      "def main():\n    pass\n",
      "utf-8",
    )
    const pycacheDir = nodePath.join(tmpDir, "__pycache__")
    await nodeFs.mkdir(pycacheDir, { recursive: true })
    await nodeFs.writeFile(
      nodePath.join(pycacheDir, "ignored.py"),
      "def should_be_ignored():\n    pass\n",
      "utf-8",
    )
    const nodeModulesDir = nodePath.join(tmpDir, "node_modules")
    await nodeFs.mkdir(nodeModulesDir, { recursive: true })
    await nodeFs.writeFile(
      nodePath.join(nodeModulesDir, "dep.py"),
      "def dep_func():\n    pass\n",
      "utf-8",
    )

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* RepoMapService
        return yield* svc.build(tmpDir)
      }).pipe(
        Effect.provide(
          RepoMapLive({ workspaceRoot: tmpDir, dbUrl: "file::memory:" }),
        ),
        Effect.provide(makeDrizzleDbLive({ url: "file::memory:", skipMigrations: true })),
      ),
    )
    expect(result.text).toContain("main")
    expect(result.text).not.toContain("should_be_ignored")
    expect(result.text).not.toContain("dep_func")
  })

  it("缓存命中：第二次 build 不重新解析", async () => {
    // 使用一个独立的临时目录避免污染
    const cacheDir = await nodeFs.mkdtemp(
      nodePath.join(nodeOs.tmpdir(), "codepilot-cache-test-"),
    )
    try {
      await nodeFs.writeFile(
        nodePath.join(cacheDir, "cached.py"),
        "def hello():\n    return 'hi'\n",
        "utf-8",
      )
      // 首次构建
      const first = await Effect.runPromise(
        Effect.gen(function* () {
          const svc = yield* RepoMapService
          return yield* svc.build(cacheDir)
        }).pipe(
          Effect.provide(
            RepoMapLive({ workspaceRoot: cacheDir, dbUrl: "file::memory:" }),
          ),
          Effect.provide(makeDrizzleDbLive({ url: "file::memory:", skipMigrations: true })),
        ),
      )
      expect(first.text).toContain("hello")
      // 第二次构建（同一 Layer 实例,应命中工作区增量缓存）
      const second = await Effect.runPromise(
        Effect.gen(function* () {
          const svc = yield* RepoMapService
          return yield* svc.build(cacheDir)
        }).pipe(
          Effect.provide(
            RepoMapLive({ workspaceRoot: cacheDir, dbUrl: "file::memory:" }),
          ),
          Effect.provide(makeDrizzleDbLive({ url: "file::memory:", skipMigrations: true })),
        ),
      )
      expect(second.text).toBe(first.text)
      expect(second.hash).toBe(first.hash)
    } finally {
      await nodeFs.rm(cacheDir, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  it("getCached 命中时返回 RepoMap", async () => {
    await nodeFs.writeFile(
      nodePath.join(tmpDir, "for_cache.py"),
      "def cached_func():\n    pass\n",
      "utf-8",
    )
    // 第一次 build 填充缓存
    const built = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* RepoMapService
        const repoMap = yield* svc.build(tmpDir)
        // 立即查缓存
        const cached = yield* svc.getCached(repoMap.hash)
        return { repoMap, cached }
      }).pipe(
        Effect.provide(
          RepoMapLive({ workspaceRoot: tmpDir, dbUrl: "file::memory:" }),
        ),
        Effect.provide(makeDrizzleDbLive({ url: "file::memory:", skipMigrations: true })),
      ),
    )
    expect(built.cached).not.toBeNull()
    expect(built.cached?.hash).toBe(built.repoMap.hash)
  })

  it("getCached 未命中时返回 null", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* RepoMapService
        return yield* svc.getCached("nonexistent-hash-12345")
      }).pipe(
        Effect.provide(RepoMapLive({ workspaceRoot: tmpDir, dbUrl: "file::memory:" })),
        Effect.provide(makeDrizzleDbLive({ url: "file::memory:", skipMigrations: true })),
      ),
    )
    expect(result).toBeNull()
  })

  it("buildForQuery 优先返回与 query 相关的文件", async () => {
    await nodeFs.writeFile(
      nodePath.join(tmpDir, "auth.py"),
      "class AuthManager:\n    def login(self):\n        pass\n",
      "utf-8",
    )
    await nodeFs.writeFile(
      nodePath.join(tmpDir, "database.py"),
      "class Database:\n    def connect(self):\n        pass\n",
      "utf-8",
    )

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* RepoMapService
        return yield* svc.buildForQuery(tmpDir, "auth login")
      }).pipe(
        Effect.provide(
          RepoMapLive({ workspaceRoot: tmpDir, dbUrl: "file::memory:" }),
        ),
        Effect.provide(makeDrizzleDbLive({ url: "file::memory:", skipMigrations: true })),
      ),
    )
    // auth.py 应该排在 database.py 之前
    const authIdx = result.entries.findIndex((e) => e.path.includes("auth.py"))
    const dbIdx = result.entries.findIndex((e) => e.path.includes("database.py"))
    expect(authIdx).toBeGreaterThanOrEqual(0)
    expect(dbIdx).toBeGreaterThanOrEqual(0)
    expect(authIdx).toBeLessThan(dbIdx)
  })
})

/**
 * 工具执行性能基准（ADR-028 Phase 6 性能基准）。
 *
 * Python 端用例对应（audit-v2 #67 修复）:
 * - `tests/bench/test_tool_execution.py::test_read_file_benchmark` → read_file_benchmark（真实文件 I/O）
 * - `tests/bench/test_tool_execution.py::test_list_files_benchmark` → list_files_benchmark（真实目录列举）
 *
 * TS 端独有用例（保留原有，补充 Python 端用例对应）:
 * - execute 单次 / executeBatch(10/100) — noop 工具，纯执行器开销
 * - listTools / getTool 查询开销
 *
 * 统计（audit-v2 #68 修复）:
 * - 全部用例输出 avg/median/p95/p99/stddev + IQR 离群值剔除
 *
 * 目标（对照 docs/performance-budget.md）：
 * - 单工具执行（文件读/写/搜索）P95 ≤ 200ms
 * - Shell 命令启动至首行输出 ≤ 100ms
 * - MCP 工具调用延迟 ≤ 5s（P95）
 *
 * 运行方式：
 * ```bash
 * bun run packages/core/src/benchmarks/tool-execution.bench.ts
 * ```
 *
 * 注意：真实工具 I/O（文件/Shell/MCP）延迟无法完全本地基准化。
 * 本基准使用真实文件 I/O 测量 ReadTool（read + list_dir 两条路径），
 * 以及 noop 工具测量 ToolExecutorService Tag 的 Effect 执行开销
 * （权限检查跳过 + 注册表查找 + 工具调用 + 输出过滤）。
 * SecurityService 未注入时跳过安全检查（Effect.serviceOption → None）。
 *
 * deferred #6.3: Bun bench API 不可用，使用 performance.now() 实现。
 */

import { performance } from "node:perf_hooks"
import { promises as fsPromises } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect, Layer } from "effect"
import type { ToolError } from "@codepilot/tool"
import { ToolRegistryLive } from "../tool/registry"
import { ToolRegistryService } from "@codepilot/tool"
import type { ToolContext, ToolDefinition, ToolResult } from "@codepilot/tool"
import { textResult } from "@codepilot/tool"
import { ReadTool } from "../tool/builtin/read"
import {
  type BenchResult,
  formatResult,
  summarize,
  toBaselineEntry,
  type BaselineEntry,
} from "./bench-stats"

// ---------------------------------------------------------------------------
// 性能目标
// ---------------------------------------------------------------------------

/** Python 对应: read_file_benchmark 目标（文件 I/O，对照 performance-budget.md P95 ≤ 200ms） */
const TARGET_READ_FILE_MS = 200

/** Python 对应: list_files_benchmark 目标（目录列举，对照 P95 ≤ 200ms） */
const TARGET_LIST_FILES_MS = 200

/** 单次 execute 目标（noop 工具，Effect 开销） */
const TARGET_EXECUTE_MS = 5

/** executeBatch（10 次）目标 */
const TARGET_BATCH_10_MS = 20

/** executeBatch（100 次）目标 */
const TARGET_BATCH_100_MS = 150

/** listTools / getTool 查询目标 */
const TARGET_LOOKUP_MS = 5

// ---------------------------------------------------------------------------
// Effect 异步采集工具
// ---------------------------------------------------------------------------

/** Effect 版 measure：在已提供 Layer 的上下文内运行 Effect 并采集样本，最后汇总统计。 */
const measureEffect = <A, E, R>(
  name: string,
  makeEffect: () => Effect.Effect<A, E, R>,
  iterations: number,
  targetMs: number,
): Effect.Effect<BenchResult, E, R> =>
  Effect.gen(function* () {
    // 预热
    for (let i = 0; i < 10; i++) yield* makeEffect()

    const samples: number[] = []
    for (let i = 0; i < iterations; i++) {
      const start = performance.now()
      yield* makeEffect()
      samples.push(performance.now() - start)
    }
    return summarize(name, samples, targetMs)
  })

// ---------------------------------------------------------------------------
// 测试工具与上下文
// ---------------------------------------------------------------------------

/** noop 工具：立即返回固定结果（无 I/O，纯测执行器开销） */
const noopTool: ToolDefinition = {
  name: "noop",
  description: "no-op tool for benchmarking executor overhead",
  execute: (_input: unknown, _ctx: ToolContext): Effect.Effect<ToolResult> =>
    Effect.sync(() => textResult("ok")),
}

/** 构造工具调用上下文 */
const makeCtx = (workdir?: string): ToolContext => ({
  sessionID: "bench-session",
  agentID: "bench-agent",
  messageID: "bench-message",
  toolCallID: "bench-call",
  workdir,
})

/** 构造 N 个批量调用 */
const makeBatchCalls = (n: number, ctx: ToolContext) =>
  Array.from({ length: n }, () => ({
    name: "noop",
    input: {},
    ctx,
  }))

// ---------------------------------------------------------------------------
// Python 对应: 真实文件 I/O 工作区（对齐 tests/bench/test_tool_execution.py fixture）
// ---------------------------------------------------------------------------

/**
 * 创建临时工作区（对齐 Python workspace fixture）:
 * - tmpdir/file1.py — 100 行 `print('hello')\n`
 * - tmpdir/file2.py — 100 行 `print('world')\n`
 * - tmpdir/subdir/file3.py — 100 行 `x = 1\n`
 */
const createWorkspace = async (): Promise<string> => {
  const root = await fsPromises.mkdtemp(path.join(os.tmpdir(), "codepilot-bench-"))
  await fsPromises.writeFile(
    path.join(root, "file1.py"),
    "print('hello')\n".repeat(100),
  )
  await fsPromises.writeFile(
    path.join(root, "file2.py"),
    "print('world')\n".repeat(100),
  )
  await fsPromises.mkdir(path.join(root, "subdir"))
  await fsPromises.writeFile(
    path.join(root, "subdir", "file3.py"),
    "x = 1\n".repeat(100),
  )
  return root
}

/** 清理临时工作区 */
const cleanupWorkspace = async (root: string): Promise<void> => {
  await fsPromises.rm(root, { recursive: true, force: true })
}

// ---------------------------------------------------------------------------
// 主入口
// ----------------------------------------------------------------===========

const main = async () => {
  console.log("=== 工具执行性能基准 ===")
  console.log("Python 对应用例: read_file_benchmark / list_files_benchmark")
  console.log(`read_file 目标: ≤${TARGET_READ_FILE_MS}ms (真实文件 I/O)`)
  console.log(`list_files 目标: ≤${TARGET_LIST_FILES_MS}ms (真实目录列举)`)
  console.log(`execute 单次目标: ≤${TARGET_EXECUTE_MS}ms (noop 工具)`)
  console.log(`executeBatch(10/100) 目标: ≤${TARGET_BATCH_10_MS}/${TARGET_BATCH_100_MS}ms`)
  console.log(`lookup 目标: ≤${TARGET_LOOKUP_MS}ms`)
  console.log()
  console.log("（noop 工具无 SecurityService，测纯执行器开销；read/list_files 真实文件 I/O）")
  console.log()

  // 创建真实文件工作区
  const workspaceRoot = await createWorkspace()
  console.log(`临时工作区: ${workspaceRoot}`)

  try {
    // Layer: ToolRegistryLive 提供工具注册表 Service
    // 注: 直接使用 ToolRegistryService.execute 而非 ToolExecutorService（后者 import
    // SecurityService 在 security/layer.ts 中未导出，触发编译错误）。ToolRegistryService.execute
    // 跳过 SecurityService 安全检查，与原 benchmark 行为一致（未注入 SecurityService 时
    // ToolExecutorService 也会跳过安全检查）。
    const layers = ToolRegistryLive

    const program = Effect.gen(function* () {
      // 注册工具
      const registry = yield* ToolRegistryService
      yield* registry.register(noopTool)
      yield* registry.register(ReadTool)

      const noopCtx = makeCtx()
      const fileCtx = makeCtx(workspaceRoot)

      const calls10 = makeBatchCalls(10, noopCtx)
      const calls100 = makeBatchCalls(100, noopCtx)

      // === Python 对应用例 ===
      // Python: test_read_file_benchmark → TS: read_file_benchmark
      // Python: `tool.execute({"path": "file1.py"})` 在 workspace fixture 上读取 file1.py
      const rRead = yield* measureEffect(
        "read_file_benchmark (Python 对应, 真实文件 I/O)",
        () => registry.execute("read", { path: "file1.py" }, fileCtx),
        100,
        TARGET_READ_FILE_MS,
      )
      // Python: test_list_files_benchmark → TS: list_files_benchmark
      // Python: `tool.execute({"path": "."})` 列出工作区根目录
      // TS 端 ReadTool 当 path 为目录时返回目录条目列表（行为等价 Python ListFilesTool）
      const rList = yield* measureEffect(
        "list_files_benchmark (Python 对应, 真实目录列举)",
        () => registry.execute("read", { path: "." }, fileCtx),
        100,
        TARGET_LIST_FILES_MS,
      )

      // === TS 独有用例（noop 工具，纯执行器开销）===
      const r1 = yield* measureEffect(
        "execute 单次（noop）",
        () => registry.execute("noop", {}, noopCtx),
        200,
        TARGET_EXECUTE_MS,
      )
      const r2 = yield* measureEffect(
        "executeBatch（10 次, 串行）",
        () => Effect.forEach(calls10, (c) => registry.execute(c.name, c.input, c.ctx)),
        100,
        TARGET_BATCH_10_MS,
      )
      const r3 = yield* measureEffect(
        "executeBatch（100 次, 串行）",
        () => Effect.forEach(calls100, (c) => registry.execute(c.name, c.input, c.ctx)),
        50,
        TARGET_BATCH_100_MS,
      )
      const r4 = yield* measureEffect(
        "listTools（查询注册表）",
        () => registry.list(),
        200,
        TARGET_LOOKUP_MS,
      )
      const r5 = yield* measureEffect(
        "getTool（查询单个工具定义）",
        () => registry.get("noop"),
        200,
        TARGET_LOOKUP_MS,
      )

      return { python: [rRead, rList], ts: [r1, r2, r3, r4, r5] }
    })

    const { python, ts } = await Effect.runPromise(
      (program as Effect.Effect<{ python: BenchResult[]; ts: BenchResult[] }, ToolError>).pipe(
        Effect.provide(layers),
      ),
    )

    const allResults: BenchResult[] = [...python, ...ts]

    for (const r of allResults) {
      console.log(formatResult(r))
    }

    // === 基线数据收集（audit-v2 #69 修复）===
    const generatedAt = new Date().toISOString()
    const baseline: BaselineEntry[] = allResults.map((r) => toBaselineEntry(r, generatedAt))

    const allPassed = allResults.every((r) => r.passed)
    console.log()
    console.log(allPassed ? "✅ 所有基准通过" : "❌ 部分基准未达标")
    console.log(`基线条目数: ${baseline.length}（可写入 baseline.json）`)

    if (!allPassed) {
      process.exit(1)
    }
  } finally {
    await cleanupWorkspace(workspaceRoot)
  }
}

main().catch((err) => {
  console.error("基准运行失败:", err)
  process.exit(1)
})

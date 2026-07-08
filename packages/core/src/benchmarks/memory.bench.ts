/**
 * 内存占用基准（ADR-028 Phase 6 性能基准骨架）。
 *
 * 目标（对照 docs/performance-budget.md）：
 * - 空闲内存（无对话时）≤ 80 MB
 * - 单轮对话峰值内存 ≤ 256 MB
 * - 上限：300 MB（任务要求）
 *
 * 测量内容：
 * 1. 基线内存（进程启动后）
 * 2. 配置加载后内存
 * 3. 模拟对话上下文内存（100/500/1000 轮消息）
 * 4. RepoMap 生成内存（模拟）
 *
 * 运行方式：
 * ```bash
 * bun run packages/core/src/benchmarks/memory.bench.ts
 * ```
 */

import { performance } from "node:perf_hooks"

// ---------------------------------------------------------------------------
// 性能目标
// ---------------------------------------------------------------------------

/** 内存上限（任务要求） */
const MAX_MEMORY_MB = 300

/** 空闲内存目标 */
const TARGET_IDLE_MB = 80

/** 单轮对话峰值目标 */
const TARGET_PEAK_MB = 256

// ---------------------------------------------------------------------------
// 内存工具
// ---------------------------------------------------------------------------

interface MemorySnapshot {
  readonly heapUsed: number // MB（1 位小数）
  readonly heapTotal: number // MB（1 位小数）
  readonly rss: number // MB（1 位小数）
  readonly external: number // MB（1 位小数）
}

/** 保留 1 位小数（避免小数据被 round 为 0MB，看起来像占位）。 */
const mb = (bytes: number): number => Math.round((bytes / 1024 / 1024) * 10) / 10

const snapshot = (): MemorySnapshot => {
  // 强制 GC 以获得更稳定的读数（需 --expose-gc 标志）
  if (typeof globalThis.gc === "function") {
    globalThis.gc()
  }
  const mem = process.memoryUsage()
  return {
    heapUsed: mb(mem.heapUsed),
    heapTotal: mb(mem.heapTotal),
    rss: mb(mem.rss),
    external: mb(mem.external),
  }
}

const formatSnapshot = (label: string, snap: MemorySnapshot): string => {
  return `${label}: heap=${snap.heapUsed.toFixed(1)}MB / ${snap.heapTotal.toFixed(1)}MB, ` +
    `rss=${snap.rss.toFixed(1)}MB, external=${snap.external.toFixed(1)}MB`
}

interface BenchResult {
  readonly name: string
  readonly snapshot: MemorySnapshot
  readonly targetMb: number
  readonly passed: boolean
}

const checkMemory = (
  name: string,
  targetMb: number,
): BenchResult => {
  const snap = snapshot()
  return {
    name,
    snapshot: snap,
    targetMb,
    passed: snap.heapUsed <= targetMb,
  }
}

const formatResult = (r: BenchResult): string => {
  const status = r.passed ? "PASS" : "FAIL"
  return `[${status}] ${r.name}: heap=${r.snapshot.heapUsed.toFixed(1)}MB ` +
    `(target≤${r.targetMb}MB, rss=${r.snapshot.rss.toFixed(1)}MB)`
}

// ---------------------------------------------------------------------------
// 数据保留（使分配的对象在 snapshot 时仍驻留 heap，避免被 GC 回收导致 heap=0MB）
// ---------------------------------------------------------------------------

/** 累积保留所有分配的数据，模拟真实会话/项目内存增长。 */
const retainedData: unknown[] = []

// ---------------------------------------------------------------------------
// 基准测试
// ---------------------------------------------------------------------------

/** 基准 1：基线内存 */
const benchBaseline = (): BenchResult => {
  return checkMemory("基线内存（进程启动）", MAX_MEMORY_MB)
}

/** 基准 2：模拟 100 轮对话上下文 */
const benchConversation100 = (): BenchResult => {
  const messages: Array<{ role: string; content: string }> = []
  for (let i = 0; i < 100; i++) {
    messages.push({
      role: i % 2 === 0 ? "user" : "assistant",
      content: `This is message ${i}. `.repeat(50), // ~1KB per message
    })
  }
  retainedData.push(messages) // 保留以免 GC 回收
  return checkMemory("100 轮对话上下文", TARGET_PEAK_MB)
}

/** 基准 3：模拟 500 轮对话上下文 */
const benchConversation500 = (): BenchResult => {
  const messages: Array<{ role: string; content: string }> = []
  for (let i = 0; i < 500; i++) {
    messages.push({
      role: i % 2 === 0 ? "user" : "assistant",
      content: `This is message ${i}. `.repeat(50),
    })
  }
  retainedData.push(messages) // 保留以免 GC 回收
  return checkMemory("500 轮对话上下文", MAX_MEMORY_MB)
}

/** 基准 4：模拟 RepoMap（1000 文件） */
const benchRepoMap = (): BenchResult => {
  const files: Array<{ path: string; symbols: string[] }> = []
  for (let i = 0; i < 1000; i++) {
    const symbols: string[] = []
    for (let j = 0; j < 10; j++) {
      symbols.push(`symbol_${i}_${j}`)
    }
    files.push({ path: `src/module_${i}/file_${i}.ts`, symbols })
  }
  retainedData.push(files) // 保留以免 GC 回收
  return checkMemory("RepoMap（1000 文件）", TARGET_PEAK_MB)
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------

const main = () => {
  console.log("=== 内存占用基准 ===")
  console.log(`内存上限: ${MAX_MEMORY_MB}MB`)
  console.log(`空闲目标: ≤${TARGET_IDLE_MB}MB`)
  console.log(`峰值目标: ≤${TARGET_PEAK_MB}MB`)
  console.log()

  const baseline = snapshot()
  console.log(formatSnapshot("初始基线", baseline))
  console.log()

  const results = [
    benchBaseline(),
    benchConversation100(),
    benchConversation500(),
    benchRepoMap(),
  ]

  for (const r of results) {
    console.log(formatResult(r))
  }

  const allPassed = results.every((r) => r.passed)
  console.log()
  console.log(allPassed ? "✅ 所有基准通过" : "❌ 部分基准未达标")

  if (!allPassed) {
    process.exit(1)
  }
}

main()

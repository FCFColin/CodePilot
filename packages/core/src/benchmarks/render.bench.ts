/**
 * TUI 渲染性能基准（ADR-028 Phase 6 性能基准骨架）。
 *
 * 目标：60 FPS = 每帧 ≤ 16.67ms（对应 packages/tui/src/render.ts targetFps=60）
 *
 * 测量内容：
 * 1. 单帧渲染时间（SolidJS 组件树 → OpenTUI Renderable）
 * 2. 状态更新后重渲染时间
 * 3. 大规模列表渲染时间（100/500/1000 行）
 *
 * 运行方式：
 * ```bash
 * bun run packages/core/src/benchmarks/render.bench.ts
 * ```
 *
 * 注意：完整渲染基准需 @opentui/solid + 终端环境。
 * 当前为骨架，测量渲染相关纯逻辑（组件构造、diff 计算等）。
 */

import { performance } from "node:perf_hooks"

// ---------------------------------------------------------------------------
// 性能目标
// ---------------------------------------------------------------------------

/** 目标帧时间（60 FPS） */
const TARGET_FRAME_MS = 1000 / 60 // ≈ 16.67ms

/** 可接受的最大帧时间（30 FPS 下限） */
const MAX_FRAME_MS = 1000 / 30 // ≈ 33.33ms

/** 大规模渲染目标（1000 行） */
const TARGET_LARGE_RENDER_MS = 50

// ---------------------------------------------------------------------------
// 计时工具
// ---------------------------------------------------------------------------

interface BenchResult {
  readonly name: string
  readonly iterations: number
  readonly totalMs: number
  readonly avgMs: number
  readonly minMs: number
  readonly maxMs: number
  readonly targetMs: number
  readonly passed: boolean
}

const measure = (
  name: string,
  fn: () => void,
  iterations: number = 100,
  targetMs: number = TARGET_FRAME_MS,
): BenchResult => {
  const times: number[] = []
  let totalMs = 0

  // 预热（不计时）
  for (let i = 0; i < 10; i++) fn()

  // 正式测量
  for (let i = 0; i < iterations; i++) {
    const start = performance.now()
    fn()
    const elapsed = performance.now() - start
    times.push(elapsed)
    totalMs += elapsed
  }

  times.sort((a, b) => a - b)
  return {
    name,
    iterations,
    totalMs,
    avgMs: totalMs / iterations,
    minMs: times[0] ?? 0,
    maxMs: times[times.length - 1] ?? 0,
    targetMs,
    passed: (totalMs / iterations) <= targetMs,
  }
}

const formatResult = (r: BenchResult): string => {
  const status = r.passed ? "PASS" : "FAIL"
  return `[${status}] ${r.name}: avg=${r.avgMs.toFixed(2)}ms ` +
    `(min=${r.minMs.toFixed(2)}ms, max=${r.maxMs.toFixed(2)}ms, ` +
    `target≤${r.targetMs.toFixed(2)}ms, n=${r.iterations})`
}

// ---------------------------------------------------------------------------
// 基准测试
// ---------------------------------------------------------------------------

/** 基准 1：组件对象构造（模拟 SolidJS 组件树构建） */
const benchComponentConstruction = (): BenchResult => {
  const buildComponent = () => {
    // 模拟一个中等规模组件树（100 个节点）
    const tree: unknown[] = []
    for (let i = 0; i < 100; i++) {
      tree.push({
        type: "div",
        props: {
          children: [
            { type: "span", props: { children: `item-${i}` } },
            { type: "span", props: { children: `value-${i}` } },
          ],
        },
      })
    }
    return tree
  }
  return measure("组件树构造（100 节点）", buildComponent, 200, TARGET_FRAME_MS)
}

/** 基准 2：文本行格式化（模拟 TUI 行渲染） */
const benchTextFormatting = (): BenchResult => {
  const formatLines = () => {
    const lines: string[] = []
    for (let i = 0; i < 50; i++) {
      const text = `\x1b[38;5;${i % 256}m${"x".repeat(80)}\x1b[0m`
      lines.push(text)
    }
    return lines.join("\n")
  }
  return measure("文本行格式化（50 行 × 80 列）", formatLines, 200, TARGET_FRAME_MS)
}

/** 基准 3：大规模列表渲染（1000 行） */
const benchLargeListRender = (): BenchResult => {
  const renderList = () => {
    const rows: string[] = []
    for (let i = 0; i < 1000; i++) {
      rows.push(`${i.toString().padStart(4)} | ${"data".repeat(10)}`)
    }
    return rows.join("\n")
  }
  return measure("大规模列表渲染（1000 行）", renderList, 50, TARGET_LARGE_RENDER_MS)
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------

const main = () => {
  console.log("=== TUI 渲染性能基准 ===")
  console.log(`目标帧时间: ${TARGET_FRAME_MS.toFixed(2)}ms (60 FPS)`)
  console.log()

  const results = [
    benchComponentConstruction(),
    benchTextFormatting(),
    benchLargeListRender(),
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

/**
 * Token 计数器性能基准（ADR-028 Phase 6 性能基准）。
 *
 * Python 端用例对应（audit-v2 #67 修复）:
 * - `tests/bench/test_token_counter.py::test_count_short_text`       → count_short_text (100 次循环)
 * - `tests/bench/test_token_counter.py::test_count_long_text`        → count_long_text (10 次循环)
 * - `tests/bench/test_token_counter.py::test_count_very_long_text`   → count_very_long_text (单次超长文本)
 *
 * TS 端独有用例（保留原有，补充 Python 端用例对应）:
 * - countText 短文本（缓存未命中 vs 命中）
 * - countText 长文本 10KB（缓存未命中）
 * - countMessage（含 content blocks）
 * - countMessages（100 条消息）
 *
 * 统计（audit-v2 #68 修复）:
 * - 全部用例输出 avg/median/p95/p99/stddev + IQR 离群值剔除
 *
 * 目标（对照 docs/performance-budget.md）：
 * - token 计数为上下文压缩路径的子步骤（summary 策略 P95 ≤ 5s）
 * - 单次 countText（含 LRU 查找 + 编码/估算）≤ 5ms
 * - 长文本（10KB）countText ≤ 20ms
 * - 100 条消息 countMessages ≤ 50ms
 *
 * 注意：tiktoken 为可选依赖；未安装时 Tokenizer 回退到字符估算（chars/3.5）。
 * 基准同时覆盖 tiktoken 与回退路径（取决于运行环境是否安装 js-tiktoken）。
 *
 * deferred #6.3: Bun bench API 不可用，使用 performance.now() 实现。
 */

import { Effect } from "effect"
import { Tokenizer } from "../context/tokenizer"
import type { ContentBlock, Message } from "../context/types"
import {
  type BenchResult,
  formatResult,
  measure,
  toBaselineEntry,
  type BaselineEntry,
} from "./bench-stats"

// ---------------------------------------------------------------------------
// 性能目标
// ---------------------------------------------------------------------------

/** Python 对应: count_short_text 目标（100 次循环平均） */
const TARGET_COUNT_SHORT_MS = 5

/** Python 对应: count_long_text 目标（10 次循环平均） */
const TARGET_COUNT_LONG_MS = 20

/** Python 对应: count_very_long_text 目标（单次超长文本） */
const TARGET_COUNT_VERY_LONG_MS = 50

/** 单次 countText 目标（含 LRU 查找 + 编码/估算） */
const TARGET_COUNT_TEXT_MS = 5

/** 长文本（10KB）countText 目标 */
const TARGET_LONG_TEXT_MS = 20

/** 100 条消息 countMessages 目标 */
const TARGET_COUNT_MESSAGES_MS = 50

// ---------------------------------------------------------------------------
// 模拟数据（对齐 Python fixture）
// ---------------------------------------------------------------------------

/**
 * Python `short_text` fixture: `"Hello, world! "`
 * Python `long_text` fixture: `"This is a sample sentence for token counting. " * 100`
 * Python `very_long_text` fixture: `"This is a sample sentence for token counting. " * 1000`
 */
const SHORT_TEXT = "Hello, world! "
const LONG_TEXT = "This is a sample sentence for token counting. ".repeat(100)
const VERY_LONG_TEXT = "This is a sample sentence for token counting. ".repeat(1000)

/** 单条消息（含 text + tool_use content blocks） */
const SINGLE_MESSAGE: Message = {
  role: "user",
  content: [
    { type: "text", text: SHORT_TEXT } as ContentBlock,
    { type: "tool_use", name: "read_file", input: { path: "/src/main.ts" } } as ContentBlock,
  ],
}

/** 生成 100 条消息 */
const makeMessages = (): ReadonlyArray<Message> => {
  const messages: Message[] = []
  for (let i = 0; i < 100; i++) {
    messages.push({
      role: i % 2 === 0 ? "user" : "assistant",
      content: `Message ${i}: ${SHORT_TEXT}`,
    })
  }
  return messages
}

// ---------------------------------------------------------------------------
// 主入口
// ----------------------------------------------------------------===========

const main = async () => {
  console.log("=== Token 计数器性能基准 ===")
  console.log("Python 对应用例: count_short_text / count_long_text / count_very_long_text")
  console.log(`count_short 目标: ≤${TARGET_COUNT_SHORT_MS}ms (100 次循环平均)`)
  console.log(`count_long 目标: ≤${TARGET_COUNT_LONG_MS}ms (10 次循环平均)`)
  console.log(`count_very_long 目标: ≤${TARGET_COUNT_VERY_LONG_MS}ms (单次超长文本)`)
  console.log()

  const tokenizer = new Tokenizer("gpt-4o")
  // 初始化 tiktoken 编码器（不可用时静默回退到字符估算 chars/3.5）
  await Effect.runPromise(tokenizer.init())

  const messages = makeMessages()

  // 预填缓存以区分命中/未命中
  const warmTokenizer = new Tokenizer("gpt-4o")
  await Effect.runPromise(warmTokenizer.init())
  warmTokenizer.countText(SHORT_TEXT) // 预热缓存

  const results: BenchResult[] = [
    // === Python 对应用例 ===
    // Python: test_count_short_text → TS: count_short_text
    // Python: `benchmark(lambda: [counter.count_text(short_text) for _ in range(100)])`
    // 即 100 次 count_text 的总耗时，等价于 measure 单次循环后的 100 次平均
    measure(
      "count_short_text (Python 对应, 100 次循环平均)",
      () => {
        for (let i = 0; i < 100; i++) tokenizer.countText(SHORT_TEXT)
      },
      100,
      TARGET_COUNT_SHORT_MS,
    ),
    // Python: test_count_long_text → TS: count_long_text
    // Python: `benchmark(lambda: [counter.count_text(long_text) for _ in range(10)])`
    measure(
      "count_long_text (Python 对应, 10 次循环平均)",
      () => {
        for (let i = 0; i < 10; i++) tokenizer.countText(LONG_TEXT)
      },
      100,
      TARGET_COUNT_LONG_MS,
    ),
    // Python: test_count_very_long_text → TS: count_very_long_text
    // Python: `benchmark(counter.count_text, very_long_text)`（单次调用）
    // 由于 measure 需要 iterations 次，等价为 iterations 次单次调用的平均
    measure(
      "count_very_long_text (Python 对应, 单次超长文本)",
      () => {
        tokenizer.clearCache() // Python 端无缓存，对齐语义
        tokenizer.countText(VERY_LONG_TEXT)
      },
      50,
      TARGET_COUNT_VERY_LONG_MS,
    ),

    // === TS 独有用例 ===
    measure("countText 短文本（缓存未命中）", () => {
      tokenizer.clearCache()
      tokenizer.countText(SHORT_TEXT)
    }, 200, TARGET_COUNT_TEXT_MS),
    measure("countText 短文本（缓存命中）", () => {
      warmTokenizer.countText(SHORT_TEXT)
    }, 200, TARGET_COUNT_TEXT_MS),
    measure("countText 长文本 10KB（缓存未命中）", () => {
      tokenizer.clearCache()
      tokenizer.countText(LONG_TEXT)
    }, 100, TARGET_LONG_TEXT_MS),
    measure("countMessage（含 content blocks）", () => {
      tokenizer.countMessage(SINGLE_MESSAGE)
    }, 200, TARGET_COUNT_TEXT_MS),
    measure("countMessages（100 条消息）", () => {
      tokenizer.countMessages(messages)
    }, 100, TARGET_COUNT_MESSAGES_MS),
  ]

  for (const r of results) {
    console.log(formatResult(r))
  }

  // LRU 缓存加速比（基于 TS 独有用例: 缓存未命中 vs 命中）
  const coldAvg = results[3].avgMs
  const warmAvg = results[4].avgMs
  if (warmAvg > 0) {
    const speedup = (coldAvg / warmAvg).toFixed(1)
    console.log(
      `LRU 缓存加速比: ${speedup}x ` +
        `(cold=${coldAvg.toFixed(4)}ms → warm=${warmAvg.toFixed(4)}ms)`,
    )
  }

  // === 基线数据收集（audit-v2 #69 修复）===
  const generatedAt = new Date().toISOString()
  const baseline: BaselineEntry[] = results.map((r) => toBaselineEntry(r, generatedAt))

  const allPassed = results.every((r) => r.passed)
  console.log()
  console.log(allPassed ? "✅ 所有基准通过" : "❌ 部分基准未达标")
  console.log(`基线条目数: ${baseline.length}（可写入 baseline.json）`)

  if (!allPassed) {
    process.exit(1)
  }
}

main().catch((err) => {
  console.error("基准运行失败:", err)
  process.exit(1)
})

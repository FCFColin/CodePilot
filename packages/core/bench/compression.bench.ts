/**
 * 上下文压缩性能基准（ADR-028 Phase 6 性能基准）。
 *
 * Python 端用例对应（audit-v2 #67 修复）:
 * - `tests/bench/test_compression.py::test_compress_50_messages`  → compress_50_messages
 * - `tests/bench/test_compression.py::test_compress_200_messages` → compress_200_messages
 *
 * TS 端独有用例（保留原有，补充 Python 端用例对应）:
 * - summarize(10/100/500) — mock CompressLLM Effect 执行开销
 * - isAvailable 探测
 * - Fallback 降级路径
 * - truncate 策略（对照基线）
 *
 * 统计（audit-v2 #68 修复）:
 * - 全部用例输出 avg/median/p95/p99/stddev + IQR 离群值剔除
 *
 * 目标（对照 docs/performance-budget.md）：
 * - summary 策略 P95 ≤ 5s（含真实 LLM 调用，本地仅测 Effect 开销）
 * - layered 策略 P95 ≤ 3s
 * - truncate ≤ 50ms
 * - 压缩超时 > 2s 应降级为 truncate
 *
 * 注意：真实 LLM 延迟无法本地基准化（需 API Key + 网络）。
 * 本基准使用 makeMockCompressLLMLive 测量 CompressLLM Tag 的 Effect 执行开销，
 * 以及压缩路径中可本地模拟的部分（truncate、消息过滤等）。
 *
 * deferred #6.3: Bun bench API 不可用，使用 performance.now() 实现。
 */

import { performance } from "node:perf_hooks"
import { Effect } from "effect"
import {
  CompressLLM,
  CompressLLMFallbackLive,
  makeMockCompressLLMLive,
  type SummarizeRequest,
} from "../context/compress-llm"
import type { Message } from "../context/types"
import {
  type BenchResult,
  formatResult,
  measure,
  summarize,
  toBaselineEntry,
  type BaselineEntry,
} from "./bench-stats"

// ---------------------------------------------------------------------------
// 性能目标
// ---------------------------------------------------------------------------

/** Python 对应: compress_50_messages 目标 */
const TARGET_COMPRESS_50_MS = 5

/** Python 对应: compress_200_messages 目标（消息数 4x，目标放宽到 4x） */
const TARGET_COMPRESS_200_MS = 20

/** mock summarize 开销目标（10 条消息，Effect 执行 + 摘要函数） */
const TARGET_SUMMARIZE_10_MS = 5

/** mock summarize 开销目标（100 条消息） */
const TARGET_SUMMARIZE_100_MS = 20

/** mock summarize 开销目标（500 条消息） */
const TARGET_SUMMARIZE_500_MS = 50

/** isAvailable 探测目标 */
const TARGET_IS_AVAILABLE_MS = 1

/** truncate 策略目标（对照 performance-budget.md: ≤ 50ms） */
const TARGET_TRUNCATE_MS = 50

// ---------------------------------------------------------------------------
// 模拟数据
// ---------------------------------------------------------------------------

/** 生成 N 条消息（每条 ~1KB，对齐 Python `_make_messages` 但字符略多） */
const makeMessages = (n: number): ReadonlyArray<Message> => {
  const messages: Message[] = []
  for (let i = 0; i < n; i++) {
    messages.push({
      role: i % 2 === 0 ? "user" : "assistant",
      content: `This is message ${i}. `.repeat(50),
    })
  }
  return messages
}

/** mock 摘要函数：返回前 N 条消息的拼接（模拟 extractive 摘要开销） */
const makeSummarizeFn = (messages: ReadonlyArray<Message>) =>
  (req: SummarizeRequest): string => {
    const ms = req.messages.length > 0 ? req.messages : messages
    return ms
      .slice(0, Math.min(ms.length, 20))
      .map((m) => (typeof m.content === "string" ? m.content.slice(0, 50) : "block"))
      .join(" | ")
  }

// ---------------------------------------------------------------------------
// Effect 异步采集工具（与 bench-stats.summarize 配合）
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
// TS 独有: truncate 策略（纯字符串截断，对照基线）
// ---------------------------------------------------------------------------

const measureTruncate = (): BenchResult => {
  const messages = makeMessages(100)
  const truncate = () => {
    const kept = 10
    const result: Message[] = []
    result.push({ role: "system", content: "You are a helpful assistant." })
    for (let i = Math.max(0, messages.length - kept); i < messages.length; i++) {
      const m = messages[i]
      result.push({
        role: m.role,
        content: typeof m.content === "string" ? m.content.slice(0, 200) : m.content,
      })
    }
    return result
  }
  return measure("truncate 策略（100 条→保留 10 条）", truncate, 100, TARGET_TRUNCATE_MS)
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------

const main = () => {
  console.log("=== 上下文压缩性能基准 ===")
  console.log("Python 对应用例: compress_50_messages / compress_200_messages")
  console.log(`compress_50 目标: ≤${TARGET_COMPRESS_50_MS}ms`)
  console.log(`compress_200 目标: ≤${TARGET_COMPRESS_200_MS}ms`)
  console.log(`summarize(10/100/500) 目标: ≤${TARGET_SUMMARIZE_10_MS}/${TARGET_SUMMARIZE_100_MS}/${TARGET_SUMMARIZE_500_MS}ms`)
  console.log(`truncate 目标: ≤${TARGET_TRUNCATE_MS}ms (对照 performance-budget.md)`)
  console.log()

  const msg10 = makeMessages(10)
  const msg50 = makeMessages(50)
  const msg100 = makeMessages(100)
  const msg200 = makeMessages(200)
  const msg500 = makeMessages(500)

  // Python 对应用例请求（max_tokens=2048，对齐 Python fixture）
  const req50: SummarizeRequest = { messages: msg50, targetTokens: 2048, style: "brief" }
  const req200: SummarizeRequest = { messages: msg200, targetTokens: 2048, style: "detailed" }
  const req10: SummarizeRequest = { messages: msg10, style: "brief" }
  const req100: SummarizeRequest = { messages: msg100, style: "detailed" }
  const req500: SummarizeRequest = { messages: msg500, style: "detailed" }

  // mock CompressLLM（模拟 LLM 摘要，无网络调用）
  const mockLayer = makeMockCompressLLMLive(makeSummarizeFn(msg100))

  // fallback CompressLLM（LLM 不可用，测降级路径开销）
  const fallbackProgram = Effect.gen(function* () {
    const compress = yield* CompressLLM
    return yield* measureEffect(
      "Fallback summarize 失败开销（降级路径）",
      () => compress.summarize(req10).pipe(Effect.either),
      100,
      TARGET_SUMMARIZE_10_MS,
    )
  }).pipe(Effect.provide(CompressLLMFallbackLive))

  // mock 路径程序（含 Python 对应用例 + TS 独有用例）
  const mockProgram = Effect.gen(function* () {
    const compress = yield* CompressLLM

    // === Python 对应用例 ===
    // Python: test_compress_50_messages → TS: compress_50_messages
    const r50 = yield* measureEffect(
      "compress_50_messages (Python 对应)",
      () => compress.summarize(req50),
      100,
      TARGET_COMPRESS_50_MS,
    )
    // Python: test_compress_200_messages → TS: compress_200_messages
    const r200 = yield* measureEffect(
      "compress_200_messages (Python 对应)",
      () => compress.summarize(req200),
      50,
      TARGET_COMPRESS_200_MS,
    )

    // === TS 独有用例 ===
    const r1 = yield* measureEffect(
      "summarize（10 条消息，mock）",
      () => compress.summarize(req10),
      200,
      TARGET_SUMMARIZE_10_MS,
    )
    const r2 = yield* measureEffect(
      "summarize（100 条消息，mock）",
      () => compress.summarize(req100),
      100,
      TARGET_SUMMARIZE_100_MS,
    )
    const r3 = yield* measureEffect(
      "summarize（500 条消息，mock）",
      () => compress.summarize(req500),
      50,
      TARGET_SUMMARIZE_500_MS,
    )
    const r4 = yield* measureEffect(
      "isAvailable 探测",
      () => compress.isAvailable(),
      200,
      TARGET_IS_AVAILABLE_MS,
    )
    return { python: [r50, r200], ts: [r1, r2, r3, r4] }
  }).pipe(Effect.provide(mockLayer))

  const mockResults = Effect.runSync(mockProgram)
  const fallbackResult = Effect.runSync(fallbackProgram)
  const truncateResult = measureTruncate()

  const allResults: BenchResult[] = [
    ...mockResults.python,
    ...mockResults.ts,
    fallbackResult,
    truncateResult,
  ]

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
}

main()

/**
 * Provider 流式调用延迟基准（ADR-028 Phase 6 性能基准骨架）。
 *
 * 目标（对照 docs/performance-budget.md）：
 * - 首 token 延迟 ≤ 5s（P95）
 * - 完整响应（1000 token）≤ 15s（P95）
 * - 流式解析吞吐 ≥ 100 token/s
 *
 * 测量内容：
 * 1. SSE 解析吞吐（本地模拟，无网络）
 * 2. Provider 请求构建时间
 * 3. 流式 chunk 累积时间
 *
 * 运行方式：
 * ```bash
 * bun run packages/core/src/benchmarks/provider.bench.ts
 * ```
 *
 * 注意：完整 Provider 延迟基准需真实 API Key + 网络。
 * 当前为骨架，测量本地可模拟的部分（SSE 解析、请求构建等）。
 */

import { performance } from "node:perf_hooks"

// ---------------------------------------------------------------------------
// 性能目标
// ---------------------------------------------------------------------------

/** 首 token 延迟目标（P95） */
const TARGET_FIRST_TOKEN_MS = 5000

/** 完整响应时间目标（1000 token，P95） */
const TARGET_FULL_RESPONSE_MS = 15000

/** SSE 解析吞吐目标（token/s） */
const TARGET_PARSE_THROUGHPUT = 100 // token/s

/** 请求构建时间目标 */
const TARGET_REQUEST_BUILD_MS = 50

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
  targetMs: number = TARGET_REQUEST_BUILD_MS,
): BenchResult => {
  const times: number[] = []
  let totalMs = 0

  for (let i = 0; i < 10; i++) fn() // 预热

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
// 模拟数据
// ---------------------------------------------------------------------------

/** 生成模拟 SSE chunk（OpenAI 格式） */
const generateSseChunk = (tokenId: number): string => {
  const content = `Hello world this is token ${tokenId}. `
  return `data: {"id":"chatcmpl-test","object":"chat.completion.chunk","created":1234567890,"model":"gpt-4","choices":[{"index":0,"delta":{"content":"${content}"},"finish_reason":null}]}\n\n`
}

/** 生成完整 SSE 流（N 个 chunk） */
const generateSseStream = (tokenCount: number): string => {
  const chunks: string[] = []
  for (let i = 0; i < tokenCount; i++) {
    chunks.push(generateSseChunk(i))
  }
  chunks.push("data: [DONE]\n\n")
  return chunks.join("")
}

// ---------------------------------------------------------------------------
// 基准测试
// ---------------------------------------------------------------------------

/** 基准 1：SSE chunk 解析吞吐（1000 token） */
const benchSseParse = (): BenchResult => {
  const stream = generateSseStream(1000)
  const parse = () => {
    const lines = stream.split("\n")
    const tokens: string[] = []
    for (const line of lines) {
      if (line.startsWith("data: ") && line !== "data: [DONE]") {
        try {
          const json = JSON.parse(line.slice(6))
          const content = json?.choices?.[0]?.delta?.content
          if (content) tokens.push(content)
        } catch {
          // skip invalid
        }
      }
    }
    return tokens
  }
  return measure("SSE 解析（1000 token）", parse, 50, TARGET_REQUEST_BUILD_MS)
}

/** 基准 2：Provider 请求体构建 */
const benchRequestBuild = (): BenchResult => {
  const build = () => {
    const body = {
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: "You are a helpful assistant." },
        { role: "user", content: "Hello, world!" },
      ],
      temperature: 0.7,
      max_tokens: 4096,
      stream: true,
    }
    return JSON.stringify(body)
  }
  return measure("Provider 请求构建", build, 200, TARGET_REQUEST_BUILD_MS)
}

/** 基准 3：流式 chunk 累积（模拟完整响应） */
const benchStreamAccumulation = (): BenchResult => {
  const stream = generateSseStream(1000)
  const accumulate = () => {
    const parts: string[] = []
    const lines = stream.split("\n")
    for (const line of lines) {
      if (line.startsWith("data: ") && line !== "data: [DONE]") {
        try {
          const json = JSON.parse(line.slice(6))
          const content = json?.choices?.[0]?.delta?.content
          if (content) parts.push(content)
        } catch {
          // skip
        }
      }
    }
    return parts.join("")
  }
  return measure("流式 chunk 累积（1000 token）", accumulate, 50, TARGET_REQUEST_BUILD_MS)
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------

const main = () => {
  console.log("=== Provider 流式调用延迟基准 ===")
  console.log(`首 token 目标: ≤${TARGET_FIRST_TOKEN_MS}ms (P95)`)
  console.log(`完整响应目标: ≤${TARGET_FULL_RESPONSE_MS}ms (P95)`)
  console.log(`解析吞吐目标: ≥${TARGET_PARSE_THROUGHPUT} token/s`)
  console.log()

  const results = [
    benchSseParse(),
    benchRequestBuild(),
    benchStreamAccumulation(),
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

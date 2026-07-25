/**
 * 基准统计工具（ADR-028 Phase 6 — audit-v2 #68 修复）。
 *
 * 提供完整的基准统计能力：
 * - median（中位数）
 * - stddev（样本标准差）
 * - p95 / p99（百分位）
 * - removeOutliers（IQR 离群值剔除）
 * - formatResult（统一格式化输出）
 *
 * 对应 audit-v2 #68 修复建议：「补齐 median/stddev/p95/p99 统计」。
 *
 * 修复前（仅 avg/min/max）：
 *   [PASS] xxx: avg=0.5ms (min=0.4ms, max=1.2ms, target≤5ms, n=100)
 *
 * 修复后（含 median/stddev/p95/p99）：
 *   [PASS] xxx: avg=0.5ms median=0.5ms p95=0.7ms p99=0.9ms σ=0.08ms
 *             (min=0.4ms, max=1.2ms, target≤5ms, n=100, IQR-outliers=2)
 *
 * 离群值剔除策略：
 * - IQR（四分位距）法：[Q1 - 1.5*IQR, Q3 + 1.5*IQR] 之外的样本视为离群值
 * - 仅统计时标记离群值数量，不剔除原始样本（保留可追溯性）
 * - passed 仍基于 avg ≤ targetMs（不基于 p99，避免噪声误报）
 */

// ============================================================================
// BenchResult 接口（扩展自原 avg/min/max，新增 median/stddev/p95/p99）
// ============================================================================

export interface BenchResult {
  readonly name: string
  readonly iterations: number
  readonly totalMs: number
  readonly avgMs: number
  readonly minMs: number
  readonly maxMs: number
  /** 中位数（不受极端值影响） */
  readonly medianMs: number
  /** 样本标准差（离散程度） */
  readonly stddevMs: number
  /** 95 百分位（P95 性能目标常用） */
  readonly p95Ms: number
  /** 99 百分位（P99 性能目标常用） */
  readonly p99Ms: number
  /** IQR 法剔除的离群值数量 */
  readonly outlierCount: number
  readonly targetMs: number
  readonly passed: boolean
  /** 原始采样数据（便于基线持久化与回归对比） */
  readonly samples: ReadonlyArray<number>
}

// ============================================================================
// 统计函数
// ============================================================================

/** 计算中位数（输入无需预排序，函数内复制后排序以避免副作用） */
export const median = (samples: ReadonlyArray<number>): number => {
  if (samples.length === 0) return 0
  const sorted = [...samples].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid]!
}

/** 计算百分位（p∈[0,100]，线性插值法） */
export const percentile = (samples: ReadonlyArray<number>, p: number): number => {
  if (samples.length === 0) return 0
  if (samples.length === 1) return samples[0]!
  const sorted = [...samples].sort((a, b) => a - b)
  const rank = (p / 100) * (sorted.length - 1)
  const lo = Math.floor(rank)
  const hi = Math.ceil(rank)
  if (lo === hi) return sorted[lo]!
  const frac = rank - lo
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * frac
}

/** P95 便捷函数 */
export const p95 = (samples: ReadonlyArray<number>): number => percentile(samples, 95)

/** P99 便捷函数 */
export const p99 = (samples: ReadonlyArray<number>): number => percentile(samples, 99)

/** 计算样本标准差（ddof=1，与 numpy/stddev 一致） */
export const stddev = (samples: ReadonlyArray<number>): number => {
  const n = samples.length
  if (n < 2) return 0
  const mean = samples.reduce((s, x) => s + x, 0) / n
  const variance = samples.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1)
  return Math.sqrt(variance)
}

/**
 * IQR 离群值剔除（标记但不删除）。
 *
 * 策略：[Q1 - 1.5*IQR, Q3 + 1.5*IQR] 之外的样本视为离群值。
 * 返回剔除后的样本数组（用于计算"清洁版"统计量）+ 离群值数量。
 */
export const removeOutliers = (
  samples: ReadonlyArray<number>,
): { readonly cleaned: ReadonlyArray<number>; readonly outlierCount: number } => {
  if (samples.length < 4) {
    return { cleaned: samples, outlierCount: 0 }
  }
  const sorted = [...samples].sort((a, b) => a - b)
  const q1 = percentile(sorted, 25)
  const q3 = percentile(sorted, 75)
  const iqr = q3 - q1
  const lower = q1 - 1.5 * iqr
  const upper = q3 + 1.5 * iqr
  let outlierCount = 0
  const cleaned: number[] = []
  for (const x of samples) {
    if (x < lower || x > upper) {
      outlierCount++
    } else {
      cleaned.push(x)
    }
  }
  // 极端情况：剔除后样本过少（≤2），保留原始样本以避免 stddev 失败
  if (cleaned.length < 3) {
    return { cleaned: samples, outlierCount }
  }
  return { cleaned, outlierCount }
}

// ============================================================================
// 计时与汇总
// ============================================================================

/**
 * 通用 measure：运行 fn iterations 次，返回完整统计。
 *
 * 预热 10 次（不计入样本）。
 * 离群值剔除后计算 median/p95/p99/stddev（更稳健，不受偶发抖动影响）。
 * avg/min/max 仍基于全量样本（向后兼容现有基准目标判定）。
 */
export const measure = (
  name: string,
  fn: () => void,
  iterations: number,
  targetMs: number,
): BenchResult => {
  const samples: number[] = []

  // 预热
  for (let i = 0; i < 10; i++) fn()

  // 正式测量
  for (let i = 0; i < iterations; i++) {
    const start = performance.now()
    fn()
    samples.push(performance.now() - start)
  }

  return summarize(name, samples, targetMs)
}

/**
 * 从已有样本数组汇总统计量（用于 measureEffect 等异步场景手动采集样本后调用）。
 */
export const summarize = (
  name: string,
  rawSamples: ReadonlyArray<number>,
  targetMs: number,
): BenchResult => {
  const samples = [...rawSamples]
  const { cleaned, outlierCount } = removeOutliers(samples)

  const totalMs = samples.reduce((s, x) => s + x, 0)
  const avgMs = samples.length === 0 ? 0 : totalMs / samples.length
  const sortedFull = [...samples].sort((a, b) => a - b)
  const minMs = sortedFull[0] ?? 0
  const maxMs = sortedFull[sortedFull.length - 1] ?? 0

  // median/p95/p99/stddev 基于"清洁版"样本（剔除离群值后），更稳健
  return {
    name,
    iterations: samples.length,
    totalMs,
    avgMs,
    minMs,
    maxMs,
    medianMs: median(cleaned),
    stddevMs: stddev(cleaned),
    p95Ms: p95(cleaned),
    p99Ms: p99(cleaned),
    outlierCount,
    targetMs,
    passed: avgMs <= targetMs,
    samples,
  }
}

// ============================================================================
// 格式化输出
// ============================================================================

export const formatResult = (r: BenchResult): string => {
  const status = r.passed ? "PASS" : "FAIL"
  return `[${status}] ${r.name}: avg=${r.avgMs.toFixed(4)}ms ` +
    `median=${r.medianMs.toFixed(4)}ms p95=${r.p95Ms.toFixed(4)}ms ` +
    `p99=${r.p99Ms.toFixed(4)}ms σ=${r.stddevMs.toFixed(4)}ms ` +
    `(min=${r.minMs.toFixed(4)}ms, max=${r.maxMs.toFixed(4)}ms, ` +
    `target≤${r.targetMs.toFixed(2)}ms, n=${r.iterations}, ` +
    `IQR-outliers=${r.outlierCount})`
}

// ============================================================================
// 基线持久化（audit-v2 #69 修复）
// ============================================================================

/** 基线条目（精简版 BenchResult，去掉函数引用，便于 JSON 序列化） */
export interface BaselineEntry {
  readonly name: string
  readonly iterations: number
  readonly avgMs: number
  readonly minMs: number
  readonly maxMs: number
  readonly medianMs: number
  readonly stddevMs: number
  readonly p95Ms: number
  readonly p99Ms: number
  readonly outlierCount: number
  readonly targetMs: number
  readonly passed: boolean
  readonly generatedAt: string
}

/** 将 BenchResult 转换为基线条目（带时间戳） */
export const toBaselineEntry = (r: BenchResult, generatedAt: string): BaselineEntry => ({
  name: r.name,
  iterations: r.iterations,
  avgMs: r.avgMs,
  minMs: r.minMs,
  maxMs: r.maxMs,
  medianMs: r.medianMs,
  stddevMs: r.stddevMs,
  p95Ms: r.p95Ms,
  p99Ms: r.p99Ms,
  outlierCount: r.outlierCount,
  targetMs: r.targetMs,
  passed: r.passed,
  generatedAt,
})

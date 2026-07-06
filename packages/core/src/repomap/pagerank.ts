// @codepilot/core — repomap PageRank 自实现
// 对应 Python: codepilot/repomap/_ranking.py(rank_files + order_for_query)
// 全盘 Effect-TS (ADR-024): 纯函数实现,无 networkx 依赖
//
// 🔴 红色无等价物（自研）：
// - Python 使用 networkx.pagerank(DiGraph)
// - TS 无 networkx 等价 npm 包,自实现迭代式 PageRank（~40 行核心算法）
// - 算法参考 Brin & Page 1998 原始论文 + networkx 的实现细节
//   (damping=0.85, max_iter=200, tol=1e-6, 处理悬挂节点与孤立节点)
//
// 三层架构中的「排序层」：接收 file_symbols → 返回 path → score 映射

import { Symbol } from "./types"

// ============================================================================
// PageRank 配置常量（对齐 networkx.pagerank 默认值）
// ============================================================================

/** 阻尼系数（networkx 默认 0.85）。 */
const DAMPING = 0.85
/** 最大迭代次数（networkx 默认 100，提高到 200 增强收敛）。 */
const MAX_ITER = 200
/** 收敛阈值（networkx 默认 1e-6）。 */
const TOL = 1e-6

// ============================================================================
// rankFiles — 文件间引用图 PageRank 排序
// ============================================================================

/**
 * 构建文件间引用图并运行 PageRank。
 *
 * 对应 Python rank_files(file_symbols)：
 * - 若文件 A 定义的符号在文件 B 内容中被引用，则添加 A → B 的边
 * - networkx 不可用或图算法失败时回退到均匀分数
 *
 * TS 版本完全自实现，无外部图库依赖。
 *
 * @param fileSymbols 文件路径 → 符号列表映射
 * @param fileContents 文件路径 → 文件内容映射（用于引用检测）
 * @returns 文件路径 → PageRank 分数映射（和为 1.0）
 */
export function rankFiles(
  fileSymbols: ReadonlyMap<string, ReadonlyArray<Symbol>>,
  fileContents: ReadonlyMap<string, string>,
): Map<string, number> {
  const files = Array.from(fileSymbols.keys())
  const n = files.length
  if (n === 0) return new Map()

  // ------------------------------------------------------------------
  // 构建符号名 → 定义文件列表的反向索引
  // ------------------------------------------------------------------
  const nameToFiles = new Map<string, Array<string>>()
  for (const f of files) {
    for (const s of fileSymbols.get(f) ?? []) {
      const arr = nameToFiles.get(s.name) ?? []
      arr.push(f)
      nameToFiles.set(s.name, arr)
    }
  }

  // ------------------------------------------------------------------
  // 构建邻接表：adj.get(f) = f 指向的文件集合
  // 边方向：referencer → definer（引用者指向定义者）
  // 这样被多文件引用的定义者获得更高 PageRank（更符合仓库地图语义：
  // 被广泛引用的核心文件更重要）
  // outDeg.get(f) = f 的出度
  // ------------------------------------------------------------------
  const adj = new Map<string, Set<string>>()
  for (const f of files) adj.set(f, new Set())

  for (const f of files) {
    const content = fileContents.get(f) ?? ""
    if (!content) continue
    for (const [name, defFiles] of nameToFiles) {
      if (!content.includes(name)) continue
      for (const df of defFiles) {
        if (df !== f) adj.get(f)!.add(df)
      }
    }
  }

  return pagerankPowerIteration(files, adj)
}

// ============================================================================
// PageRank 核心迭代算法（~40 行,自实现,替代 networkx.pagerank）
// ============================================================================

/**
 * PageRank 幂迭代算法。
 *
 * 算法：
 * 1. 初始化每个节点 PR = 1/N
 * 2. 迭代：PR(f) = (1-d)/N + d * Σ_{g→f} PR(g)/outDeg(g) + d * Σ_{悬挂节点} PR(悬挂)/N
 * 3. 收敛条件：max(|PR_new - PR_old|) < tol
 *
 * 处理悬挂节点（出度为 0 的节点）：将其 PR 均匀分配给所有节点（networkx 行为）。
 *
 * @param nodes 节点列表（文件路径）
 * @param adj 邻接表：node → 其指向的节点集合
 * @returns node → PageRank 分数（和为 1.0）
 */
function pagerankPowerIteration(
  nodes: ReadonlyArray<string>,
  adj: ReadonlyMap<string, ReadonlySet<string>>,
): Map<string, number> {
  const n = nodes.length
  const result = new Map<string, number>()

  // 空图退化为均匀分布
  if (n === 0) return result
  if (n === 1) {
    result.set(nodes[0]!, 1.0)
    return result
  }

  // 反向邻接表：inLinks.get(f) = 指向 f 的节点列表
  const inLinks = new Map<string, Array<string>>()
  const outDeg = new Map<string, number>()
  for (const f of nodes) {
    inLinks.set(f, [])
    outDeg.set(f, 0)
  }
  for (const [g, targets] of adj) {
    outDeg.set(g, targets.size)
    for (const t of targets) {
      inLinks.get(t)!.push(g)
    }
  }

  // 初始化均匀分布
  let pr = new Map<string, number>()
  const init = 1 / n
  for (const f of nodes) pr.set(f, init)

  // 幂迭代
  for (let iter = 0; iter < MAX_ITER; iter++) {
    // 悬挂节点贡献（出度为 0 的节点 PR 之和）
    let danglingSum = 0
    for (const f of nodes) {
      if (outDeg.get(f) === 0) danglingSum += pr.get(f) ?? 0
    }
    const danglingShare = danglingSum / n

    const next = new Map<string, number>()
    let maxDiff = 0
    for (const f of nodes) {
      let sum = 0
      for (const g of inLinks.get(f) ?? []) {
        const dg = outDeg.get(g) ?? 1
        if (dg > 0) sum += (pr.get(g) ?? 0) / dg
      }
      const newPr = (1 - DAMPING) / n + DAMPING * (sum + danglingShare)
      next.set(f, newPr)
      const diff = Math.abs(newPr - (pr.get(f) ?? 0))
      if (diff > maxDiff) maxDiff = diff
    }
    pr = next
    if (maxDiff < TOL) break
  }

  // 归一化（保证和为 1.0，消除迭代误差）
  let total = 0
  for (const v of pr.values()) total += v
  if (total > 0) {
    for (const [k, v] of pr) result.set(k, v / total)
  } else {
    // 退化为均匀分布（理论不应到达）
    const fallback = 1 / n
    for (const f of nodes) result.set(f, fallback)
  }
  return result
}

// ============================================================================
// orderForQuery — 按查询相关性重新排序文件
// ============================================================================

/**
 * 按与 query 的相关性排序文件（相关度高的在前）。
 *
 * 对应 Python order_for_query：
 * - 文件名匹配关键词：+2
 * - 符号名匹配关键词：+1
 * - 同相关度按 PageRank 分数降序
 *
 * @param fileSymbols 文件 → 符号列表映射
 * @param scores 文件 → PageRank 分数映射
 * @param query 查询字符串（按空白分词）
 * @returns 排序后的文件路径列表
 */
export function orderForQuery(
  fileSymbols: ReadonlyMap<string, ReadonlyArray<Symbol>>,
  scores: ReadonlyMap<string, number>,
  query: string,
): Array<string> {
  const queryLower = query.toLowerCase()
  const keywords = queryLower.split(/\s+/).filter((w) => w.length > 0)

  const relevance = (f: string): readonly [number, number] => {
    const score = scores.get(f) ?? 0
    let rel = 0
    const fname = f.toLowerCase()
    const baseName = fname.slice(Math.max(0, fname.lastIndexOf("/") + 1))
    for (const kw of keywords) {
      if (baseName.includes(kw)) rel += 2
    }
    for (const s of fileSymbols.get(f) ?? []) {
      const sname = s.name.toLowerCase()
      for (const kw of keywords) {
        if (sname.includes(kw)) rel += 1
      }
    }
    return [rel, score] as const
  }

  return Array.from(fileSymbols.keys()).sort((a, b) => {
    const ra = relevance(a)
    const rb = relevance(b)
    // 相关性降序，同相关性按 PageRank 降序
    if (rb[0] !== ra[0]) return rb[0] - ra[0]
    return rb[1] - ra[1]
  })
}

// ============================================================================
// 辅助：均匀分数回退（对应 Python rank_files 的回退分支）
// ============================================================================

/**
 * 生成均匀分数映射（对应 Python 回退分支）。
 *
 * 在解析失败或图空时使用，所有文件分数相等。
 */
export function uniformScores(
  files: ReadonlyArray<string>,
): Map<string, number> {
  const n = Math.max(files.length, 1)
  const score = 1 / n
  const result = new Map<string, number>()
  for (const f of files) result.set(f, score)
  return result
}

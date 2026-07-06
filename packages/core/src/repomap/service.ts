// @codepilot/core — repomap Effect Service 定义
// 对应 Python: codepilot/repomap/mapper.py(RepoMapper 公共 API)
// 全盘 Effect-TS (ADR-024): Context.Tag Service
//
// 服务接口（对应任务规范）：
//   - build(rootPath): 生成仓库结构摘要（无 query）
//   - getCached(hash): 按 hash 取已缓存的 RepoMap（无则返回 null）
//
// 额外便利方法（与 Python API 等价）：
//   - buildForQuery(rootPath, query): 生成与查询相关的 RepoMap
//   - rankFiles(...): 直接调用 PageRank 排序（测试用）
//   - uniformScores(...): 均匀分数回退（测试用）

import { Context, Effect } from "effect"
import { RepoMapError, type RepoMap, type Symbol } from "./types"

// ============================================================================
// RepoMapService — Effect Context Service
// ============================================================================

/**
 * RepoMap 服务接口。
 *
 * 对应 Python RepoMapper 的公共方法：
 * - build() → build(rootPath)
 * - build_for_query(query) → buildForQuery(rootPath, query)
 *
 * Python 静默失败（返回空字符串） → TS 显式 RepoMapError 标签化失败
 * （上层可用 Effect.catchAll 回退为空 RepoMap）。
 */
export class RepoMapService extends Context.Tag("RepoMapService")<
  RepoMapService,
  {
    /**
     * 生成仓库结构摘要。
     *
     * 对应 Python RepoMapper.build(relevant_files=None)。
     *
     * @param rootPath 工作区根路径（覆盖 Layer 配置的 workspaceRoot）
     * @returns RepoMap 结构（含渲染文本、有序条目、PageRank 分数、签名 hash）
     */
    readonly build: (
      rootPath: string,
    ) => Effect.Effect<RepoMap, RepoMapError>

    /**
     * 按 hash 取已缓存的 RepoMap。
     *
     * 对应 Python 工作区级增量缓存命中检查。
     * 注意：RepoMapService 是无状态服务接口，getCached 仅在 Layer 闭包内可用
     * （RepoMapLive 的闭包缓存）。
     *
     * @param hash 工作区签名 hash
     * @returns 命中则返回 RepoMap；未命中返回 null
     */
    readonly getCached: (
      hash: string,
    ) => Effect.Effect<RepoMap | null, RepoMapError>

    // ------------------------------------------------------------------------
    // 额外便利方法（不在任务规范中，但便于测试和 Python API 等价）
    // ------------------------------------------------------------------------

    /**
     * 生成与查询相关的 RepoMap（对应 Python build_for_query）。
     *
     * @param rootPath 工作区根路径
     * @param query 查询字符串（按空白分词匹配文件名 + 符号名）
     */
    readonly buildForQuery: (
      rootPath: string,
      query: string,
    ) => Effect.Effect<RepoMap, RepoMapError>

    /**
     * 直接调用 PageRank 排序（测试用，对应 Python _rank_files）。
     */
    readonly rankFiles: (
      fileSymbols: ReadonlyMap<string, ReadonlyArray<Symbol>>,
      fileContents: ReadonlyMap<string, string>,
    ) => Map<string, number>

    /**
     * 生成均匀分数回退（测试用，对应 Python _rank_files 失败回退）。
     */
    readonly uniformScores: (
      files: ReadonlyArray<string>,
    ) => Map<string, number>
  }
>() {}

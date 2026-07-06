// @codepilot/core — repomap 子模块导出
// 对应 Python: codepilot/repomap/__init__.py
// 全盘 Effect-TS (ADR-024) + Drizzle (ADR-027)
//
// 模块结构（三层架构）：
// - types.ts:    类型定义（Symbol / RepoMap / RepoMapError / RepoMapServiceConfig）
// - parser.ts:   解析层 — web-tree-sitter 解析 Python 源码 → Symbol 列表
// - pagerank.ts: 排序层 — 自实现 PageRank 幂迭代算法（替代 networkx）
// - layer.ts:    缓存层 — Drizzle repomap_cache 表 + RepoMapLive Layer
// - service.ts:  RepoMapService Context.Tag 接口
//
// 公共 API：
// - RepoMapService.build(rootPath): 生成 RepoMap
// - RepoMapService.getCached(hash): 按 hash 取缓存
// - RepoMapService.buildForQuery(rootPath, query): 生成与查询相关的 RepoMap
// - parsePython(source): 直接调用解析器
// - rankFiles(fileSymbols, fileContents): 直接调用 PageRank

export * from "./types"
export * from "./service"
export * from "./pagerank"
export * from "./parser"
export * from "./layer"

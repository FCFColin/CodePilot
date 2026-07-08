// @codepilot/core — repomap 子模块类型定义
// 对应 Python: codepilot/repomap/symbols.py(Symbol)
//          + codepilot/repomap/mapper.py(RepoMapper 配置/输出)
// 全盘 Effect-TS (ADR-024): Schema.Class / Schema.TaggedErrorClass / interface
//
// 迁移要点：
// - Python Symbol dataclass → TS readonly interface + Schema 校验
// - Python RepoMapper.build() 返回 str → TS RepoMap 结构（含 text + entries + scores + hash）
// - Python SQLite 缓存（key/value） → TS Drizzle repomap_cache 表（path/hash/symbols/pagerank_scores）

import { Schema } from "effect"

// ============================================================================
// Symbol（对应 Python symbols.Symbol dataclass）
// ============================================================================

/**
 * 提取到的符号信息（对应 Python Symbol）。
 *
 * kind 取值：
 * - "class": 类定义
 * - "def":  函数/方法定义
 */
export interface Symbol {
  /** 符号名（对应 Python Symbol.name）。 */
  readonly name: string
  /** 符号种类："class" | "def"（对应 Python Symbol.kind）。 */
  readonly kind: "class" | "def"
  /** 起始行号（1-based，对应 Python Symbol.line）。 */
  readonly line: number
  /** 签名（参数列表或基类列表，对应 Python Symbol.signature）。 */
  readonly signature: string
}

// ============================================================================
// RepoMap 生成结果（对应 Python RepoMapper.build() 返回的字符串 + 元数据）
// ============================================================================

/** RepoMap 中单个文件的条目（路径 + 符号列表）。 */
export interface RepoMapEntry {
  /** 相对工作区根的路径（对应 Python _render 中的 path_str）。 */
  readonly path: string
  /** 该文件的符号列表（对应 Python file_symbols[f]）。 */
  readonly symbols: ReadonlyArray<Symbol>
}

/**
 * RepoMap 生成结果。
 *
 * Python 版本仅返回字符串；TS 版本封装为结构化对象，便于缓存与上层消费。
 * - `text`: 渲染后的紧凑文本（等价 Python 返回值）
 * - `entries`: 有序条目（按 PageRank 排序）
 * - `scores`: 文件路径 → PageRank 分数映射
 * - `hash`: 工作区签名哈希（用于缓存键）
 */
export interface RepoMap {
  /** 渲染后的紧凑文本（对应 Python RepoMapper.build() 返回值）。 */
  readonly text: string
  /** 有序条目（按 PageRank 降序，受 token 预算约束）。 */
  readonly entries: ReadonlyArray<RepoMapEntry>
  /** 文件路径（相对） → PageRank 分数映射。 */
  readonly scores: ReadonlyMap<string, number>
  /** 工作区签名哈希（对应 Python _compute_workspace_signature 的返回值）。 */
  readonly hash: string
}

// ============================================================================
// 配置（对应 Python RepoMapper.__init__ 参数）
// ============================================================================

/**
 * RepoMap 服务配置。
 *
 * 对应 Python RepoMapper.__init__(workspace_root, max_tokens, cache_db)。
 *
 * 命名为 RepoMapServiceConfig 以避免与 config/schema.ts 中用户可见的
 * RepoMapConfig（Schema.Class）冲突。
 */
export interface RepoMapServiceConfig {
  /** 工作区根目录（对应 Python workspace_root）。 */
  readonly workspaceRoot: string
  /** token 预算上限（对应 Python max_tokens，默认 1024）。 */
  readonly maxTokens: number
  /** Drizzle 数据库 URL（对应 Python cache_db 路径；默认内存库）。 */
  readonly dbUrl: string
}

/** 默认配置常量。 */
export const DEFAULT_REPOMAP_CONFIG: Omit<RepoMapServiceConfig, "workspaceRoot"> = {
  maxTokens: 1024,
  dbUrl: "file::memory:",
}

// ============================================================================
// 忽略目录（对应 Python mapper._IGNORED_DIRS）
// ============================================================================

/**
 * 遍历工作区时忽略的目录名（对应 Python _IGNORED_DIRS frozenset）。
 */
export const IGNORED_DIRS: ReadonlySet<string> = new Set([
  ".git",
  "__pycache__",
  ".venv",
  "node_modules",
  "dist",
  ".codepilot",
  ".worktrees",
  "build",
  "out",
])

/** 支持解析的源文件扩展名（对应 Python 仅解析 .py 的限制；TS 扩展支持 .ts/.tsx/.js/.py）。 */
export const SUPPORTED_EXTENSIONS: ReadonlySet<string> = new Set([
  ".py",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
])

// ============================================================================
// 错误类型（对应 Python 静默失败的异常 → TS 显式 RepoMapError）
// ============================================================================

/**
 * RepoMap 错误（对应 Python 各层捕获的异常）。
 *
 * Python 实现中所有解析/图算法/缓存异常被静默吞掉返回空字符串；
 * TS 实现按 ADR-024 标准化为标签化错误，便于上层 Effect.catchAll 处理。
 */
export class RepoMapError extends Schema.TaggedError<RepoMapError>()("RepoMapError", {
  message: Schema.String,
  operation: Schema.optional(Schema.Literal("parse", "rank", "cache", "discover", "render")),
  cause: Schema.optional(Schema.Unknown),
}) {}

// ============================================================================
// 缓存条目（Drizzle 行映射类型，对应 Python _cache 的 key/value）
// ============================================================================

/**
 * 缓存条目（对应 Drizzle repomap_cache 表行）。
 *
 * Python 版本：key="{path}|{mtime}", value=JSON(symbols)
 * TS 版本：path + mtime + symbols + pagerank_scores 分别存储
 */
export interface RepoMapCacheEntry {
  /** 文件路径（绝对或相对工作区）。 */
  readonly path: string
  /** 文件 mtime（用于失效检测）。 */
  readonly mtime: string
  /** 文件内容 hash（用于增量缓存键，对应 Python _compute_workspace_signature）。 */
  readonly hash: string
  /** JSON 序列化的符号列表。 */
  readonly symbols: string
  /** JSON 序列化的 PageRank 分数（工作区级别，仅 workspace 缓存条目有值）。 */
  readonly pagerankScores: string | null
}

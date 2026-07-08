// memory 模块类型定义
// 对应 Python: codepilot/memory/store.py(MemoryEntry dataclass) + manager.py(MemoryManager) 的数据契约
// 全盘 Effect-TS（ADR-024）：错误用 Schema.TaggedErrorClass，数据用 readonly interface
// 全盘 Drizzle（ADR-027）：双层存储（SQLite + JSON fallback）合并为单一 Drizzle memories 表
//
// 设计要点（与 Python 差异）:
// - Python 使用 index-based 访问（delete_project_memory(index)），TS 重新设计为 key-based（add/get/delete by key）
// - Python 区分 project / global 双层存储，TS 统一为 memories 表，通过 scope + workspace_root 字段区分
// - Python filelock.FileLock → SQLite WAL + busy_timeout（libsql 原生支持）
// - Python "text" 字段 → TS "content" 字段（与 Effect API 一致）
import { Schema } from "effect"

// ---------------------------------------------------------------------------
// 错误类型（对应 codepilot_foundation.exceptions 的 Memory 相关错误）
// ---------------------------------------------------------------------------

/** Memory 操作错误。 */
export class MemoryError extends Schema.TaggedError<MemoryError>()("MemoryError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

// ---------------------------------------------------------------------------
// 作用域（对应 Python scope 字段："project" | "general"）
// ---------------------------------------------------------------------------

export const MEMORY_SCOPES = ["project", "general"] as const
export type MemoryScope = (typeof MEMORY_SCOPES)[number]

// ---------------------------------------------------------------------------
// MemoryEntry（对应 Python store.py MemoryEntry dataclass）
// ---------------------------------------------------------------------------

/**
 * 记忆条目（对应 Python MemoryEntry dataclass）。
 *
 * 与 Python 差异：
 * - `text` 字段重命名为 `content`（与 Effect API 一致）
 * - 新增 `key` 字段（用于 key-based 访问，替代 Python 的 index-based）
 * - `tags` 改为 readonly 数组
 */
export interface MemoryEntry {
  /** 主键 id（Drizzle 自增，新建时为 0/undefined） */
  readonly id?: number
  /** 唯一键（用户可读，用于 add/get/delete） */
  readonly key: string
  /** 记忆内容（对应 Python `text`） */
  readonly content: string
  /** 作用域：project（绑定 workspace）或 general（全局） */
  readonly scope: MemoryScope
  /** 工作区根路径；scope=general 时为 null */
  readonly workspaceRoot: string | null
  /** 创建时间 ISO8601 */
  readonly createdAt: string
  /** 最后更新时间 ISO8601（同一条目 add 重复键时更新） */
  readonly updatedAt: string
  /** schema 版本（对应 Python schema_version，当前固定为 1） */
  readonly schemaVersion: number
  /** 标签数组（对应 Python tags，可选） */
  readonly tags: ReadonlyArray<string>
}

// ---------------------------------------------------------------------------
// 查询选项与渲染输出
// ---------------------------------------------------------------------------

/** list() 过滤选项。 */
export interface MemoryListOptions {
  /** 按作用域过滤；未指定则返回全部 */
  readonly scope?: MemoryScope
  /** 按工作区过滤；仅在 scope=project 时有效 */
  readonly workspaceRoot?: string
}

/** 单个记忆的渲染文本行（对应 Python get_all_memories_text 的输出行）。 */
export interface MemoryTextRender {
  /** 渲染后的文本（如 "- <content>"） */
  readonly text: string
  /** 所属作用域 */
  readonly scope: MemoryScope
}

// ---------------------------------------------------------------------------
// memories.json 格式（T8.1: 统一 JSON 格式，替代旧 Markdown）
// ---------------------------------------------------------------------------

/**
 * memories.json 条目格式（snake_case，对应 DB 列名与 Effect Schema）。
 *
 * 与 MemoryEntry 的差异：
 * - 字段名为 snake_case（与 JSON 文件 / DB 列一致，对应 Python 旧格式）
 * - 无 id 字段（JSON 导出不含自增主键）
 * - workspace_root 可选（scope=general 时为 null）
 */
export interface MemoryJsonEntry {
  /** 唯一键 */
  readonly key: string
  /** 记忆内容 */
  readonly content: string
  /** 作用域：project 或 general */
  readonly scope: MemoryScope
  /** 工作区根路径；scope=general 时为 null */
  readonly workspace_root: string | null
  /** 创建时间 ISO8601 */
  readonly created_at: string
  /** 最后更新时间 ISO8601 */
  readonly updated_at: string
  /** schema 版本 */
  readonly schema_version: number
  /** 标签数组 */
  readonly tags: ReadonlyArray<string>
}

/** memories.json 文件格式（条目数组）。 */
export type MemoryJsonFile = ReadonlyArray<MemoryJsonEntry>

// ---------------------------------------------------------------------------
// 默认常量（对应 Python manager.py 中的硬编码值）
// ---------------------------------------------------------------------------

/** 当前 schema 版本（对应 Python schema_version=1）。 */
export const MEMORY_SCHEMA_VERSION = 1 as const

/** 默认作用域（对应 Python save_project_memory 默认 scope="project"）。 */
export const DEFAULT_MEMORY_SCOPE: MemoryScope = "project"

/**
 * SQLite busy_timeout 毫秒数（替代 Python filelock.FileLock 的等待行为）。
 * libsql 在 WAL 模式下遇到锁冲突时会等待该时长后重试，超过则报错。
 */
export const SQLITE_BUSY_TIMEOUT_MS = 5000 as const

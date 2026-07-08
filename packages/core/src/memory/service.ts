// MemoryService Effect Service
// 对应 Python: codepilot/memory/manager.py(MemoryManager) + store.py(MemoryStore Protocol)
// 全盘 Effect-TS（ADR-024）：MemoryManager → MemoryService (Context.Tag)
//
// 设计要点:
// - Python MemoryManager 双层存储（SQLite + JSON fallback）合并为单一 Drizzle memories 表
// - Python filelock.FileLock → SQLite WAL + busy_timeout（libsql 原生支持，无需外部锁）
// - Python index-based 访问 → TS key-based 访问（重新设计，更符合语义化记忆检索）
// - Python 区分 project/global 双层 → TS 统一表 + scope/workspaceRoot 字段区分
// - Python save_project_memory/save_global_memory → TS add(key, content, { scope })
// - Python delete_project_memory/delete_global_memory → TS delete(key)
// - Python get_all_memories_text → TS renderAllText()
// - Python clear_all_memories → TS clear()
import { Context, Effect } from "effect"
import {
  MemoryError,
  type MemoryEntry,
  type MemoryJsonFile,
  type MemoryListOptions,
  type MemoryScope,
} from "./types"

/**
 * MemoryService — 跨会话持久记忆核心服务。
 *
 * 对应 Python MemoryManager：
 * - 提供 key-based 的记忆 CRUD（add/get/list/delete）
 * - 支持 project / general 双作用域（对应 Python 双层存储）
 * - 持久化由 Layer 实现（Drizzle SQLite memories 表，ADR-027）
 * - 并发安全由 SQLite WAL + busy_timeout 保证（替代 Python filelock）
 *
 * 与 Python 的关键差异：
 * - 访问方式从 index-based 改为 key-based（语义更清晰，避免索引漂移）
 * - add 对同一 key 执行 upsert（Python 是 append-only）
 * - 删除按 key 而非 index（避免删除后索引错位）
 */
export class MemoryService extends Context.Tag("MemoryService")<
  MemoryService,
  {
    /**
     * 添加或更新一条记忆（upsert 语义）。
     * 对应 Python: save_project_memory / save_global_memory
     *
     * 若 key 已存在则更新 content/updatedAt；否则插入新条目。
     * scope 默认为 "project"，workspaceRoot 默认为 Layer 配置的工作区。
     */
    readonly add: (
      key: string,
      content: string,
      opts?: {
        readonly scope?: MemoryScope
        readonly workspaceRoot?: string
        readonly tags?: ReadonlyArray<string>
      },
    ) => Effect.Effect<void, MemoryError>

    /**
     * 按 key 获取单条记忆。
     * 对应 Python: list_memories()["project"][index] 的查找语义
     *
     * 未找到返回 null（对应 Python 索引越界时的隐式 None）。
     */
    readonly get: (key: string) => Effect.Effect<MemoryEntry | null, MemoryError>

    /**
     * 列出记忆，可按作用域/工作区过滤。
     * 对应 Python: list_memories()（返回 { project: [...], global: [...] }）
     *
     * 未提供过滤选项时返回所有记忆，按 createdAt 升序。
     */
    readonly list: (
      opts?: MemoryListOptions,
    ) => Effect.Effect<ReadonlyArray<MemoryEntry>, MemoryError>

    /**
     * 按 key 删除一条记忆。
     * 对应 Python: delete_project_memory / delete_global_memory
     *
     * key 不存在时视为成功（幂等）。
     */
    readonly delete: (key: string) => Effect.Effect<void, MemoryError>

    /**
     * 清除所有记忆（或按作用域清除）。
     * 对应 Python: clear_all_memories
     */
    readonly clear: (
      opts?: { readonly scope?: MemoryScope },
    ) => Effect.Effect<void, MemoryError>

    /**
     * 渲染所有记忆为文本（用于注入 system prompt）。
     * 对应 Python: get_all_memories_text
     *
     * 输出格式与 Python 一致：
     * ```
     * [Project Memory]
     * - <content>
     * [Global Memory]
     * - <content>
     * ```
     */
    readonly renderAllText: () => Effect.Effect<string, MemoryError>

    /**
     * 渲染记忆为人类可读 Markdown（T8.2: 用于 `/memory list` 命令显示）。
     *
     * 与 renderAllText 的差异：
     * - renderAllText: 紧凑文本格式，用于注入 system prompt
     * - renderMarkdown: 结构化 Markdown 格式，含 key/tags/时间戳，用于人类阅读
     *
     * 输出格式示例：
     * ```markdown
     * # Memory
     *
     * ## Project Memory
     *
     * - **key1**: content1
     *   - Tags: tag1, tag2
     *   - Created: 2026-01-01T00:00:00.000Z
     *   - Updated: 2026-01-02T00:00:00.000Z
     *
     * ## Global Memory
     *
     * - **key2**: content2
     *   - Tags: (none)
     *   - Created: 2026-01-01T00:00:00.000Z
     * ```
     */
    readonly renderMarkdown: (
      opts?: MemoryListOptions,
    ) => Effect.Effect<string, MemoryError>

    /**
     * 导出记忆为 memories.json 格式（T8.1: 统一 JSON 格式）。
     *
     * 返回 JSON 字符串（snake_case 字段名，对应 MemoryJsonEntry schema）。
     * 可选过滤作用域/工作区。
     *
     * 用于：
     * - 人类可导出查看 / 跨机器迁移
     * - 与旧 Python memories.json 互操作
     */
    readonly exportToJson: (
      opts?: MemoryListOptions,
    ) => Effect.Effect<string, MemoryError>

    /**
     * 从 memories.json 格式导入记忆（T8.1: 统一 JSON 格式）。
     *
     * 解析 JSON 字符串并 upsert 到 SQLite（按 key 去重）。
     * 返回导入的条目数。
     */
    readonly importFromJson: (
      json: string,
    ) => Effect.Effect<number, MemoryError>
  }
>() {}

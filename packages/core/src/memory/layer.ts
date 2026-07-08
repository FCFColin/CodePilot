// MemoryLive Layer 实现
// 对应 Python: codepilot/memory/manager.py(MemoryManager) + store.py(MemoryStore)
// 全盘 Effect-TS（ADR-024）：Layer.scoped + acquireRelease 管理 libsql client 生命周期 + 闭包状态
// 全盘 Drizzle（ADR-027）：memories 表持久化，filelock → SQLite WAL + busy_timeout
//
// 并发模型（替代 Python filelock.FileLock）:
// - SQLite WAL 模式：读写不互斥，提高并发吞吐
// - busy_timeout=5000ms：遇到锁冲突时自动重试，替代 filelock 的阻塞等待
// - key 列 UNIQUE 约束 + INSERT ... ON CONFLICT DO UPDATE：原子 upsert，无需外部锁
// - 单条 DELETE WHERE key=?：原子操作，无需外部锁
import { Effect, Layer } from "effect"
import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core"
import { drizzle } from "drizzle-orm/libsql"
import { createClient, type Client } from "@libsql/client"
import { MemoryService } from "./service"
import {
  DEFAULT_MEMORY_SCOPE,
  MEMORY_SCHEMA_VERSION,
  SQLITE_BUSY_TIMEOUT_MS,
  MemoryError,
  type MemoryEntry,
  type MemoryJsonEntry,
  type MemoryListOptions,
  type MemoryScope,
} from "./types"

// ============================================================================
// Drizzle Schema（ADR-027：memory 模块自有表，不修改共享 db/schema.ts）
// ============================================================================

/**
 * 记忆表（对应 Python memories 表 + JSON 文件存储的合并）。
 *
 * 与 Python 双层存储的差异：
 * - Python: SQLite memories 表（有 db 时）或 .codepilot/memories.json（无 db 时 fallback）
 * - TS: 统一为 Drizzle memories 表，JSON fallback 移除（ADR-027 全盘 Drizzle）
 *
 * 与 Python 表结构的一致性：
 * - id / text(→content) / scope / workspace_root / schema_version 字段保留
 * - 新增 key（唯一，支持 key-based 访问）、updated_at、tags（JSON 字符串）
 */
export const memories = sqliteTable("memories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  key: text("key").notNull().unique(),
  content: text("content").notNull(),
  scope: text("scope").notNull(),
  workspace_root: text("workspace_root"),
  created_at: text("created_at").notNull(),
  updated_at: text("updated_at").notNull(),
  schema_version: integer("schema_version").notNull().default(MEMORY_SCHEMA_VERSION),
  tags: text("tags"), // JSON 序列化的 string[]
})

type MemoryDb = ReturnType<typeof drizzle<{ memories: typeof memories }>>

// ============================================================================
// 数据库初始化（WAL + busy_timeout，替代 Python filelock）
// ============================================================================

/**
 * 创建并初始化 memory 模块专用 Drizzle 实例。
 *
 * 并发控制（替代 Python filelock.FileLock）：
 * - `PRAGMA journal_mode=WAL`：写前日志，读写不互斥
 * - `PRAGMA busy_timeout=${SQLITE_BUSY_TIMEOUT_MS}`：锁冲突时自动重试
 * - `PRAGMA synchronous=NORMAL`：WAL 模式下安全且更快
 */
function createMemoryDb(url = "file::memory:"): { db: MemoryDb; client: Client } {
  const client = createClient({ url })
  return { db: drizzle(client, { schema: { memories } }), client }
}

/** 初始化表结构与 PRAGMA（幂等）。 */
async function initSchema(client: Client): Promise<void> {
  // 并发控制 PRAGMA（替代 filelock）
  // libsql execute() 仅支持单语句，逐条执行
  await client.execute(`PRAGMA journal_mode=WAL;`)
  await client.execute(`PRAGMA busy_timeout=${SQLITE_BUSY_TIMEOUT_MS};`)
  await client.execute(`PRAGMA synchronous=NORMAL;`)
  // 表结构（对应 Python memories 表，扩展 key/updated_at/tags 字段）
  await client.execute(
    `CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key TEXT NOT NULL UNIQUE,
      content TEXT NOT NULL,
      scope TEXT NOT NULL,
      workspace_root TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      schema_version INTEGER NOT NULL DEFAULT ${MEMORY_SCHEMA_VERSION},
      tags TEXT
    );`,
  )
  // 索引：按 scope + workspace_root 过滤（对应 Python SELECT WHERE scope=? AND workspace_root=?）
  await client.execute(
    `CREATE INDEX IF NOT EXISTS idx_memories_scope_workspace ON memories(scope, workspace_root);`,
  )
}

// ============================================================================
// 辅助函数
// ============================================================================

/** 将 DB 行映射为 MemoryEntry（对应 Python dict(row) → MemoryEntry）。 */
function rowToEntry(row: Record<string, unknown>): MemoryEntry {
  return {
    id: row.id as number,
    key: row.key as string,
    content: row.content as string,
    scope: row.scope as MemoryScope,
    workspaceRoot: (row.workspace_root as string | null) ?? null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    schemaVersion: row.schema_version as number,
    tags: row.tags ? (JSON.parse(row.tags as string) as string[]) : [],
  }
}

/** 将 tags 序列化为 JSON 字符串（SQLite 存储）。 */
function serializeTags(tags: ReadonlyArray<string> | undefined): string | null {
  if (!tags || tags.length === 0) return null
  return JSON.stringify(tags)
}

// ============================================================================
// JSON 格式转换辅助（T8.1: memories.json 统一 JSON 格式）
// ============================================================================

/** 将 MemoryEntry 转换为 JSON 格式条目（snake_case，对应 MemoryJsonEntry）。 */
function entryToJson(entry: MemoryEntry): MemoryJsonEntry {
  return {
    key: entry.key,
    content: entry.content,
    scope: entry.scope,
    workspace_root: entry.workspaceRoot,
    created_at: entry.createdAt,
    updated_at: entry.updatedAt,
    schema_version: entry.schemaVersion,
    tags: entry.tags,
  }
}

// ============================================================================
// MemoryLive Layer
// ============================================================================

export interface MemoryLiveOptions {
  /** 工作区根路径（对应 Python workspace_root，用于 scope=project 的记忆） */
  readonly workspaceRoot?: string
  /** libsql 数据库 URL；默认内存库（测试用） */
  readonly dbUrl?: string
}

/**
 * MemoryLive — 生产 Layer。
 *
 * 状态：无闭包可变状态（所有状态持久化到 Drizzle，与 Python MemoryManager 的内存缓存不同）。
 * 持久化：Drizzle libsql（ADR-027），WAL 模式 + busy_timeout 替代 filelock。
 */
export const MemoryLive = (options: MemoryLiveOptions = {}): Layer.Layer<MemoryService, MemoryError> =>
  Layer.scoped(
    MemoryService,
    Effect.gen(function* () {
      const workspaceRoot = options.workspaceRoot ?? process.cwd()
      const dbUrl = options.dbUrl ?? "file::memory:"

      // acquireRelease: 创建 memory 专用 libsql client (MemoryLive 拥有独立 client,
      // 不共享 DrizzleDbService) 并在 scope 关闭时释放, 避免连接泄漏
      const { client } = yield* Effect.acquireRelease(
        Effect.sync(() => createMemoryDb(dbUrl)),
        ({ client }) => Effect.sync(() => client.close()),
      )
      yield* Effect.tryPromise({
        try: () => initSchema(client),
        catch: (e) =>
          new MemoryError({ message: "Memory 数据库初始化失败", cause: e }),
      })

      return MemoryService.of({
        // ---------------------------------------------------------------------
        // add: upsert 语义（INSERT ... ON CONFLICT DO UPDATE）
        // 对应 Python: save_project_memory / save_global_memory
        // ---------------------------------------------------------------------
        add: (key, content, opts) =>
          Effect.gen(function* () {
            const scope = opts?.scope ?? DEFAULT_MEMORY_SCOPE
            const wsRoot = opts?.workspaceRoot ?? (scope === "project" ? workspaceRoot : null)
            const tags = serializeTags(opts?.tags)
            const now = new Date().toISOString()

            yield* Effect.tryPromise({
              try: async () => {
                await client.execute({
                  sql: `INSERT INTO memories (key, content, scope, workspace_root, created_at, updated_at, schema_version, tags)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT(key) DO UPDATE SET
                          content = excluded.content,
                          scope = excluded.scope,
                          workspace_root = excluded.workspace_root,
                          updated_at = excluded.updated_at,
                          tags = excluded.tags`,
                  args: [key, content, scope, wsRoot, now, now, MEMORY_SCHEMA_VERSION, tags],
                })
              },
              catch: (e) => new MemoryError({ message: `添加记忆失败: ${key}`, cause: e }),
            })
          }),

        // ---------------------------------------------------------------------
        // get: 按 key 查询单条
        // 对应 Python: list_memories()["project"][index] 的查找语义
        // ---------------------------------------------------------------------
        get: (key) =>
          Effect.gen(function* () {
            const result = yield* Effect.tryPromise({
              try: async () =>
                client.execute({
                  sql: `SELECT * FROM memories WHERE key = ? LIMIT 1`,
                  args: [key],
                }),
              catch: (e) => new MemoryError({ message: `查询记忆失败: ${key}`, cause: e }),
            })
            if (result.rows.length === 0) return null
            return rowToEntry(result.rows[0] as unknown as Record<string, unknown>)
          }),

        // ---------------------------------------------------------------------
        // list: 按 scope/workspaceRoot 过滤
        // 对应 Python: list_memories()（返回 { project: [...], global: [...] }）
        // ---------------------------------------------------------------------
        list: (opts?: MemoryListOptions) =>
          Effect.gen(function* () {
            const scope = opts?.scope
            const wsRoot = opts?.workspaceRoot

            const result = yield* Effect.tryPromise({
              try: async () => {
                if (scope && wsRoot) {
                  return client.execute({
                    sql: `SELECT * FROM memories WHERE scope = ? AND workspace_root = ? ORDER BY created_at ASC`,
                    args: [scope, wsRoot],
                  })
                }
                if (scope) {
                  return client.execute({
                    sql: `SELECT * FROM memories WHERE scope = ? ORDER BY created_at ASC`,
                    args: [scope],
                  })
                }
                return client.execute({
                  sql: `SELECT * FROM memories ORDER BY created_at ASC`,
                  args: [],
                })
              },
              catch: (e) => new MemoryError({ message: "列出记忆失败", cause: e }),
            })

            return result.rows.map((row) =>
              rowToEntry(row as unknown as Record<string, unknown>),
            )
          }),

        // ---------------------------------------------------------------------
        // delete: 按 key 删除（幂等）
        // 对应 Python: delete_project_memory / delete_global_memory
        // ---------------------------------------------------------------------
        delete: (key) =>
          Effect.gen(function* () {
            yield* Effect.tryPromise({
              try: async () =>
                client.execute({
                  sql: `DELETE FROM memories WHERE key = ?`,
                  args: [key],
                }),
              catch: (e) => new MemoryError({ message: `删除记忆失败: ${key}`, cause: e }),
            })
          }),

        // ---------------------------------------------------------------------
        // clear: 清除所有或按 scope 清除
        // 对应 Python: clear_all_memories
        // ---------------------------------------------------------------------
        clear: (opts) =>
          Effect.gen(function* () {
            const scope = opts?.scope
            yield* Effect.tryPromise({
              try: async () => {
                if (scope) {
                  await client.execute({
                    sql: `DELETE FROM memories WHERE scope = ?`,
                    args: [scope],
                  })
                } else {
                  await client.execute({ sql: `DELETE FROM memories`, args: [] })
                }
              },
              catch: (e) => new MemoryError({ message: "清除记忆失败", cause: e }),
            })
          }),

        // ---------------------------------------------------------------------
        // renderAllText: 渲染为文本（注入 system prompt 用）
        // 对应 Python: get_all_memories_text
        // ---------------------------------------------------------------------
        renderAllText: () =>
          Effect.gen(function* () {
            const result = yield* Effect.tryPromise({
              try: async () =>
                client.execute({
                  sql: `SELECT * FROM memories ORDER BY scope ASC, created_at ASC`,
                  args: [],
                }),
              catch: (e) => new MemoryError({ message: "渲染记忆文本失败", cause: e }),
            })

            const projectEntries: MemoryEntry[] = []
            const generalEntries: MemoryEntry[] = []
            for (const row of result.rows) {
              const entry = rowToEntry(row as unknown as Record<string, unknown>)
              if (entry.scope === "project") projectEntries.push(entry)
              else generalEntries.push(entry)
            }

            const parts: string[] = []
            if (projectEntries.length > 0) {
              parts.push("[Project Memory]")
              for (const m of projectEntries) parts.push(`- ${m.content}`)
            }
            if (generalEntries.length > 0) {
              parts.push("[Global Memory]")
              for (const gm of generalEntries) parts.push(`- ${gm.content}`)
            }
            return parts.join("\n")
          }),

        // ---------------------------------------------------------------------
        // renderMarkdown: 渲染为人类可读 Markdown（T8.2）
        // 用于 /memory list 命令显示，含 key/tags/时间戳
        // ---------------------------------------------------------------------
        renderMarkdown: (opts?: MemoryListOptions) =>
          Effect.gen(function* () {
            const scope = opts?.scope
            const wsRoot = opts?.workspaceRoot

            const result = yield* Effect.tryPromise({
              try: async () => {
                if (scope && wsRoot) {
                  return client.execute({
                    sql: `SELECT * FROM memories WHERE scope = ? AND workspace_root = ? ORDER BY created_at ASC`,
                    args: [scope, wsRoot],
                  })
                }
                if (scope) {
                  return client.execute({
                    sql: `SELECT * FROM memories WHERE scope = ? ORDER BY created_at ASC`,
                    args: [scope],
                  })
                }
                return client.execute({
                  sql: `SELECT * FROM memories ORDER BY scope ASC, created_at ASC`,
                  args: [],
                })
              },
              catch: (e) => new MemoryError({ message: "渲染 Markdown 失败", cause: e }),
            })

            const projectEntries: MemoryEntry[] = []
            const generalEntries: MemoryEntry[] = []
            for (const row of result.rows) {
              const entry = rowToEntry(row as unknown as Record<string, unknown>)
              if (entry.scope === "project") projectEntries.push(entry)
              else generalEntries.push(entry)
            }

            if (projectEntries.length === 0 && generalEntries.length === 0) {
              return "(no memory entries)"
            }

            const parts: string[] = ["# Memory", ""]

            const renderEntry = (e: MemoryEntry): string => {
              const lines: string[] = []
              lines.push(`- **${e.key}**: ${e.content}`)
              lines.push(`  - Tags: ${e.tags.length > 0 ? e.tags.join(", ") : "(none)"}`)
              lines.push(`  - Created: ${e.createdAt}`)
              lines.push(`  - Updated: ${e.updatedAt}`)
              return lines.join("\n")
            }

            if (projectEntries.length > 0) {
              parts.push("## Project Memory")
              parts.push("")
              for (const e of projectEntries) parts.push(renderEntry(e))
              parts.push("")
            }
            if (generalEntries.length > 0) {
              parts.push("## Global Memory")
              parts.push("")
              for (const e of generalEntries) parts.push(renderEntry(e))
              parts.push("")
            }
            return parts.join("\n").trimEnd()
          }),

        // ---------------------------------------------------------------------
        // exportToJson: 导出为 memories.json 格式（T8.1）
        // ---------------------------------------------------------------------
        exportToJson: (opts?: MemoryListOptions) =>
          Effect.gen(function* () {
            const scope = opts?.scope
            const wsRoot = opts?.workspaceRoot

            const result = yield* Effect.tryPromise({
              try: async () => {
                if (scope && wsRoot) {
                  return client.execute({
                    sql: `SELECT * FROM memories WHERE scope = ? AND workspace_root = ? ORDER BY created_at ASC`,
                    args: [scope, wsRoot],
                  })
                }
                if (scope) {
                  return client.execute({
                    sql: `SELECT * FROM memories WHERE scope = ? ORDER BY created_at ASC`,
                    args: [scope],
                  })
                }
                return client.execute({
                  sql: `SELECT * FROM memories ORDER BY created_at ASC`,
                  args: [],
                })
              },
              catch: (e) => new MemoryError({ message: "导出 JSON 失败", cause: e }),
            })

            const entries = result.rows.map((row) =>
              entryToJson(rowToEntry(row as unknown as Record<string, unknown>)),
            )
            return JSON.stringify(entries, null, 2)
          }),

        // ---------------------------------------------------------------------
        // importFromJson: 从 memories.json 格式导入（T8.1）
        // ---------------------------------------------------------------------
        importFromJson: (json: string) =>
          Effect.gen(function* () {
            let parsed: unknown
            try {
              parsed = JSON.parse(json)
            } catch (e) {
              return yield* Effect.fail(
                new MemoryError({ message: `JSON 解析失败: ${String(e)}`, cause: e }),
              )
            }

            if (!Array.isArray(parsed)) {
              return yield* Effect.fail(
                new MemoryError({ message: "JSON 根必须为数组" }),
              )
            }

            let count = 0
            for (const raw of parsed) {
              if (typeof raw !== "object" || raw === null) continue
              const entry = raw as Record<string, unknown>
              const key = entry.key
              const content = entry.content
              if (typeof key !== "string" || typeof content !== "string") continue

              const entryScope = (typeof entry.scope === "string" ? entry.scope : "project") as MemoryScope
              const wsRoot = typeof entry.workspace_root === "string" ? entry.workspace_root : (entryScope === "project" ? workspaceRoot : null)
              const tagsRaw = Array.isArray(entry.tags) ? (entry.tags as unknown[]).filter((t): t is string => typeof t === "string") : []
              const tags = serializeTags(tagsRaw)
              const now = typeof entry.created_at === "string" ? entry.created_at : new Date().toISOString()
              const updatedAt = typeof entry.updated_at === "string" ? entry.updated_at : now

              yield* Effect.tryPromise({
                try: async () => {
                  await client.execute({
                    sql: `INSERT INTO memories (key, content, scope, workspace_root, created_at, updated_at, schema_version, tags)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                          ON CONFLICT(key) DO UPDATE SET
                            content = excluded.content,
                            scope = excluded.scope,
                            workspace_root = excluded.workspace_root,
                            updated_at = excluded.updated_at,
                            tags = excluded.tags`,
                    args: [key, content, entryScope, wsRoot, now, updatedAt, MEMORY_SCHEMA_VERSION, tags],
                  })
                },
                catch: (e) => new MemoryError({ message: `导入记忆失败: ${key}`, cause: e }),
              })
              count++
            }
            return count
          }),
      })
    }),
  )

// ============================================================================
// 测试用 Layer（内存库，每次新建独立实例）
// ============================================================================

export const MemoryTestLive = (options: Omit<MemoryLiveOptions, "dbUrl"> = {}): Layer.Layer<MemoryService, MemoryError> =>
  // file::memory: (无 cache=shared) 每个客户端实例独立私有内存库，保证测试隔离
  // （与 context 模块 ContextTestLive 模式一致）
  MemoryLive({ ...options, dbUrl: "file::memory:" })

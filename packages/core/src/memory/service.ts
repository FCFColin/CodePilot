// MemoryService Effect Service + MemoryLive Layer 实现
// 对应 Python: codepilot/memory/manager.py(MemoryManager) + store.py(MemoryStore)
// 全盘 Effect-TS（ADR-024）：Layer.scoped + acquireRelease 管理 libsql client 生命周期 + 闭包状态
// 全盘 Drizzle（ADR-027）：memories 表持久化，filelock → SQLite WAL + busy_timeout
//
// 并发模型（替代 Python filelock.FileLock）:
// - SQLite WAL 模式：读写不互斥，提高并发吞吐
// - busy_timeout=5000ms：遇到锁冲突时自动重试，替代 filelock 的阻塞等待
// - key 列 UNIQUE 约束 + INSERT ... ON CONFLICT DO UPDATE：原子 upsert，无需外部锁
// - 单条 DELETE WHERE key=?：原子操作，无需外部锁
import { Context, Effect, Layer } from "effect"
import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core"
import { drizzle } from "drizzle-orm/libsql"
import { createClient, type Client } from "@libsql/client"
import {
  DEFAULT_MEMORY_SCOPE,
  MEMORY_SCHEMA_VERSION,
  SQLITE_BUSY_TIMEOUT_MS,
  MemoryError,
  type MemoryEntry,
  type MemoryJsonEntry,
  type MemoryJsonFile,
  type MemoryListOptions,
  type MemoryScope,
} from "./types"

// ============================================================================
// Drizzle Schema（ADR-027：memory 模块自有表，不修改共享 db/schema.ts）
// ============================================================================

const memories = sqliteTable("memories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  key: text("key").notNull().unique(),
  content: text("content").notNull(),
  scope: text("scope").notNull(),
  workspace_root: text("workspace_root"),
  created_at: text("created_at").notNull(),
  updated_at: text("updated_at").notNull(),
  schema_version: integer("schema_version").notNull().default(MEMORY_SCHEMA_VERSION),
  tags: text("tags"),
})

type MemoryDb = ReturnType<typeof drizzle<{ memories: typeof memories }>>

function createMemoryDb(url = "file::memory:"): { db: MemoryDb; client: Client } {
  const client = createClient({ url })
  return { db: drizzle(client, { schema: { memories } }), client }
}

async function initSchema(client: Client): Promise<void> {
  await client.execute(`PRAGMA journal_mode=WAL;`)
  await client.execute(`PRAGMA busy_timeout=${SQLITE_BUSY_TIMEOUT_MS};`)
  await client.execute(`PRAGMA synchronous=NORMAL;`)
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
  await client.execute(
    `CREATE INDEX IF NOT EXISTS idx_memories_scope_workspace ON memories(scope, workspace_root);`,
  )
}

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

function serializeTags(tags: ReadonlyArray<string> | undefined): string | null {
  if (!tags || tags.length === 0) return null
  return JSON.stringify(tags)
}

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
// MemoryService — 跨会话持久记忆核心服务。
// ============================================================================

export class MemoryService extends Context.Tag("MemoryService")<
  MemoryService,
  {
    readonly add: (
      key: string,
      content: string,
      opts?: {
        readonly scope?: MemoryScope
        readonly workspaceRoot?: string
        readonly tags?: ReadonlyArray<string>
      },
    ) => Effect.Effect<void, MemoryError>

    readonly get: (key: string) => Effect.Effect<MemoryEntry | null, MemoryError>

    readonly list: (
      opts?: MemoryListOptions,
    ) => Effect.Effect<ReadonlyArray<MemoryEntry>, MemoryError>

    readonly delete: (key: string) => Effect.Effect<void, MemoryError>

    readonly clear: (
      opts?: { readonly scope?: MemoryScope },
    ) => Effect.Effect<void, MemoryError>

    readonly renderAllText: () => Effect.Effect<string, MemoryError>

    readonly renderMarkdown: (
      opts?: MemoryListOptions,
    ) => Effect.Effect<string, MemoryError>

    readonly exportToJson: (
      opts?: MemoryListOptions,
    ) => Effect.Effect<string, MemoryError>

    readonly importFromJson: (
      json: string,
    ) => Effect.Effect<number, MemoryError>
  }
>() {}

// ============================================================================
// MemoryLive Layer
// ============================================================================

export interface MemoryLiveOptions {
  readonly workspaceRoot?: string
  readonly dbUrl?: string
}

export const MemoryLive = (options: MemoryLiveOptions = {}): Layer.Layer<MemoryService, MemoryError> =>
  Layer.scoped(
    MemoryService,
    Effect.gen(function* () {
      const workspaceRoot = options.workspaceRoot ?? process.cwd()
      const dbUrl = options.dbUrl ?? "file:memory:"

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

export const MemoryTestLive = (options: Omit<MemoryLiveOptions, "dbUrl"> = {}): Layer.Layer<MemoryService, MemoryError> =>
  MemoryLive({ ...options, dbUrl: "file::memory:" })

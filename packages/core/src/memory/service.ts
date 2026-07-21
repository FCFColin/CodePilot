// MemoryService Effect Service + MemoryLive Layer 实现
// 全盘 Effect-TS（ADR-024）：Layer.scoped + acquireRelease 管理 libsql client 生命周期 + 闭包状态
// 全盘 Drizzle（ADR-027）：memory 表持久化，filelock → SQLite WAL + busy_timeout
//
// 并发模型（替代 Python filelock.FileLock）:
// - SQLite WAL 模式：读写不互斥，提高并发吞吐
// - busy_timeout=5000ms：遇到锁冲突时自动重试，替代 filelock 的阻塞等待
// - key 列 UNIQUE 约束 + INSERT ... ON CONFLICT DO UPDATE：原子 upsert，无需外部锁
// - 单条 DELETE WHERE key=?：原子操作，无需外部锁
import { Context, Effect, Either, Layer } from 'effect';
import { createClient, type Client } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { schema, runMigrations } from '@codepilot/db';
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
} from './types';

// ============================================================================
// Drizzle Schema — 已集中到 db/schema.ts（Task 2.1），memory 表定义不再本地维护
// ============================================================================

function createMemoryClient(url = 'file::memory:'): Client {
  return createClient({ url });
}

async function initSchema(client: Client): Promise<void> {
  await client.execute(`PRAGMA journal_mode=WAL;`);
  await client.execute(`PRAGMA busy_timeout=${SQLITE_BUSY_TIMEOUT_MS};`);
  await client.execute(`PRAGMA synchronous=NORMAL;`);
  // 表结构由 drizzle migrations 创建（20260127222353_familiar_lady_ursula.sql + 0001_add_scheduler_memories_repomap_context.sql）
  const db = drizzle(client, { schema });
  await runMigrations(db);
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
    tags: row.tags_json ? (JSON.parse(row.tags_json as string) as string[]) : [],
  };
}

function serializeTags(tags: ReadonlyArray<string> | undefined): string {
  if (!tags || tags.length === 0) return '[]';
  return JSON.stringify(tags);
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
  };
}

// ============================================================================
// DB 查询/写入辅助 (Phase 3.7: 消除 list/renderMarkdown/exportToJson 间的查询重复)
// ============================================================================

/** 按 scope/workspaceRoot 过滤查询记忆条目 (ORDER BY created_at ASC). */
function queryEntries(
  client: Client,
  opts: MemoryListOptions | undefined,
  errorMessage: string,
): Effect.Effect<ReadonlyArray<MemoryEntry>, MemoryError> {
  return Effect.gen(function* () {
    const scope = opts?.scope;
    const wsRoot = opts?.workspaceRoot;
    const result = yield* Effect.tryPromise({
      try: async () => {
        if (scope && wsRoot) {
          return client.execute({
            sql: `SELECT * FROM memory WHERE scope = ? AND workspace_root = ? ORDER BY created_at ASC`,
            args: [scope, wsRoot],
          });
        }
        if (scope) {
          return client.execute({
            sql: `SELECT * FROM memory WHERE scope = ? ORDER BY created_at ASC`,
            args: [scope],
          });
        }
        return client.execute({
          sql: `SELECT * FROM memory ORDER BY created_at ASC`,
          args: [],
        });
      },
      catch: (e) => new MemoryError({ message: errorMessage, cause: e }),
    });
    return result.rows.map((row) => rowToEntry(row as unknown as Record<string, unknown>));
  });
}

/** upsert 记忆条目 (INSERT ... ON CONFLICT DO UPDATE, 原子操作). */
function upsertEntry(
  client: Client,
  params: {
    readonly key: string;
    readonly content: string;
    readonly scope: MemoryScope;
    readonly wsRoot: string | null;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly tags: string;
  },
  errorPrefix: string,
): Effect.Effect<void, MemoryError> {
  return Effect.tryPromise({
    try: async () => {
      await client.execute({
        sql: `INSERT INTO memory (key, content, scope, workspace_root, created_at, updated_at, schema_version, tags_json)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(key) DO UPDATE SET
                content = excluded.content,
                scope = excluded.scope,
                workspace_root = excluded.workspace_root,
                updated_at = excluded.updated_at,
                tags_json = excluded.tags_json`,
        args: [
          params.key,
          params.content,
          params.scope,
          params.wsRoot,
          params.createdAt,
          params.updatedAt,
          MEMORY_SCHEMA_VERSION,
          params.tags,
        ],
      });
    },
    catch: (e) => new MemoryError({ message: `${errorPrefix}: ${params.key}`, cause: e }),
  });
}

// ============================================================================
// MemoryRenderer — 纯函数渲染模块 (Phase 3.7: 从 MemoryLive 抽出)
// ============================================================================

const MemoryRenderer = {
  /** 渲染全部记忆为纯文本 (Project Memory / Global Memory 分组). */
  renderAllText(entries: ReadonlyArray<MemoryEntry>): string {
    const projectEntries: MemoryEntry[] = [];
    const generalEntries: MemoryEntry[] = [];
    for (const entry of entries) {
      if (entry.scope === 'project') projectEntries.push(entry);
      else generalEntries.push(entry);
    }
    const parts: string[] = [];
    if (projectEntries.length > 0) {
      parts.push('[Project Memory]');
      for (const m of projectEntries) parts.push(`- ${m.content}`);
    }
    if (generalEntries.length > 0) {
      parts.push('[Global Memory]');
      for (const gm of generalEntries) parts.push(`- ${gm.content}`);
    }
    return parts.join('\n');
  },

  /** 渲染记忆为 Markdown 格式 (含 key/tags/created/updated 元数据). */
  renderMarkdown(entries: ReadonlyArray<MemoryEntry>): string {
    const projectEntries: MemoryEntry[] = [];
    const generalEntries: MemoryEntry[] = [];
    for (const entry of entries) {
      if (entry.scope === 'project') projectEntries.push(entry);
      else generalEntries.push(entry);
    }
    if (projectEntries.length === 0 && generalEntries.length === 0) {
      return '(no memory entries)';
    }
    const parts: string[] = ['# Memory', ''];
    const renderEntry = (e: MemoryEntry): string => {
      const lines: string[] = [];
      lines.push(`- **${e.key}**: ${e.content}`);
      lines.push(`  - Tags: ${e.tags.length > 0 ? e.tags.join(', ') : '(none)'}`);
      lines.push(`  - Created: ${e.createdAt}`);
      lines.push(`  - Updated: ${e.updatedAt}`);
      return lines.join('\n');
    };
    if (projectEntries.length > 0) {
      parts.push('## Project Memory');
      parts.push('');
      for (const e of projectEntries) parts.push(renderEntry(e));
      parts.push('');
    }
    if (generalEntries.length > 0) {
      parts.push('## Global Memory');
      parts.push('');
      for (const e of generalEntries) parts.push(renderEntry(e));
      parts.push('');
    }
    return parts.join('\n').trimEnd();
  },
};

// ============================================================================
// MemorySerializer — 纯函数序列化模块 (Phase 3.7: 从 MemoryLive 抽出)
// ============================================================================

interface SerializedMemoryEntry {
  readonly key: string;
  readonly content: string;
  readonly scope: MemoryScope;
  readonly wsRoot: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly tags: string[];
}

const MemorySerializer = {
  /** 将记忆条目数组序列化为 JSON 字符串. */
  toJson(entries: ReadonlyArray<MemoryEntry>): string {
    return JSON.stringify(entries.map(entryToJson), null, 2);
  },

  /** 解析 JSON 字符串为验证后的记忆条目数组 (纯函数, 不执行 DB 操作). */
  parseJsonInput(
    json: string,
    workspaceRoot: string,
  ): Either.Either<SerializedMemoryEntry[], { readonly message: string; readonly cause: unknown }> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch (e) {
      return Either.left({ message: `JSON 解析失败: ${String(e)}`, cause: e });
    }
    if (!Array.isArray(parsed)) {
      return Either.left({ message: 'JSON 根必须为数组', cause: undefined });
    }
    const entries: SerializedMemoryEntry[] = [];
    for (const raw of parsed) {
      if (typeof raw !== 'object' || raw === null) continue;
      const entry = raw as Record<string, unknown>;
      const key = entry.key;
      const content = entry.content;
      if (typeof key !== 'string' || typeof content !== 'string') continue;
      const scope = (typeof entry.scope === 'string' ? entry.scope : 'project') as MemoryScope;
      const wsRoot =
        typeof entry.workspace_root === 'string'
          ? entry.workspace_root
          : scope === 'project'
            ? workspaceRoot
            : null;
      const tagsRaw = Array.isArray(entry.tags)
        ? (entry.tags as unknown[]).filter((t): t is string => typeof t === 'string')
        : [];
      const createdAt =
        typeof entry.created_at === 'string' ? entry.created_at : new Date().toISOString();
      const updatedAt = typeof entry.updated_at === 'string' ? entry.updated_at : createdAt;
      entries.push({ key, content, scope, wsRoot, createdAt, updatedAt, tags: tagsRaw });
    }
    return Either.right(entries);
  },
};

// ============================================================================
// MemoryService — 跨会话持久记忆核心服务。
// ============================================================================

export class MemoryService extends Context.Tag('MemoryService')<
  MemoryService,
  {
    readonly add: (
      key: string,
      content: string,
      opts?: {
        readonly scope?: MemoryScope;
        readonly workspaceRoot?: string;
        readonly tags?: ReadonlyArray<string>;
      },
    ) => Effect.Effect<void, MemoryError>;

    readonly get: (key: string) => Effect.Effect<MemoryEntry | null, MemoryError>;

    readonly list: (
      opts?: MemoryListOptions,
    ) => Effect.Effect<ReadonlyArray<MemoryEntry>, MemoryError>;

    readonly delete: (key: string) => Effect.Effect<void, MemoryError>;

    readonly clear: (opts?: { readonly scope?: MemoryScope }) => Effect.Effect<void, MemoryError>;

    readonly renderAllText: () => Effect.Effect<string, MemoryError>;

    readonly renderMarkdown: (opts?: MemoryListOptions) => Effect.Effect<string, MemoryError>;

    readonly exportToJson: (opts?: MemoryListOptions) => Effect.Effect<string, MemoryError>;

    readonly importFromJson: (json: string) => Effect.Effect<number, MemoryError>;
  }
>() {}

// ============================================================================
// MemoryLive Layer
// ============================================================================

export interface MemoryLiveOptions {
  readonly workspaceRoot?: string;
  readonly dbUrl?: string;
}

export const MemoryLive = (
  options: MemoryLiveOptions = {},
): Layer.Layer<MemoryService, MemoryError> =>
  Layer.scoped(
    MemoryService,
    Effect.gen(function* () {
      const workspaceRoot = options.workspaceRoot ?? process.cwd();
      const dbUrl = options.dbUrl ?? 'file::memory:';

      const client = yield* Effect.acquireRelease(
        Effect.sync(() => createMemoryClient(dbUrl)),
        (client) => Effect.sync(() => client.close()),
      );
      yield* Effect.tryPromise({
        try: () => initSchema(client),
        catch: (e) => new MemoryError({ message: 'Memory 数据库初始化失败', cause: e }),
      });

      return MemoryService.of({
        add: (key, content, opts) =>
          Effect.gen(function* () {
            const scope = opts?.scope ?? DEFAULT_MEMORY_SCOPE;
            const wsRoot = opts?.workspaceRoot ?? (scope === 'project' ? workspaceRoot : null);
            const tags = serializeTags(opts?.tags);
            const now = new Date().toISOString();
            yield* upsertEntry(
              client,
              { key, content, scope, wsRoot, createdAt: now, updatedAt: now, tags },
              '添加记忆失败',
            );
          }),

        get: (key) =>
          Effect.tryPromise({
            try: async () =>
              client.execute({ sql: `SELECT * FROM memory WHERE key = ? LIMIT 1`, args: [key] }),
            catch: (e) => new MemoryError({ message: `查询记忆失败: ${key}`, cause: e }),
          }).pipe(
            Effect.map((r) =>
              r.rows.length === 0
                ? null
                : rowToEntry(r.rows[0] as unknown as Record<string, unknown>),
            ),
          ),

        list: (opts?: MemoryListOptions) => queryEntries(client, opts, '列出记忆失败'),

        delete: (key) =>
          Effect.tryPromise({
            try: async () => {
              await client.execute({ sql: `DELETE FROM memory WHERE key = ?`, args: [key] });
            },
            catch: (e) => new MemoryError({ message: `删除记忆失败: ${key}`, cause: e }),
          }),

        clear: (opts) =>
          Effect.gen(function* () {
            const scope = opts?.scope;
            const sql = scope ? `DELETE FROM memory WHERE scope = ?` : `DELETE FROM memory`;
            yield* Effect.tryPromise({
              try: async () => {
                await client.execute({ sql, args: scope ? [scope] : [] });
              },
              catch: (e) => new MemoryError({ message: '清除记忆失败', cause: e }),
            });
          }),

        renderAllText: () =>
          queryEntries(client, undefined, '渲染记忆文本失败').pipe(
            Effect.map(MemoryRenderer.renderAllText),
          ),

        renderMarkdown: (opts?: MemoryListOptions) =>
          queryEntries(client, opts, '渲染 Markdown 失败').pipe(
            Effect.map(MemoryRenderer.renderMarkdown),
          ),

        exportToJson: (opts?: MemoryListOptions) =>
          queryEntries(client, opts, '导出 JSON 失败').pipe(Effect.map(MemorySerializer.toJson)),

        importFromJson: (json: string) =>
          Effect.gen(function* () {
            const parsed = MemorySerializer.parseJsonInput(json, workspaceRoot);
            if (Either.isLeft(parsed)) {
              return yield* Effect.fail(
                new MemoryError({ message: parsed.left.message, cause: parsed.left.cause }),
              );
            }
            let count = 0;
            for (const entry of parsed.right) {
              yield* upsertEntry(
                client,
                {
                  key: entry.key,
                  content: entry.content,
                  scope: entry.scope,
                  wsRoot: entry.wsRoot,
                  createdAt: entry.createdAt,
                  updatedAt: entry.updatedAt,
                  tags: serializeTags(entry.tags),
                },
                '导入记忆失败',
              );
              count++;
            }
            return count;
          }),
      });
    }),
  );

export const MemoryTestLive = (
  options: Omit<MemoryLiveOptions, 'dbUrl'> = {},
): Layer.Layer<MemoryService, MemoryError> => MemoryLive({ ...options, dbUrl: 'file::memory:' });

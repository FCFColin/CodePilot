// Drizzle 数据库 Service — CodePilot SessionStore 持久化依赖
//
// 设计要点:
// - 与 layers/db-layer.ts 的 DbService 分离,避免影响其他 P1 任务(T1.G.1 SchemaSyncLive 等)
// - DrizzleDbService 专用于 SessionStoreLive (T1.D.4),提供 Drizzle 数据库实例
// - 基于 createDb + runMigrations (db/init.ts T0.1 已实现)
// - 全盘 Effect-TS (ADR-024): Layer.scoped 创建 Service + acquireRelease 管理 libsql client 生命周期
//
// 关联: T1.D.4 SessionStore Drizzle 持久化 (P1-D04 / P1-K05)

import { Context, Schema as EffectSchema, Effect, Layer } from "effect"
import { eq } from "drizzle-orm"
import { createDb, runMigrations } from "./init"
import { session, sessionMessage, type Schema } from "./schema"
import type { Database } from "./schema"

// ============================================================================
// DrizzleDbService — 提供 Drizzle 数据库实例 + 便捷查询方法
// ============================================================================

/** DrizzleDbService 接口:封装 Drizzle 数据库实例与会话相关 CRUD。 */
export interface DrizzleDbServiceInterface {
  /** Drizzle 数据库实例(底层)。 */
  readonly db: Database
  /** Session 表 upsert(按主键冲突时更新)。 */
  readonly upsertSession: (row: typeof session.$inferInsert) => Effect.Effect<void, DrizzleDbError>
  /** Session 表 select by id。 */
  readonly selectSession: (id: string) => Effect.Effect<typeof session.$inferSelect | undefined, DrizzleDbError>
  /** Session 表 update archivedAt。 */
  readonly archiveSession: (id: string, archivedAt: number) => Effect.Effect<void, DrizzleDbError>
  /** SessionMessage 表 insert。 */
  readonly insertMessage: (row: typeof sessionMessage.$inferInsert) => Effect.Effect<void, DrizzleDbError>
  /** SessionMessage 表 select by sessionId(按 seq 升序)。 */
  readonly selectMessages: (sessionId: string) => Effect.Effect<Array<typeof sessionMessage.$inferSelect>, DrizzleDbError>
  /** Session 表 update tokens(updatedAt 同步刷新)。 */
  readonly updateSessionTokens: (
    id: string,
    tokens: {
      input: number
      output: number
      reasoning: number
      cacheRead: number
      cacheWrite: number
    },
    updatedAt: number,
  ) => Effect.Effect<void, DrizzleDbError>
}

/** Drizzle 数据库错误。 */
export class DrizzleDbError extends EffectSchema.TaggedError<DrizzleDbError>()("DrizzleDbError", {
  message: EffectSchema.String,
  cause: EffectSchema.optional(EffectSchema.Unknown),
}) {}

/** DrizzleDbService Context.Tag。 */
export class DrizzleDbService extends Context.Tag("DrizzleDbService")<
  DrizzleDbService,
  DrizzleDbServiceInterface
>() {}

// ============================================================================
// DrizzleDbLive — 生产环境 Layer
// ============================================================================

/** DrizzleDbLive 创建选项。 */
export interface DrizzleDbLiveOptions {
  /** SQLite 连接串(默认内存库;生产传 file:路径)。 */
  readonly url?: string
  /** migrations 目录绝对路径(默认 packages/core/migrations)。 */
  readonly migrationsFolder?: string
  /** 是否跳过 migrations(测试用,默认 false)。 */
  readonly skipMigrations?: boolean
}

/**
 * 创建 DrizzleDbLive Layer。
 *
 * - 默认使用 `file::memory:` 内存库(每次 Layer 装配独立)
 * - 自动执行 migrations(除非 skipMigrations=true)
 * - 生产环境应传 `url: "file:~/.local/share/codepilot/codepilot.db"`
 */
export function makeDrizzleDbLive(options: DrizzleDbLiveOptions = {}) {
  return Layer.scoped(
    DrizzleDbService,
    Effect.gen(function* () {
      const url = options.url ?? "file::memory:"
      // acquireRelease: 创建 drizzle db (内部 createClient) 并在 scope 关闭时
      // 释放底层 libsql client (db.session.client.close()), 避免连接泄漏
      const db = yield* Effect.acquireRelease(
        Effect.sync(() => createDb(url)),
        (db) =>
          Effect.sync(() => {
            // 底层 libsql client 通过 drizzle db.session.client 访问
            // (与 layers/db-layer.ts:44-46 同一模式)
            const client = (
              db as unknown as {
                readonly session: { readonly client: { close(): void } }
              }
            ).session.client
            client.close()
          }),
      )

      if (!options.skipMigrations) {
        const result = yield* Effect.tryPromise({
          try: () => runMigrations(db, options.migrationsFolder),
            catch: (e) =>
              new DrizzleDbError({
                message: `migrations failed: ${e instanceof Error ? e.message : String(e)}`,
                cause: e,
              }),
          })
          if (!result.success) {
            yield* Effect.fail(new DrizzleDbError({ message: `migrations failed: ${result.error}` }))
        }
      }

      const upsertSession = Effect.fn("DrizzleDb.upsertSession")(
        function* (row: typeof session.$inferInsert) {
          yield* Effect.tryPromise({
            try: async () => {
              // SQLite UPSERT (ON CONFLICT UPDATE)
              await db
                .insert(session)
                .values(row)
                .onConflictDoUpdate({
                  target: session.id,
                  set: {
                    title: row.title,
                    provider: row.provider ?? "",
                    model: row.model ?? "",
                    tokensInput: row.tokensInput ?? 0,
                    tokensOutput: row.tokensOutput ?? 0,
                    tokensReasoning: row.tokensReasoning ?? 0,
                    tokensCacheRead: row.tokensCacheRead ?? 0,
                    tokensCacheWrite: row.tokensCacheWrite ?? 0,
                    archivedAt: row.archivedAt ?? null,
                    updatedAt: row.updatedAt ?? Date.now(),
                  },
                })
                .run()
            },
            catch: (e) =>
              new DrizzleDbError({
                message: `upsertSession failed: ${e instanceof Error ? e.message : String(e)}`,
                cause: e,
              }),
          })
        },
      )

      const selectSession = Effect.fn("DrizzleDb.selectSession")(
        function* (id: string) {
          return yield* Effect.tryPromise({
            try: async () => {
              const rows = await db.select().from(session).where(eq(session.id, id)).limit(1)
              return rows[0]
            },
            catch: (e) =>
              new DrizzleDbError({
                message: `selectSession failed: ${e instanceof Error ? e.message : String(e)}`,
                cause: e,
              }),
          })
        },
      )

      const archiveSession = Effect.fn("DrizzleDb.archiveSession")(
        function* (id: string, archivedAt: number) {
          yield* Effect.tryPromise({
            try: async () => {
              await db
                .update(session)
                .set({ archivedAt, updatedAt: Date.now() })
                .where(eq(session.id, id))
                .run()
            },
            catch: (e) =>
              new DrizzleDbError({
                message: `archiveSession failed: ${e instanceof Error ? e.message : String(e)}`,
                cause: e,
              }),
          })
        },
      )

      const insertMessage = Effect.fn("DrizzleDb.insertMessage")(
        function* (row: typeof sessionMessage.$inferInsert) {
          yield* Effect.tryPromise({
            try: async () => {
              await db.insert(sessionMessage).values(row).run()
            },
            catch: (e) =>
              new DrizzleDbError({
                message: `insertMessage failed: ${e instanceof Error ? e.message : String(e)}`,
                cause: e,
              }),
          })
        },
      )

      const selectMessages = Effect.fn("DrizzleDb.selectMessages")(
        function* (sessionId: string) {
          return yield* Effect.tryPromise({
            try: async () => {
              return db
                .select()
                .from(sessionMessage)
                .where(eq(sessionMessage.sessionId, sessionId))
                .orderBy(sessionMessage.seq)
                .all()
            },
            catch: (e) =>
              new DrizzleDbError({
                message: `selectMessages failed: ${e instanceof Error ? e.message : String(e)}`,
                cause: e,
              }),
          })
        },
      )

      const updateSessionTokens = Effect.fn("DrizzleDb.updateSessionTokens")(
        function* (
          id: string,
          tokens: {
            input: number
            output: number
            reasoning: number
            cacheRead: number
            cacheWrite: number
          },
          updatedAt: number,
        ) {
          yield* Effect.tryPromise({
            try: async () => {
              await db
                .update(session)
                .set({
                  tokensInput: tokens.input,
                  tokensOutput: tokens.output,
                  tokensReasoning: tokens.reasoning,
                  tokensCacheRead: tokens.cacheRead,
                  tokensCacheWrite: tokens.cacheWrite,
                  updatedAt,
                })
                .where(eq(session.id, id))
                .run()
            },
            catch: (e) =>
              new DrizzleDbError({
                message: `updateSessionTokens failed: ${e instanceof Error ? e.message : String(e)}`,
                cause: e,
              }),
          })
        },
      )

      return DrizzleDbService.of({
        db,
        upsertSession,
        selectSession,
        archiveSession,
        insertMessage,
        selectMessages,
        updateSessionTokens,
      })
    }),
  )
}

/** 默认 DrizzleDbLive(内存库 + 自动 migrations)。 */
export const DrizzleDbLive = makeDrizzleDbLive()

/** 仅用于类型导出(避免被 tree-shake)。 */
export type { Schema }

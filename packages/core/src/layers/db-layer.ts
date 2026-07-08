// DbService (Layer 装配) — 基于 Drizzle 的可运行实现
//
// 设计要点 (T3.5 #87 对齐 OpenCode 上游 Service/Layer 模式):
// - 历史 Layer 装配入口, 与 db/drizzle-db-service.ts 的 DrizzleDbService 区分
// - DbLive 委托 DrizzleDbService 获取 Database 实例与 query 方法
// - T2.J.3: 由骨架 (Effect.fail) 完善为可运行实现
// - T3.5 #87: Context.Tag + Layer.effect + Service.of 三段式范式 (已具备)
// - T3.5 #88: 显式声明依赖图 (DbNode → DrizzleDbNode), 对齐 OpenCode makeGlobalNode
//   注: DrizzleDbNode 在本文件内声明 (因 drizzle-db-service.ts 不在本任务可修改范围)
import { Context, Schema, Effect, Layer } from "effect"
import { DrizzleDbService, DrizzleDbLive } from "../db/drizzle-db-service"
import type { Database } from "../db/sql"
import { makeGlobalNode } from "./layer-node"

export class DbError extends Schema.TaggedError<DbError>()("DbError", {
  message: Schema.String,
}) {}

export class DbService extends Context.Tag("DbService")<
  DbService,
  {
    readonly db: Database
    readonly query: <T>(sql: string, params?: unknown[]) => Effect.Effect<T[], DbError>
  }
>() {}

/**
 * DbLive — 基于 DrizzleDbService 的可运行实现 (T2.J.3 完善骨架)。
 *
 * - 委托 DrizzleDbService 获取 Database 实例
 * - query: 通过底层 libsql client.execute 执行原始 SQL (params 作为 ? 占位符参数)
 * - 默认使用 DrizzleDbLive (内存库 + 自动 migrations)
 *
 * 依赖关系 (T3.5 #88 显式声明):
 * - DbLive 内部 `yield* DrizzleDbService`, 即 DbService 依赖 DrizzleDbService
 * - 旧版通过 `.pipe(Layer.provide(DrizzleDbLive))` 隐式注入 (audit-v2 §D.1 差异 6)
 * - 新版保留 Layer.provide (运行时装配), 同时通过 DrizzleDbNode 显式声明依赖图
 */
export const DbLive = Layer.effect(
  DbService,
  Effect.gen(function* () {
    const drizzle = yield* DrizzleDbService
    // db.session.client 为底层 @libsql/client 实例, 支持参数化 execute
    const client = (drizzle.db as unknown as {
      readonly session: { readonly client: { execute: (sql: string | { sql: string; args: unknown[] }) => Promise<{ rows: unknown[] }> } }
    }).session.client
    return DbService.of({
      db: drizzle.db,
      query: <T>(sql: string, params?: unknown[]) =>
        Effect.tryPromise({
          try: async () => {
            const result = params && params.length > 0
              ? await client.execute({ sql, args: params })
              : await client.execute(sql)
            return (result.rows ?? []) as T[]
          },
          catch: (e) =>
            new DbError({
              message: `query failed: ${e instanceof Error ? e.message : String(e)}`,
            }),
        }),
    })
  }),
).pipe(Layer.provide(DrizzleDbLive))

/**
 * DrizzleDbNode — DrizzleDbService 依赖图节点 (T3.5 #88)。
 *
 * 在本文件内声明 (因 drizzle-db-service.ts 不在本任务可修改范围)。
 * 生产环境应将此节点声明移至 db/drizzle-db-service.ts 末尾 (对齐 OpenCode 范式)。
 *
 * - service: DrizzleDbService (Context.Tag 标识)
 * - layer: DrizzleDbLive (内部自动 pipe Layer.orDie)
 * - deps: [] (DrizzleDbLive 为叶子节点, 内部使用 createDb + runMigrations)
 */
export const DrizzleDbNode = makeGlobalNode({
  service: DrizzleDbService,
  layer: DrizzleDbLive,
  deps: [],
})

/**
 * DbNode — DbService 依赖图节点 (T3.5 #88 对齐 OpenCode makeGlobalNode 范式)。
 *
 * - service: DbService (Context.Tag 标识)
 * - layer: DbLive (内部自动 pipe Layer.orDie)
 * - deps: [DrizzleDbNode] (显式声明对 DrizzleDbService 的依赖, audit-v2 §D.1 差异 6)
 */
export const DbNode = makeGlobalNode({
  service: DbService,
  layer: DbLive,
  deps: [DrizzleDbNode],
})

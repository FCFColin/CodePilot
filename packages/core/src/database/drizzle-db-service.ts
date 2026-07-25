// Drizzle 数据库 Service — CodePilot SessionStore 持久化依赖
//
// 设计要点:
// - 与 layers/db-layer.ts 的 DbService 分离,避免影响其他 P1 任务(T1.G.1 SchemaSyncLive 等)
// - DrizzleDbService 专用于 SessionStoreLive (T1.D.4),提供 Drizzle 数据库实例
// - 基于 createDb + runMigrations (db/init.ts T0.1 已实现)
// - : Layer.scoped 创建 Service + acquireRelease 管理 libsql client 生命周期
//
// 关联: T1.D.4 SessionStore Drizzle 持久化 (P1-D04 / P1-K05)
//
// Phase 3.3 重构: 抽 wrapDbOp / closeDb / runDbMigrations / sessionConflictSet 辅助,
//                 makeDrizzleDbLive <80 行, 7 方法各 3-5 行.

import { Context, Schema as EffectSchema, Effect, Layer } from 'effect';
import { eq } from 'drizzle-orm';
import { backupBeforeMigration, createDb, restoreFromBackup, runMigrations } from './init';
import { session, sessionMessage, type Schema } from './schema';
import type { Database } from './schema';

// ============================================================================
// DrizzleDbService — 提供 Drizzle 数据库实例 + 便捷查询方法
// ============================================================================

/** DrizzleDbService 接口:封装 Drizzle 数据库实例与会话相关 CRUD。 */
export interface DrizzleDbServiceInterface {
  /** Drizzle 数据库实例(底层)。 */
  readonly db: Database;
  /** Session 表 upsert(按主键冲突时更新)。 */
  readonly upsertSession: (row: typeof session.$inferInsert) => Effect.Effect<void, DrizzleDbError>;
  /** Session 表 select by id。 */
  readonly selectSession: (
    id: string,
  ) => Effect.Effect<typeof session.$inferSelect | undefined, DrizzleDbError>;
  /** Session 表 update archivedAt。 */
  readonly archiveSession: (id: string, archivedAt: number) => Effect.Effect<void, DrizzleDbError>;
  /** SessionMessage 表 insert。 */
  readonly insertMessage: (
    row: typeof sessionMessage.$inferInsert,
  ) => Effect.Effect<void, DrizzleDbError>;
  /** SessionMessage 表 select by sessionId(按 seq 升序)。 */
  readonly selectMessages: (
    sessionId: string,
  ) => Effect.Effect<Array<typeof sessionMessage.$inferSelect>, DrizzleDbError>;
  /** Session 表 update tokens(updatedAt 同步刷新)。 */
  readonly updateSessionTokens: (
    id: string,
    tokens: {
      input: number;
      output: number;
      reasoning: number;
      cacheRead: number;
      cacheWrite: number;
    },
    updatedAt: number,
  ) => Effect.Effect<void, DrizzleDbError>;
}

/** Drizzle 数据库错误。 */
export class DrizzleDbError extends EffectSchema.TaggedError<DrizzleDbError>()('DrizzleDbError', {
  message: EffectSchema.String,
  cause: EffectSchema.optional(EffectSchema.Unknown),
}) {}

/** DrizzleDbService Context.Tag。 */
export class DrizzleDbService extends Context.Tag('DrizzleDbService')<
  DrizzleDbService,
  DrizzleDbServiceInterface
>() {}

// ============================================================================
// 辅助函数 (Phase 3.3: 消除 7 方法的 tryPromise + catch 样板)
// ============================================================================

/** 包装 DB 异步操作, 统一错误封装为 DrizzleDbError (含 phase 标识)。 */
const wrapDbOp = <A>(phase: string, op: () => Promise<A>): Effect.Effect<A, DrizzleDbError> =>
  Effect.tryPromise({
    try: op,
    catch: (e) =>
      new DrizzleDbError({
        message: `${phase} failed: ${e instanceof Error ? e.message : String(e)}`,
        cause: e,
      }),
  });

/** 关闭底层 libsql client (同步, 幂等 — 回滚后 finalizer 二次关闭安全)。 */
const closeDbSync = (db: Database): void => {
  try {
    // 底层 libsql client 通过 drizzle db.session.client 访问
    // (与 layers/db-layer.ts:44-46 同一模式)
    const client = (
      db as unknown as {
        readonly session: { readonly client: { close(): void } };
      }
    ).session.client;
    client.close();
  } catch {
    // 已关闭或关闭失败: 忽略 (幂等, 回滚路径下 finalizer 可能二次关闭)
  }
};

/** 关闭底层 libsql client (addFinalizer 回调)。 */
const closeDb = (db: Database): Effect.Effect<void> => Effect.sync(() => closeDbSync(db));

/** 执行 migrations, 失败时返回 DrizzleDbError。 */
const runDbMigrations = (db: Database, folder?: string): Effect.Effect<void, DrizzleDbError> =>
  Effect.gen(function* () {
    const result = yield* Effect.tryPromise({
      try: () => runMigrations(db, folder),
      catch: (e) =>
        new DrizzleDbError({
          message: `migrations failed: ${e instanceof Error ? e.message : String(e)}`,
          cause: e,
        }),
    });
    if (!result.success) {
      yield* Effect.fail(new DrizzleDbError({ message: `migrations failed: ${result.error}` }));
    }
  });

/** upsertSession 冲突时的 set 对象 (10 字段, 抽出避免方法体过长)。 */
const sessionConflictSet = (row: typeof session.$inferInsert) => ({
  title: row.title,
  provider: row.provider ?? '',
  model: row.model ?? '',
  tokensInput: row.tokensInput ?? 0,
  tokensOutput: row.tokensOutput ?? 0,
  tokensReasoning: row.tokensReasoning ?? 0,
  tokensCacheRead: row.tokensCacheRead ?? 0,
  tokensCacheWrite: row.tokensCacheWrite ?? 0,
  archivedAt: row.archivedAt ?? null,
  updatedAt: row.updatedAt ?? Date.now(),
});

// ============================================================================
// DrizzleDbLive — 生产环境 Layer
// ============================================================================

/** DrizzleDbLive 创建选项。 */
export interface DrizzleDbLiveOptions {
  /** SQLite 连接串(默认内存库;生产传 file:路径)。 */
  readonly url?: string;
  /** migrations 目录绝对路径(默认 packages/core/migrations)。 */
  readonly migrationsFolder?: string;
  /** 是否跳过 migrations(测试用,默认 false)。 */
  readonly skipMigrations?: boolean;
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
      const url = options.url ?? 'file::memory:';
      // 可变引用: 迁移失败回滚后会重建 db, finalizer 需关闭最终实例。
      // addFinalizer 回调在 scope 关闭时读取 db 当前值 (引用捕获), 确保回滚后
      // 重建的连接也能被正确关闭。
      let db = createDb(url);
      yield* Effect.addFinalizer(() => closeDb(db));

      if (!options.skipMigrations) {
        // P1-B-3: 迁移前备份 (仅 file: URL; 内存库 / 首次运行返回 null)
        const backupPath = yield* Effect.tryPromise({
          try: () => backupBeforeMigration(url),
          catch: (e) =>
            new DrizzleDbError({
              message: `backup failed: ${e instanceof Error ? e.message : String(e)}`,
              cause: e,
            }),
        });

        // P1-B-4: 迁移失败时从备份回滚 (关闭 → 恢复 → 重建), 再向上抛出错误
        yield* runDbMigrations(db, options.migrationsFolder).pipe(
          Effect.catchAll((err) =>
            Effect.gen(function* () {
              if (backupPath) {
                yield* Effect.tryPromise({
                  try: async () => {
                    closeDbSync(db);
                    await restoreFromBackup(url, backupPath);
                    db = createDb(url);
                  },
                  catch: (e) =>
                    new DrizzleDbError({
                      message: `restore failed: ${e instanceof Error ? e.message : String(e)}`,
                      cause: e,
                    }),
                });
                yield* Effect.logError(
                  `[db] Migration failed. Database restored from backup: ${backupPath}`,
                );
                yield* Effect.logError(`[db] Migration error: ${err.message}`);
              } else {
                yield* Effect.logError(
                  `[db] Migration failed (in-memory DB, no backup available): ${err.message}`,
                );
              }
              yield* Effect.fail(err);
            }),
          ),
        );
      }

      const upsertSession = Effect.fn('DrizzleDb.upsertSession')(function* (
        row: typeof session.$inferInsert,
      ) {
        yield* wrapDbOp('upsertSession', () =>
          db
            .insert(session)
            .values(row)
            .onConflictDoUpdate({ target: session.id, set: sessionConflictSet(row) })
            .run(),
        );
      });
      const selectSession = Effect.fn('DrizzleDb.selectSession')(function* (id: string) {
        return yield* wrapDbOp(
          'selectSession',
          async () => (await db.select().from(session).where(eq(session.id, id)).limit(1))[0],
        );
      });
      const archiveSession = Effect.fn('DrizzleDb.archiveSession')(function* (
        id: string,
        archivedAt: number,
      ) {
        yield* wrapDbOp('archiveSession', () =>
          db
            .update(session)
            .set({ archivedAt, updatedAt: Date.now() })
            .where(eq(session.id, id))
            .run(),
        );
      });
      const insertMessage = Effect.fn('DrizzleDb.insertMessage')(function* (
        row: typeof sessionMessage.$inferInsert,
      ) {
        yield* wrapDbOp('insertMessage', () => db.insert(sessionMessage).values(row).run());
      });
      const selectMessages = Effect.fn('DrizzleDb.selectMessages')(function* (sessionId: string) {
        return yield* wrapDbOp('selectMessages', () =>
          db
            .select()
            .from(sessionMessage)
            .where(eq(sessionMessage.sessionId, sessionId))
            .orderBy(sessionMessage.seq)
            .all(),
        );
      });
      const updateSessionTokens = Effect.fn('DrizzleDb.updateSessionTokens')(function* (
        id: string,
        tokens: {
          input: number;
          output: number;
          reasoning: number;
          cacheRead: number;
          cacheWrite: number;
        },
        updatedAt: number,
      ) {
        yield* wrapDbOp('updateSessionTokens', () =>
          db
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
            .run(),
        );
      });

      return DrizzleDbService.of({
        db,
        upsertSession,
        selectSession,
        archiveSession,
        insertMessage,
        selectMessages,
        updateSessionTokens,
      });
    }),
  );
}

/** 默认 DrizzleDbLive(内存库 + 自动 migrations)。 */
export const DrizzleDbLive = makeDrizzleDbLive();

/** 仅用于类型导出(避免被 tree-shake)。 */
export type { Schema };

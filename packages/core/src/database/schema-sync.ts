// schema-sync.ts — Drizzle schema drift 检测 (只读安全检查)
//
// 设计要点 (P1-B-5):
// - SchemaSyncLive 依赖 DrizzleDbService, 在 Layer 装配时执行一次性 drift 检测
// - 查询 sqlite_master (表名) + pragma_table_info (列名) 获取实际 DB schema
// - 与 Drizzle schema 定义 (schema.ts, 28 表) 对比表名 + 列名
// - drift 存在时打印警告 (Effect.logWarning), 不阻断启动 (降级运行)
// - 这是 "只读" 安全检查, 不是迁移工具; 实际迁移由 init.ts runMigrations 负责

import { Context, Effect, Layer } from 'effect';
import { getTableName, sql } from 'drizzle-orm';
import type { Table } from 'drizzle-orm';
import { DrizzleDbService } from './drizzle-db-service';
import { schema } from './schema';

// ============================================================================
// 类型定义
// ============================================================================

/** Schema drift 报告。 */
export interface SchemaDriftReport {
  readonly hasDrift: boolean;
  /** Drizzle 定义但 DB 缺失的表 (schema 新增表尚未迁移)。 */
  readonly missingTables: ReadonlyArray<string>;
  /** DB 存在但 Drizzle 未定义的表 (schema 已删除表但 DB 残留)。 */
  readonly extraTables: ReadonlyArray<string>;
  /** 列级 drift (双方都存在的表中, 列名不一致)。 */
  readonly columnDrifts: ReadonlyArray<{
    readonly table: string;
    readonly missingColumns: ReadonlyArray<string>;
    readonly extraColumns: ReadonlyArray<string>;
  }>;
}

/** SchemaSync 接口: 检测 DB 实际 schema 与 Drizzle 定义的一致性。 */
export interface SchemaSyncInterface {
  /** 执行 drift 检测, 返回报告 (只读, 不修改 DB)。 */
  readonly check: () => Effect.Effect<SchemaDriftReport, never>;
}

// ============================================================================
// SchemaSync Context.Tag
// ============================================================================

export class SchemaSync extends Context.Tag('SchemaSync')<SchemaSync, SchemaSyncInterface>() {}

// ============================================================================
// 辅助函数
// ============================================================================

/** 空 drift 报告 (检测异常时降级返回, 不阻断启动)。 */
const EMPTY_REPORT: SchemaDriftReport = {
  hasDrift: false,
  missingTables: [],
  extraTables: [],
  columnDrifts: [],
};

/**
 * 从 Drizzle 表对象提取 DB 列名集合。
 *
 * `table._.columns` 是 `Record<jsKey, Column>`, `column.name` 是 DB 列名
 * (可能与 jsKey 不同, 如 jsKey=`createdAt` → DB 列 `created_at`)。
 */
function getDrizzleColumnNames(table: unknown): Set<string> {
  try {
    const cols = (
      table as {
        readonly _: { readonly columns: Record<string, { readonly name: string }> };
      }
    )._.columns;
    return new Set(Object.values(cols).map((c) => c.name));
  } catch {
    return new Set();
  }
}

// ============================================================================
// SchemaSyncLive — 依赖 DrizzleDbService 的生产 Layer
// ============================================================================

/**
 * SchemaSyncLive: 装配时执行一次 drift 检测并打印警告。
 *
 * - drift 存在时通过 `Effect.logWarning` 打印详情, **不 fail** (降级运行)
 * - `check()` 可供调用方按需复检
 * - 任何检测异常 (defect) 都被捕获为空报告, 确保不阻断启动
 *
 * 依赖 `DrizzleDbService`; 调用方需将本 Layer 与 `DrizzleDbLive` 合并使用。
 */
export const SchemaSyncLive = Layer.effect(
  SchemaSync,
  Effect.gen(function* () {
    const { db } = yield* DrizzleDbService;

    const check = Effect.fn('SchemaSync.check')(function* () {
      // 1. 查询 DB 实际表名 (排除 sqlite 内部表与 drizzle 迁移 journal)
      const rows = yield* Effect.tryPromise({
        try: () =>
          db.all<{ name: string }>(
            sql`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'`,
          ),
        catch: () => [] as { name: string }[],
      });
      const dbTables = new Set(rows.map((r) => r.name));

      // 2. Drizzle 定义的表 (使用 DB 表名, 即 getTableName, 非对象 key)
      const drizzleTables = Object.values(schema) as Table[];
      const drizzleTableNames = drizzleTables.map((t) => getTableName(t));
      const drizzleTableSet = new Set(drizzleTableNames);

      const missingTables = drizzleTableNames.filter((t) => !dbTables.has(t));
      const extraTables = [...dbTables].filter((t) => !drizzleTableSet.has(t));

      // 3. 列级对比 (仅对双方都存在的表)
      const columnDrifts: Array<{
        table: string;
        missingColumns: string[];
        extraColumns: string[];
      }> = [];
      for (const table of drizzleTables) {
        const tableName = getTableName(table);
        if (!dbTables.has(tableName)) continue;

        const expectedCols = getDrizzleColumnNames(table);
        if (expectedCols.size === 0) continue;

        // pragma_table_info 是 SQLite 表值函数, 支持绑定参数 (安全, 无注入风险)
        const colRows = yield* Effect.tryPromise({
          try: () => db.all<{ name: string }>(sql`SELECT name FROM pragma_table_info(${tableName})`),
          catch: () => [] as { name: string }[],
        });
        const actualCols = new Set(colRows.map((r) => r.name));

        const missingColumns = [...expectedCols].filter((c) => !actualCols.has(c));
        const extraColumns = [...actualCols].filter((c) => !expectedCols.has(c));
        if (missingColumns.length > 0 || extraColumns.length > 0) {
          columnDrifts.push({ table: tableName, missingColumns, extraColumns });
        }
      }

      const hasDrift =
        missingTables.length > 0 || extraTables.length > 0 || columnDrifts.length > 0;
      return { hasDrift, missingTables, extraTables, columnDrifts } as SchemaDriftReport;
    });

    // 装配时执行一次检测; 任何意外 (defect) 降级为空报告, 不阻断启动
    const report = yield* check().pipe(
      Effect.catchAllDefect((e) =>
        Effect.gen(function* () {
          yield* Effect.logWarning(
            `[schema-sync] Check failed (degraded): ${e instanceof Error ? e.message : String(e)}`,
          );
          return EMPTY_REPORT;
        }),
      ),
    );

    if (report.hasDrift) {
      const parts: string[] = [];
      if (report.missingTables.length > 0) {
        parts.push(`missing tables: ${report.missingTables.join(', ')}`);
      }
      if (report.extraTables.length > 0) {
        parts.push(`extra tables: ${report.extraTables.join(', ')}`);
      }
      for (const cd of report.columnDrifts) {
        parts.push(
          `${cd.table}: missing cols [${cd.missingColumns.join(', ')}], extra cols [${cd.extraColumns.join(', ')}]`,
        );
      }
      yield* Effect.logWarning(`[schema-sync] Drift detected — ${parts.join('; ')}`);
    }

    // check 的 Effect.tryPromise catch 产生 { name: string }[] 错误类型;
    // 用 catchAll 恢复为空报告, 使 error 通道为 never (与 SchemaSyncInterface 对齐)
    return SchemaSync.of({
      check: () => check().pipe(Effect.catchAll(() => Effect.succeed(EMPTY_REPORT))),
    });
  }),
);
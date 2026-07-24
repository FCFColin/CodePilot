// Drizzle SQLite 首次启动建表入口
// 对应 P0-05: schema.gen.ts 生成 / 首次启动建表逻辑
// 对应 CL.7: 首次启动建表逻辑存在（schema.gen.ts 或 init.ts）
//
// 设计要点:
// - 基于 drizzle-orm migrator 从 packages/core/migrations/ 加载 SQL 文件并执行
// - 与 schema-sync.ts (T1.G.1) 协同: schema-sync.ts 是 Effect Service 层,
//   init.ts 是底层 SQL 执行入口, 供 SchemaSyncLive.applyMigrations 调用
// - 不重复 SchemaSyncLive 的 Effect 错误处理 (Effect.die 中断风险归 T1.G.1)

import { migrate } from 'drizzle-orm/libsql/migrator';
import { readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import * as schema from './schema';
import type { Database } from './schema';

export function createDb(url: string = 'file::memory:'): Database {
  const client = createClient({ url });
  return drizzle(client, { schema });
}

/**
 * 获取当前模块所在目录 (跨 ESM/CJS 兼容)。
 *
 * ESM: import.meta.url → fileURLToPath → dirname
 * CJS: __dirname (内置变量, tsup 保留)
 *
 * 注意: 不能在顶层使用 `const __dirname = dirname(fileURLToPath(import.meta.url))`,
 * 因为 tsup CJS 输出中 import.meta.url 为空对象, 会导致 fileURLToPath(undefined) 抛出。
 */
function getModuleDir(): string {
  try {
    if (typeof import.meta === 'object' && import.meta.url) {
      return dirname(fileURLToPath(import.meta.url));
    }
  } catch {
    // import.meta.url 不可用 (CJS 模式)
  }
  // CJS: __dirname 是内置变量 (通过 tsup 保留)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cjsDirname = (globalThis as any).__dirname;
  if (typeof cjsDirname === 'string') return cjsDirname;
  return process.cwd();
}

/**
 * 首次启动建表: 应用 migrations 目录下的 SQL 迁移文件。
 *
 * 调用 drizzle-orm/libsql/migrator 的 migrate 函数,
 * 从 migrationsFolder 读取 drizzle-kit generate 生成的 SQL 文件并执行。
 *
 * T1.2 修复 (#49): 返回值增加 `appliedCount` 字段, 反映磁盘真实 SQL 文件数
 * (替代调用方凭清单长度虚报)。
 *
 * 用法:
 * ```ts
 * const db = createDb("file:~/.local/share/codepilot/codepilot.db")
 * const result = await runMigrations(db)
 * if (!result.success) {
 *   Effect.runSync(Effect.logError("[db] Migration 失败:", result.error))
 * }
 * // result.appliedCount 为磁盘 SQL 文件数 (与 drizzle 实际处理的迁移一致)
 * ```
 *
 * @param db Drizzle 数据库实例 (由 createDb 创建)
 * @param migrationsFolder migrations 目录绝对路径 (默认: packages/core/migrations)
 * @returns 迁移结果 (success=true 表示成功, appliedCount=磁盘 SQL 文件数)
 */
export async function runMigrations(
  db: ReturnType<typeof createDb>,
  migrationsFolder?: string,
): Promise<{ success: boolean; error?: string; appliedCount: number }> {
  // 解析 migrations 目录: 优先使用调用方传入的路径, 否则自动探测
  // dist 构建: __dirname = packages/core/dist/ → ../migrations = packages/core/migrations/
  // 源码运行: __dirname = packages/core/src/db/ → ../../migrations = packages/core/migrations/
  if (!migrationsFolder) {
    const moduleDir = getModuleDir();
    const candidates = [
      resolve(moduleDir, '../migrations'), // dist build
      resolve(moduleDir, '../../migrations'), // source
    ];
    for (const candidate of candidates) {
      try {
        await readdir(candidate);
        migrationsFolder = candidate;
        break;
      } catch {
        // try next candidate
      }
    }
    if (!migrationsFolder) {
      migrationsFolder = candidates[0]; // fallback, will fail with clear error
    }
  }

  // T1.2 修复 (#49): 统计 migrations 目录中的 SQL 文件数 (反映磁盘真实状态)
  let appliedCount = 0;
  try {
    const entries = await readdir(migrationsFolder);
    appliedCount = entries.filter((f) => f.endsWith('.sql')).length;
  } catch {
    // 目录不存在时 appliedCount=0 (首次运行尚未 generate)
  }

  try {
    await migrate(db, { migrationsFolder });
    return { success: true, appliedCount };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { success: false, error: message, appliedCount };
  }
}

/**
 * 便捷入口: 创建数据库并执行首次迁移。
 *
 * 等价于:
 * ```ts
 * const db = createDb(url)
 * await runMigrations(db, migrationsFolder)
 * return db
 * ```
 */
export async function createDbWithMigrations(
  url: string = 'file::memory:',
  migrationsFolder?: string,
): Promise<ReturnType<typeof createDb>> {
  const db = createDb(url);
  await runMigrations(db, migrationsFolder);
  return db;
}

export type { Database };

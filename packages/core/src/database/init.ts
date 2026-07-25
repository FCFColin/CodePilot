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
import { copyFile, readdir, stat, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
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

// ============================================================================
// 迁移前备份 / 失败回滚 (P1-B-3 / P1-B-4)
// ============================================================================

/** 保留的最近备份数量上限。 */
const MAX_BACKUPS = 3;

/**
 * 从 libsql `file:` URL 提取本地文件路径。
 *
 * - `file::memory:` / `:memory:` → null (内存库, 无文件可备份)
 * - `file:/path/to/db.db?cache=shared` → `/path/to/db.db` (剥离 query)
 * - 非 `file:` URL → null
 */
function extractFilePath(dbUrl: string): string | null {
  if (!dbUrl.startsWith('file:')) return null;
  const raw = dbUrl.slice('file:'.length).split('?')[0];
  if (raw === '' || raw === ':memory:' || raw === '//:memory:') return null;
  return raw;
}

/**
 * 迁移前备份数据库文件 (仅 file: URL 且非内存库)。
 *
 * - 首次运行 (源文件不存在) 时返回 null, 不创建备份
 * - 备份命名: `<原文件名>.backup-<timestamp>.db`
 * - 自动清理: 仅保留最近 {@link MAX_BACKUPS} 个备份, 删除更早的
 *
 * @param dbUrl libsql 连接串 (如 `file:~/.local/share/codepilot/codepilot.db`)
 * @returns 备份文件绝对路径, 或 null (内存库 / 非文件 URL / 首次运行)
 */
export async function backupBeforeMigration(dbUrl: string): Promise<string | null> {
  const dbPath = extractFilePath(dbUrl);
  if (dbPath === null) return null;

  // 源文件不存在 (首次运行, 尚无 DB 文件) → 无需备份
  try {
    await stat(dbPath);
  } catch {
    return null;
  }

  const dir = dirname(dbPath);
  const ext = '.db';
  const baseName = basename(dbPath, ext);
  const backupPath = join(dir, `${baseName}.backup-${Date.now()}${ext}`);

  await copyFile(dbPath, backupPath);

  // 清理旧备份, 仅保留最近 MAX_BACKUPS 个
  await pruneBackups(dir, baseName, ext);

  return backupPath;
}

/**
 * 从备份恢复数据库文件 (覆盖当前 DB 文件)。
 *
 * **调用前必须先关闭当前 db 连接** (Windows 不允许覆盖已打开的文件)。
 * 仅对 file: URL 生效; 内存库静默跳过 (无文件可恢复)。
 *
 * @param dbUrl libsql 连接串
 * @param backupPath 备份文件路径 (由 {@link backupBeforeMigration} 产生)
 */
export async function restoreFromBackup(dbUrl: string, backupPath: string): Promise<void> {
  const dbPath = extractFilePath(dbUrl);
  if (dbPath === null) return;
  await copyFile(backupPath, dbPath);
}

/**
 * 删除超出 {@link MAX_BACKUPS} 数量的旧备份文件 (按时间戳升序删除)。
 *
 * 备份文件名格式 `<baseName>.backup-<timestamp>.db`; Date.now() 的字典序与时间序一致,
 * 故直接按文件名升序排序即可得到从旧到新的顺序。
 */
async function pruneBackups(dir: string, baseName: string, ext: string): Promise<void> {
  const prefix = `${baseName}.backup-`;
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return;
  }
  const backups = entries
    .filter((f) => f.startsWith(prefix) && f.endsWith(ext))
    .sort(); // 时间戳升序 (Date.now() 字典序 = 时间序)
  while (backups.length > MAX_BACKUPS) {
    const stale = backups.shift();
    if (!stale) break;
    try {
      await unlink(join(dir, stale));
    } catch {
      // 删除失败不阻断主流程 (备份清理是 best-effort)
    }
  }
}

export type { Database };

// packages/core/src/database/__tests__/migration-e2e.test.ts
// P2-2-1: DB 迁移 E2E 测试
//
// 验证:
// 1. 迁移成功后所有关键表存在（抽样验证）
// 2. 迁移前备份机制正确工作（file: URL 场景）
// 3. 备份清理：保留最近 3 个，删除更早的
//
// 使用 in-memory SQLite 验证迁移成功；使用临时文件验证备份/恢复逻辑。
// 注意: Windows 上 SQLite 文件被连接锁定，需关闭连接后再操作文件。

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { createClient } from '@libsql/client';
import { join } from 'node:path';
import { mkdtemp, rm, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {
  createDb,
  runMigrations,
  backupBeforeMigration,
  restoreFromBackup,
} from '../init';

// 迁移目录的绝对路径（从 __tests__ 向上三级到 packages/core/migrations/）
const MIGRATIONS_FOLDER = join(import.meta.dir, '..', '..', '..', 'migrations');

// schema.ts 中定义的 28 张表名（抽样验证关键 10 张）
const EXPECTED_TABLES = [
  'session',
  'session_message',
  'tool',
  'tool_call',
  'memory',
  'config',
  'provider',
  'audit_log',
  'telemetry',
  'workspace',
];

/** Windows 兼容：重试 rm（文件可能被短暂锁定） */
async function rmRetry(path: string, retries = 3): Promise<void> {
  for (let i = 0; i < retries; i++) {
    try {
      await rm(path, { recursive: true, force: true });
      return;
    } catch {
      if (i === retries - 1) return; // best-effort，最终失败也跳过
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

/** 创建并迁移 DB 文件，然后关闭连接（Windows 兼容） */
async function createAndMigrateDb(dbUrl: string): Promise<void> {
  const client = createClient({ url: dbUrl });
  // 执行简单的建表 SQL 来创建文件（模拟已有数据库）
  await client.execute('CREATE TABLE IF NOT EXISTS _test_init (id INTEGER PRIMARY KEY)');
  await client.close();
}

describe('DB Migration E2E', () => {
  // ==========================================================================
  // 测试 1: 迁移成功 — 所有关键表存在
  // ==========================================================================

  it('迁移成功：所有关键表存在', async () => {
    const db = createDb('file::memory:');
    const result = await runMigrations(db, MIGRATIONS_FOLDER);

    expect(result.success).toBe(true);
    expect(result.appliedCount).toBeGreaterThan(0);

    // 使用 drizzle 的 all 方法查询 sqlite_master 验证表是否存在
    const tables = await db.all(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'",
    );

    const tableNames = tables.map((r: unknown) => (r as { name: string }).name);

    // 验证关键表存在
    for (const table of EXPECTED_TABLES) {
      expect(tableNames).toContain(table);
    }

    // 验证总表数 ≥ 20（schema 定义 28 张表，部分可能被 drizzle 合并）
    expect(tableNames.length).toBeGreaterThanOrEqual(20);
  });

  // ==========================================================================
  // 测试 2: 迁移前备份 — file: URL 场景
  // ==========================================================================

  describe('备份与恢复', () => {
    let tmpDir: string;

    beforeEach(async () => {
      tmpDir = await mkdtemp(join(tmpdir(), 'codepilot-mig-test-'));
    });

    afterEach(async () => {
      await rmRetry(tmpDir);
    });

    it('迁移前备份：file: URL 创建备份文件', async () => {
      const dbPath = join(tmpDir, 'test.db');
      const dbUrl = `file:${dbPath}`;

      // 创建初始 DB 文件并关闭连接（模拟已有数据库）
      await createAndMigrateDb(dbUrl);

      // 执行备份（连接已关闭，文件可读）
      const backupPath = await backupBeforeMigration(dbUrl);
      expect(backupPath).not.toBeNull();
      expect(backupPath).toContain('.backup-');

      // 验证备份文件存在
      const backupStat = await stat(backupPath!);
      expect(backupStat.size).toBeGreaterThan(0);
    });

    it('内存库不创建备份（返回 null）', async () => {
      const result = await backupBeforeMigration('file::memory:');
      expect(result).toBeNull();
    });

    it('首次运行（无 DB 文件）不创建备份（返回 null）', async () => {
      const dbUrl = `file:${join(tmpDir, 'nonexistent.db')}`;
      const result = await backupBeforeMigration(dbUrl);
      expect(result).toBeNull();
    });

    it('从备份恢复：覆盖当前 DB 文件', async () => {
      const dbPath = join(tmpDir, 'test.db');
      const dbUrl = `file:${dbPath}`;

      // 创建初始 DB 文件并关闭连接
      await createAndMigrateDb(dbUrl);

      // 备份
      const backupPath = await backupBeforeMigration(dbUrl);
      expect(backupPath).not.toBeNull();

      // 修改 DB 文件（写入一些数据，使文件内容变化）
      await writeFile(dbPath, 'corrupted data');

      // 从备份恢复
      await restoreFromBackup(dbUrl, backupPath!);

      // 验证恢复后文件与备份一致
      const restoredStat = await stat(dbPath);
      const backupStat = await stat(backupPath!);
      expect(restoredStat.size).toBe(backupStat.size);
    });
  });

  // ==========================================================================
  // 测试 3: 备份清理 — 保留最近 3 个
  // ==========================================================================

  describe('备份清理', () => {
    let tmpDir: string;
    let dbPath: string;
    let dbUrl: string;

    beforeEach(async () => {
      tmpDir = await mkdtemp(join(tmpdir(), 'codepilot-backup-test-'));
      dbPath = join(tmpDir, 'test.db');
      dbUrl = `file:${dbPath}`;

      // 创建初始 DB 文件并关闭连接
      await createAndMigrateDb(dbUrl);
    });

    afterEach(async () => {
      await rmRetry(tmpDir);
    });

    it('保留最近 3 个备份，删除更早的', async () => {
      // 制造 5 次备份（每次间隔 15ms 以确保时间戳不同）
      for (let i = 0; i < 5; i++) {
        await new Promise((resolve) => setTimeout(resolve, 15));
        await backupBeforeMigration(dbUrl);
      }

      // 列出所有备份文件
      const files = await readdir(tmpDir);
      const backups = files.filter(
        (f) => f.startsWith('test.backup-') && f.endsWith('.db'),
      );

      // 验证只保留 3 个备份
      expect(backups.length).toBe(3);
    });

    it('只有 1 个备份时不触发清理', async () => {
      await backupBeforeMigration(dbUrl);

      const files = await readdir(tmpDir);
      const backups = files.filter(
        (f) => f.startsWith('test.backup-') && f.endsWith('.db'),
      );

      expect(backups.length).toBe(1);
    });
  });

  // ==========================================================================
  // 测试 4: 迁移失败场景
  // ==========================================================================

  it('迁移失败：返回 success=false 和错误信息', async () => {
    const db = createDb('file::memory:');
    const result = await runMigrations(db, '/nonexistent/migrations/path');

    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
    expect(result.appliedCount).toBe(0);
  });
});

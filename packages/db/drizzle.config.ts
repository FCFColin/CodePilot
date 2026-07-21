// Drizzle Kit 配置 — CodePilot 19 表 migration 生成
// 对应 P0-05: schema.gen.ts 生成 + ADR-027 全盘 Drizzle
//
// 使用方式:
//   cd packages/core
//   bunx drizzle-kit generate   # 生成 migration SQL 至 ./migrations/
//   bunx drizzle-kit migrate    # 应用 migration 到目标 DB
//
// 验证标准 (T0.1.3):
//   - bunx drizzle-kit generate 成功生成 migration 文件
//   - packages/core/migrations/ 含至少 1 个 .sql 文件
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './migrations',
  dialect: 'sqlite',
  // 仅生成 SQL 迁移文件, 不连接 DB (migrate 命令才连接)
  verbose: true,
  strict: true,
});

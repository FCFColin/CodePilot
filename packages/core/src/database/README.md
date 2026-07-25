# Database Layer — Drizzle ORM + libsql/SQLite

CodePilot 的持久化层，基于 **Drizzle ORM 0.45** + **libsql/SQLite**。本目录管理 schema 定义、迁移、Service 装配与 schema drift 检测。

> 物理位置：`packages/core/src/database/`（数据库代码内聚于 core，未拆分为独立 `@codepilot/db` 包）。
> 迁移产物：`packages/core/migrations/`（由 `drizzle-kit generate` 生成，纳入版本控制）。

---

## 文件结构

| 文件 | 职责 |
|------|------|
| `schema.ts` | Schema 汇总入口，re-export 全部 28 张表 + 时间戳列 |
| `tables-session.ts` | 会话域 7 表（session / message / file / permission / input） |
| `tables-provider.ts` | Provider 域 2 表（provider / provider_model） |
| `tables-tool.ts` | 工具域 2 表（tool / tool_call） |
| `tables-misc.ts` | 杂项域 17 表（workspace / auth / config / memory / knowledge / audit / telemetry / scheduler / repomap / context / event） |
| `schema-helpers.ts` | `createdAtColumn` / `updatedAtColumn` 时间戳列工厂（避免循环依赖） |
| `init.ts` | `createDb` / `runMigrations` / `createDbWithMigrations` + 迁移前备份 / 失败回滚 |
| `drizzle-db-service.ts` | `DrizzleDbService` Context.Tag + `DrizzleDbLive` Layer（含备份/回滚集成） |
| `schema-sync.ts` | `SchemaSync` Context.Tag + `SchemaSyncLive` Layer（drift 检测） |
| `session-input-helpers.ts` | `session_input` 表 CRUD 辅助函数 |
| `index.ts` | 统一导出 |
| `../../drizzle.config.ts` | drizzle-kit 配置（schema/out/dialect） |
| `../../migrations/` | 迁移 SQL 产物（`0000_*.sql` + `meta/` journal） |

---

## Schema — 28 张表

### 会话域（`tables-session.ts`，7 表）

| 表 | 用途 | 关键列 / 关系 |
|----|------|---------------|
| `session` | 会话主表 | `id` PK；`workspace_id` -> workspace；token 计数 5 项；`trace_id`（P1-A-2）；`archived_at` |
| `session_message` | 会话消息 | `session_id` -> session（cascade）；`role` enum；`seq`；`thinking` / `parts_json` / `tool_calls_json` |
| `session_file` | 会话附件文件 | `session_id` -> session（cascade）；`path` / `content` / `line_start`-`line_end` |
| `session_permission` | 工具权限审批 | `session_id` -> session；`status` enum(pending/approved/rejected/blocked) |
| `session_input` | durable prompt 入箱 | `session_id` -> session；`input_type` enum；`status` enum(pending/promoted/dropped) |
| `session_input_event` | P1-15 event-sourced 事件日志 | `session_id` -> session；`sequence` 单调递增；`event_type` enum |
| `session_context_snapshot` | P1-15 epoch-based 上下文快照 | `session_id` -> session；`epoch`；replay baseline |

### Provider 域（`tables-provider.ts`，2 表）

| 表 | 用途 | 关键列 |
|----|------|--------|
| `provider` | LLM provider 配置 | `id` PK；`name` / `type` / `base_url` / `api_key` / `enabled` / `config` |
| `provider_model` | provider 模型定价/能力 | `provider_id` -> provider（cascade）；4 项 pricing；`capabilities` / `aliases` / `priority` |

### 工具域（`tables-tool.ts`，2 表）

| 表 | 用途 | 关键列 |
|----|------|--------|
| `tool` | 工具注册表 | `id` PK；`name` / `category` / `input_schema` / `is_builtin` / `plugin_id` |
| `tool_call` | 工具调用记录 | `id` PK；`session_id`；`tool_name` / `arguments` / `result` / `is_error` / `duration_ms` / `iteration` / `seq` |

### 杂项域（`tables-misc.ts`，17 表）

| 表 | 用途 | 关键列 |
|----|------|--------|
| `workspace` | 工作区 | `id` PK；`root_path`；`git_branch` / `git_remote`；`settings_json` |
| `auth_token` | OAuth token | `id` PK；`provider` / `token_type` / `access_token` / `refresh_token` / `expires_at` |
| `auth_permission` | OAuth 权限范围 | `provider` + `scope`；`granted` |
| `config` | 全局配置 KV | `key` PK；`value` / `category` |
| `config_override` | 配置覆盖 | `id` PK；`scope` enum(project/user/workspace)；`workspace_id` -> workspace |
| `memory` | 记忆条目 | `id` autoIncrement；`key` unique；`scope` enum；`workspace_root` / `tags` |
| `memory_chunk` | 记忆分块（embedding） | `memory_id` -> memory（cascade）；`content` / `embedding` / `seq` |
| `knowledge_base` | 知识库 | `id` PK；`name` / `workspace_root` |
| `knowledge_doc` | 知识库文档 | `base_id` -> knowledge_base（cascade）；`path` / `content` / `embedding` |
| `audit_log` | 审计日志 | `id` autoIncrement；`type` / `level`；P1-A-1 观测列（`session_id` / `trace_id` / `ts_ms`） |
| `telemetry` | 遥测指标 | `id` autoIncrement；`metric_name` / `metric_value` / `attributes` |
| `scheduled_tasks` | 定时任务 | `id` PK；`trigger_type` / `action_type`；`next_run_at` / `run_count` |
| `repomap_cache` | repo map 缓存 | `id` PK；`workspace_root` + `file_path`；`symbols` / `hash` |
| `event` | event sourcing 事件 | `seq` autoIncrement PK；`session_id` / `type` / `data` |
| `saved_permission` | 持久化权限决策 | `id` PK；`action` + `resource` + `effect` enum(allow/deny/correct)；`source` enum |
| `context_history` | 上下文管理历史 | `id` PK；`session_id`；`action` / `token_count` / `details` |
| `context_snapshot` | 通用上下文快照 | `id` PK；`session_id`；`messages` / `strategy`（与 `session_context_snapshot` 区分：后者 P1-15 epoch-based） |

---

## 迁移工作流

drizzle-kit 命令（在 `packages/core/` 下执行，对应 `package.json` scripts）：

| 命令 | 作用 |
|------|------|
| `bun run db:generate` | 对比 `schema.ts` 与 `migrations/meta` 生成新迁移 SQL |
| `bun run db:migrate` | 应用 `migrations/` 下未执行的迁移 |
| `bun run db:check` | 检查 schema 与迁移是否同步（CI 用于 drift 拦截） |
| `bun run db:studio` | 启动 Drizzle Studio 可视化查看数据 |

### 修改 schema 流程

1. 编辑 `tables-*.ts` 增删改列
2. `cd packages/core && bun run db:generate` — 生成 `migrations/00NN_*.sql`
3. `bun run db:check` — 确认无 drift
4. 提交 schema 与迁移文件
5. 应用启动时 `DrizzleDbLive` 自动执行 `runMigrations`

---

## 备份与回滚（P1-B-3 / P1-B-4）

`init.ts` 提供 `backupBeforeMigration` / `restoreFromBackup`，由 `DrizzleDbLive` 集成：

- **迁移前**：`backupBeforeMigration(dbUrl)` 复制 DB 文件为 `<name>.backup-<timestamp>.db`，并保留最近 3 个备份（`pruneBackups`）。
- **仅 file: URL** 生效；内存库（`file::memory:`）与首次运行（源文件不存在）返回 `null`，跳过备份。
- **迁移失败**：`DrizzleDbLive` 捕获错误 -> 关闭连接 -> `restoreFromBackup` 覆盖 -> 重建 db -> `Effect.logError` 记录 -> 向上抛出原错误。
- 回滚后 `addFinalizer` 仍能正确关闭重建的连接（通过 `let db` 引用捕获）。

---

## Schema Drift 检测（P1-B-5）

`schema-sync.ts` 的 `SchemaSyncLive` Layer：

- 装配时执行一次性 drift 检测（`sqlite_master` 取表名 + `pragma_table_info` 取列名）。
- 对比 Drizzle schema 定义（28 表）与 DB 实际结构，产出 `SchemaDriftReport`（缺失表 / 多余表 / 列级 drift）。
- **drift 存在时只警告不阻断**（`Effect.logWarning`，降级运行）；任何 defect 降级为空报告。
- `check()` 方法可供调用方按需复检。
- 这是**只读安全检查**，不修改 DB；实际迁移由 `init.ts` 的 `runMigrations` 负责。

---

## CI 集成

`.github/workflows/ci.yml` 在 lint 后执行 `cd packages/core && bun run db:check`，schema 与迁移不同步时阻断合并。
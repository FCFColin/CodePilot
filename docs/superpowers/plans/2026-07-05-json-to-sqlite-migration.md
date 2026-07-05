# JSON 存储迁移到 SQLite 实施计划

**Goal:** 将 Session/Memory/Audit 从 JSON 文件存储迁移到 SQLite

**Architecture:** DatabaseManager + 3 Repositories，现有存储类内部切换实现，外部接口不变

**Tech Stack:** Python 3.11+, aiosqlite, asyncio

## Tasks

### Task 1: aiosqlite 依赖 + DatabaseManager
- 添加 aiosqlite 到 pyproject.toml
- 创建 `src/codepilot/db/manager.py`
- 测试 DatabaseManager 的连接、schema 初始化、CRUD

### Task 2: SessionRepository + SessionStorage 改造
- 创建 `src/codepilot/db/repositories/session_repo.py`
- 改造 `session/storage.py` 使用 SessionRepository

### Task 3: MemoryRepository + MemoryManager 改造
- 创建 `src/codepilot/db/repositories/memory_repo.py`
- 改造 `memory/manager.py` 使用 MemoryRepository

### Task 4: AuditRepository + AuditLogger 改造
- 创建 `src/codepilot/db/repositories/audit_repo.py`
- 改造 `audit.py` 使用 AuditRepository

### Task 5: 数据迁移 + app.py 组装
- 创建数据迁移逻辑（从 JSON 导入 SQLite）
- 在 `app.py` 中创建 DatabaseManager 并注入

# ADR-017: 记忆系统双重存储格式（项目级 Markdown + 用户级 JSON）

## 状态

Accepted — 2026-06-26

> ⚠️ **审计建议：值得重新评估。** 本 ADR 记录的决策在当前看来存在改进空间，建议在后续迭代中考虑统一为 JSON 格式（参见 NEW-AUDIT-TASKS.md TASK-007）。

## 上下文

CodePilot CLI 需要跨会话持久化记忆，分为两个层级：

- **项目级记忆**（`<workspace>/.codepilot/memories.md`）：与当前工作区绑定，可能包含项目特定的约定、架构决策、已知问题等
- **用户级记忆**（`~/.codepilot/memories.json`）：跨项目共享，包含用户偏好、通用约定等

两个层级的记忆在 CRUD 操作、加载逻辑、并发控制上需要独立实现。

## 决策

采用双重存储格式：

- **项目级记忆：Markdown 格式**（`memories.md`），每行一条记忆（`- memory text`），文件头 `# Project Memories`
- **用户级记忆：JSON 格式**（`memories.json`），每条记忆为 JSON 对象 `{text, scope, created_at, schema_version}`

实现在 `src/codepilot/memory/manager.py`，两套格式的读写逻辑完全独立。

## 理由

1. **项目级记忆选择 Markdown：**
   - 项目级记忆可能需要人工直接编辑（开发者用编辑器打开 `.codepilot/memories.md` 添加/修改记忆）
   - Markdown 格式人类可读性好，Git diff 友好
   - 每行一条记忆的格式简单直观

2. **用户级记忆选择 JSON：**
   - 用户级记忆需要结构化字段（`scope` 分类、`created_at` 时间戳、`schema_version` 版本控制）
   - 用户级记忆可能由 AI 自动管理，不需要人工编辑
   - JSON 支持未来扩展（如添加 `tags`、`priority` 等字段）

## 放弃的替代方案

- **统一 JSON 格式：** 两级记忆都用 JSON。优点是 CRUD 逻辑可复用。缺点是项目级记忆失去人类可读性和手动编辑能力。
- **统一 Markdown 格式：** 两级记忆都用 Markdown。缺点是用户级记忆的结构化字段难以表示。
- **SQLite 存储：** 两级记忆都用 SQLite。过度设计，记忆数量通常 < 100 条。

## 后果

### 优势

- 项目级记忆可被开发者直接用编辑器查看和修改
- 用户级记忆支持结构化字段和 schema 迁移
- 两种格式各自匹配使用场景

### 劣势

- **维护成本翻倍：** `_read_project_file()` / `_read_global_file()`、`_write_project_file()` / `_write_global_file()`、`save_project_memory()` / `save_global_memory()`、`delete_project_memory()` / `delete_global_memory()` — 每个操作都有两套独立实现
- **认知负担：** 新贡献者需要理解为什么两种格式不同
- **测试成本：** 需要分别测试两套 CRUD 逻辑
- **功能不对等：** 项目级记忆缺少 `scope`、`created_at` 等结构化字段

## 改进方向

建议统一为 JSON 格式 + 渲染层提供人类可读输出：
1. 项目级记忆改用 `memories.json`，与用户级格式统一
2. 提供 `MemoryManager.render_markdown()` 方法，将 JSON 记忆渲染为人类可读的 Markdown
3. `/memory list` 命令调用 `render_markdown()` 显示
4. 编写迁移函数自动转换现有 `memories.md` 为 JSON 格式

---

> 关联 spec: .trae/specs/resolve-recorded-tech-debt (Phase 8: memory 系统改进)

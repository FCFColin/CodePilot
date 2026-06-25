# 测试欠债地图

> 本文档列出 CodePilot CLI 中缺乏测试覆盖的核心路径，按风险排序。
> 参考：Martin Fowler "Technical Debt Quadrant" — 技术债管理是工程文化的核心组成部分。

## 风险评级标准

| 级别 | 定义 | 行动时限 |
|------|------|----------|
| 🔴 HIGH | 核心业务路径无测试，变更可能导致生产事故 | 立即补充 |
| 🟡 MEDIUM | 辅助功能无测试，影响可维护性 | 下一个迭代 |
| 🟢 LOW | 边缘场景或已废弃路径无测试 | 按需补充 |

---

## HIGH 风险欠债

### 1. `UndoTracker.undo_to_turn()` — 无单元测试

- **位置**: `src/codepilot/session/manager.py`（`UndoTracker` 内部类）
- **风险**: 撤销操作涉及消息历史截断和工具回滚，逻辑错误可能导致会话数据损坏
- **建议**: 添加测试覆盖：正常撤销、撤销到第 N 轮、空会话撤销、撤销后重新执行

### 2. `SessionExporter` — 无单元测试

- **位置**: `src/codepilot/session/export.py`
- **风险**: 导出功能涉及 JSON/Markdown/Text 三种格式，格式错误可能导致数据丢失
- **建议**: 添加测试覆盖：各格式导出、空会话导出、大体积会话导出

### 3. `MemoryManager` 部分方法 — 覆盖不全

- **位置**: `src/codepilot/memory/manager.py`
- **风险**: `delete_global_memory()`、`list_global_memories()` 等方法缺少直接测试
- **建议**: 补充全局记忆 CRUD 完整测试

---

## MEDIUM 风险欠债

### 4. `RepoMapper` — 无集成测试

- **位置**: `src/codepilot/repomap/mapper.py`
- **风险**: 代码仓库结构分析依赖 tree-sitter 解析器，解析失败可能静默返回空结果
- **建议**: 添加测试覆盖：Python 项目、多语言项目、空目录、超大项目

### 5. `WebFetchTool` — 无单元测试

- **位置**: `src/codepilot/tools/web_fetch.py`
- **风险**: HTTP 请求涉及超时、重定向、内容类型校验，缺少测试可能导致安全漏洞
- **建议**: 使用 `respx` 或 `httpx.MockTransport` mock HTTP 响应，测试正常/超时/重定向/大响应场景

### 6. `LayeredCompressor` — 覆盖不全

- **位置**: `src/codepilot/context/layered_compressor.py`
- **风险**: 分层压缩策略（保留最近 N 轮 + 压缩中间轮 + 保留系统提示）的边界条件未充分测试
- **建议**: 补充测试：少于 N 轮时的行为、压缩后 token 仍超限的递归压缩、空消息列表

### 7. `DiffView` — 无测试

- **位置**: `src/codepilot/ui/diff_view.py`
- **风险**: diff 渲染逻辑错误可能导致用户误判变更内容
- **建议**: 添加测试覆盖：新增文件 diff、修改文件 diff、删除文件 diff、空 diff

---

## LOW 风险欠债

### 8. `Banner` 显示 — 无测试

- **位置**: `src/codepilot/ui/banner.py`
- **风险**: 纯展示逻辑，错误仅影响美观
- **建议**: 快照测试验证 ASCII art 不被意外修改

### 9. `ProjectInstructions` 加载 — 覆盖不全

- **位置**: `src/codepilot/context/project_instructions.py`
- **风险**: `.codepilot/instructions.md` 文件加载逻辑的边缘场景（符号链接、权限拒绝）未测试
- **建议**: 补充边缘场景测试

### 10. `GitManager.commit()` 边缘场景 — 覆盖不全

- **位置**: `src/codepilot/git/manager.py`
- **风险**: 空仓库提交、合并冲突状态提交、 detached HEAD 提交等场景未测试
- **建议**: 补充边缘场景测试

---

## 测试改进优先级

| 优先级 | 欠债项 | 预估工作量 |
|--------|--------|-----------|
| P0 | UndoTracker.undo_to_turn() | 2h |
| P0 | SessionExporter | 2h |
| P1 | MemoryManager 全局方法 | 1h |
| P1 | WebFetchTool | 3h |
| P2 | RepoMapper 集成测试 | 4h |
| P2 | LayeredCompressor 边界 | 2h |
| P3 | DiffView | 1h |
| P3 | GitManager 边缘场景 | 2h |

## 覆盖率目标

| 模块 | 当前覆盖率 | 目标覆盖率 |
|------|-----------|-----------|
| `agent/loop.py` | ~85% | 90% |
| `session/manager.py` | ~70% | 85% |
| `session/export.py` | 0% | 80% |
| `memory/manager.py` | ~60% | 85% |
| `tools/web_fetch.py` | 0% | 80% |
| `repomap/mapper.py` | 0% | 60% |
| 整体 | ~80% | 85% |

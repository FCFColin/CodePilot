# CodePilot CLI — 审计任务清单

> 基于 `NEW-AUDIT.md` 审计报告生成  
> 供后续智能体逐项修复的结构化任务列表  
> 创建日期：2026-06-26

---

## 🔴 方向性纠偏（需要立即停下来思考的）

### TASK-001: 拆分 `AgentLoop` 上帝类

**任务描述：**  
`AgentLoop`（921 行，35+ 方法）承担了 8+ 项职责，是后续所有功能演进的核心瓶颈。需要将其拆分为多个职责单一的协作者。

**拆分方案：**

1. **提取 `SessionRecorder`** — 将会话记录相关方法迁移到独立类：
   - `_save_session()` (loop.py:275)
   - `_record_session_message()` (loop.py:284)
   - `_record_tool_call()` (loop.py:293)
   - `_record_and_store()` (loop.py:619)
   - `_record_tool_outcome()` (loop.py:651)

2. **提取 `SystemPromptBuilder`** — 将系统提示构建逻辑迁移：
   - `_build_effective_system_prompt()` (loop.py:749)
   - `_prepare_context()` (loop.py:398)

3. **提取 `ResponseProcessor`** — 将 LLM 响应处理逻辑迁移：
   - `_process_response()` (loop.py:478)
   - `_handle_lint_retry()` (loop.py:683)
   - `_call_llm_for_retry()` (loop.py:792)

4. **AgentLoop 保留：** `run()`、`_run_loop()`、`_call_provider()`、`_execute_tools()`、`cancel()` 及必要的委托调用

**影响范围：**
- `src/codepilot/agent/loop.py`（核心修改）
- `src/codepilot/agent/__init__.py`（可能需要导出新类）
- `src/codepilot/app.py`（组合根需更新注入）
- `tests/unit/test_agent_loop.py`（测试需适配）
- `tests/unit/test_agent_loop_unit.py`（测试需适配）
- `tests/integration/test_agent_loop.py`（集成测试需适配）

**预估工作量：** 3-5 人天

**前置依赖：** 无

**验收标准：**
- [ ] `AgentLoop` 类 < 400 行
- [ ] 所有现有测试通过（`make test`）
- [ ] mypy strict 通过（`make typecheck`）
- [ ] ruff 通过（`make lint`）
- [ ] 覆盖率 ≥ 80%
- [ ] 新提取的类有独立的单元测试

---

### TASK-002: 清理"企业理由"注释遗毒

**任务描述：**  
ADR-014 已将项目定位为"精简本地 CLI"，但代码中仍有 20+ 处 `# 企业理由：...` 注释，造成认知撕裂。需系统性替换为与项目定位一致的理由表述。

**具体替换清单：**

| 文件 | 行号 | 原文关键词 | 替换方向 |
|------|------|-----------|----------|
| `tools/registry.py` | 117-119 | `企业理由...企业级系统` | `设计理由：结构化类型比字符串前缀判断更安全` |
| `tools/file_write.py` | 35 | `企业理由` | `设计理由：非幂等操作不自动重试` |
| `tools/file_edit.py` | 35 | `企业理由` | `设计理由：非幂等操作不自动重试` |
| `session/storage.py` | 228 | `企业理由：GDPR/CCPA` | `数据保留策略：防止本地存储无限增长` |
| `providers/anthropic.py` | 60 | `企业理由` | `设计理由：显式 timeout 防止网络挂起` |
| `migrations.py` | 3-8 | `企业理由：数据库迁移...企业级数据库工程` | `设计理由：schema 迁移与回滚能力确保数据演进的可靠性` |
| `migrations.py` | 54 | `企业理由` | `设计理由` |
| `migrations.py` | 74 | `企业理由` | `设计理由` |
| `mcp/client.py` | 44 | `企业理由` | `设计理由` |
| `mcp/client.py` | 202 | `企业理由` | `设计理由` |
| `mcp/client.py` | 221 | `企业理由` | `设计理由` |
| `mcp/client.py` | 268 | `企业理由` | `设计理由` |
| `logging_config.py` | 1 | `企业级 structlog` | `structlog` |
| `logging_config.py` | 4 | `企业环境中` | `日志采集场景中` |
| `logging_config.py` | 60 | `企业理由` | `设计理由` |
| `logging_config.py` | 107 | `企业理由` | `设计理由` |
| `exceptions.py` | 6 | `企业理由：RFC 7807` | `设计理由：结构化错误码便于日志分析和问题定位` |
| `exceptions.py` | 16 | `企业理由：RFC 7807` | `设计理由：结构化错误码便于日志分析和问题定位` |
| `app.py` | 464 | `企业理由：12-Factor` | `信号处理：确保 Ctrl+C 时进程可优雅关闭` |

**影响范围：** 约 15 个文件，纯注释修改

**预估工作量：** < 4 小时

**前置依赖：** 无

**验收标准：**
- [ ] `rg "企业" src/` 零命中
- [ ] 所有测试通过
- [ ] 注释语义准确，不丢失原有设计理由信息

---

## 🟡 架构重构（本季度应完成的）

### TASK-003: 拆分 `config.py` 按领域分文件

**任务描述：**  
`config.py`（685 行）包含所有配置模型，随着功能增长将持续膨胀。按领域拆分为独立文件。

**拆分方案：**
```
src/codepilot/config/
  __init__.py       — 导出所有公开符号（向后兼容）
  _base.py          — Config 主类 + load_config() + _resolve_env_vars()
  provider.py       — ProviderConfig, ThinkingConfig
  security.py       — SecurityConfig
  context.py        — ContextConfig
  hooks.py          — HooksConfig
  mcp.py            — MCPConfig
  memory.py         — MemoryConfig (如果有)
```

**影响范围：**
- `src/codepilot/config.py` → 拆分为 `src/codepilot/config/` 包
- 所有 `from codepilot.config import ...` 的导入通过 `__init__.py` 保持兼容
- 无需修改调用方代码

**预估工作量：** 1-2 人天

**前置依赖：** 无

**验收标准：**
- [ ] 单文件不超过 200 行
- [ ] 所有 `from codepilot.config import ...` 导入无需修改
- [ ] 所有测试通过
- [ ] mypy strict 通过

---

### TASK-004: 拆分 `display.py` UI 逻辑

**任务描述：**  
`ui/display.py`（724 行）的 DisplayManager 承担了过多 UI 职责。按功能拆分。

**拆分方案：**
```
src/codepilot/ui/
  display.py        — DisplayManager 主类（协调者，< 300 行）
  markdown.py       — Markdown 渲染逻辑
  diff.py           — Diff 显示逻辑
  widgets.py        — 工具调用展示、token 统计等 widget
  errors.py         — 错误显示逻辑
```

**影响范围：**
- `src/codepilot/ui/display.py`
- 可能需要调整 `DisplayManager` 的内部方法委托

**预估工作量：** 1-2 人天

**前置依赖：** 无

**验收标准：**
- [ ] `display.py` < 300 行
- [ ] 所有测试通过（`tests/unit/test_ui.py`）
- [ ] UI 行为无变化

---

### TASK-005: 拆分 `app.py` 组合根

**任务描述：**  
`app.py`（602 行）的 App 类承担了组件创建 + REPL 循环 + 命令分发。提取 `AppBuilder` 负责组件创建。

**拆分方案：**
1. 提取 `AppBuilder` 类 — 包含 `_init_providers`、`_init_security`、`_init_tools`、`_init_git`、`_init_ui` 方法
2. `App` 类保留 `run_repl()`、`run_single_turn()`、`_setup_repl_signals()` 等运行时逻辑
3. `AppBuilder.build() -> App` 作为新的创建入口

**影响范围：**
- `src/codepilot/app.py`
- `src/codepilot/cli.py`（可能需调整 App 创建方式）
- 相关测试文件

**预估工作量：** 1-2 人天

**前置依赖：** 建议在 TASK-001 完成后进行（减少合并冲突）

**验收标准：**
- [ ] `app.py` < 400 行
- [ ] 所有测试通过
- [ ] CLI 入口行为无变化

---

### TASK-006: 拆分 `test_providers.py`

**任务描述：**  
`tests/unit/test_providers.py`（3,584 行）是最大的测试文件，需按 provider 和测试类型拆分。

**拆分方案：**
```
tests/unit/
  test_openai_provider.py      — OpenAI 兼容 provider 测试
  test_anthropic_provider.py   — Anthropic provider 测试
  test_provider_common.py      — 共享的 BaseProvider 协议测试
  test_provider_resilience.py  — 已有（integration/），检查是否需调整
```

**影响范围：**
- `tests/unit/test_providers.py` → 拆分为多个文件
- `tests/conftest.py`（可能需提取共享 fixture）

**预估工作量：** 1 人天

**前置依赖：** 无

**验收标准：**
- [ ] 单个测试文件 < 1,500 行
- [ ] 所有测试通过
- [ ] 测试覆盖率不下降

---

### TASK-007: 统一记忆系统存储格式

**任务描述：**  
记忆系统项目级用 Markdown、用户级用 JSON，两种格式的 CRUD 逻辑完全独立。统一为 JSON 存储。

**方案：**
1. 项目级记忆改用 JSON 格式（`memories.json`）
2. 提供 `list_memories()` 方法返回人类可读的 Markdown 渲染
3. 编写迁移函数：读取旧 `memories.md` → 转为 JSON → 写入 `memories.json`
4. 在 `migrations.py` 中注册迁移

**影响范围：**
- `src/codepilot/memory/manager.py`
- `src/codepilot/migrations.py`（添加迁移函数）
- 相关测试

**预估工作量：** 1 人天

**前置依赖：** 无

**验收标准：**
- [ ] 项目级和用户级记忆使用统一的 JSON 格式
- [ ] 旧 Markdown 格式自动迁移
- [ ] 所有测试通过

---

### TASK-008: 编写错误处理策略文档

**任务描述：**  
填补文档缺口，定义统一的错误处理策略。

**文档结构：**
1. **错误分类：** 可恢复 vs 不可恢复 vs 清理错误
2. **处理策略：**
   - 可恢复：捕获 → 降级 → structlog 日志 → 继续
   - 不可恢复：包装为 `CodePilotError` 子类 → 传播 → 用户友好消息
   - 清理：`contextlib.suppress(Exception)` + 日志
3. **禁止模式：** 裸 `except:`、`except Exception: pass`（无日志）
4. **异常包装规则：** 外部库异常 → `ProviderError`/`ToolError`/`ConfigError`
5. **静默失败的适用场景：** 会话保存、记忆加载、git 操作（非核心路径）

**影响范围：**
- 新建 `docs/error-handling-policy.md`
- 后续代码审查参照执行

**预估工作量：** 半天

**前置依赖：** 无

**验收标准：**
- [ ] 文档被 `docs/architecture.md` 引用
- [ ] 文档覆盖 `exceptions.py` 中定义的所有异常类型
- [ ] 至少 3 个代码示例（正确 vs 错误用法）

---

### TASK-009: 修复 ADR-003 与工具系统实现的不一致

**任务描述：**  
ADR-003 决定使用 Protocol 替代 ABC，但 `BaseTool` 仍继承 `ABC`。需补充 ADR 说明或迁移实现。

**方案选择（需讨论）：**
- **方案 A：** 补充 ADR-003，说明 Tool 层保留 ABC 的理由（共享状态 `name`/`description`/`parameters` + 模板方法 `execute()`）
- **方案 B：** 将 `BaseTool` 迁移为 Protocol + mixin 组合

**影响范围：**
- `docs/adr/003-protocol-vs-abc.md`（更新或补充）
- `src/codepilot/tools/registry.py`（方案 B 时需修改）
- `src/codepilot/tools/*.py`（方案 B 时所有工具需修改）

**预估工作量：** 方案 A 半天 / 方案 B 2-3 人天

**前置依赖：** 无

**验收标准：**
- [ ] ADR 与代码实现一致
- [ ] 所有测试通过

---

### TASK-010: SQLite 连接使用 context manager

**任务描述：**  
`repomap/mapper.py` 中 SQLite 连接在 `__init__` 创建，仅在 `close()` 关闭。改用 RAII 模式确保连接不泄漏。

**方案：**
1. `RepoMapper` 实现 `__enter__` / `__exit__` 协议
2. 或使用 `contextlib.closing` 包装
3. 在 `App` 组合根中用 `async with` 或 `with` 确保清理

**影响范围：**
- `src/codepilot/repomap/mapper.py`
- `src/codepilot/app.py`（RepoMapper 使用处）

**预估工作量：** < 4 小时

**前置依赖：** 无

**验收标准：**
- [ ] SQLite 连接在异常路径下也能正确关闭
- [ ] 所有测试通过

---

## 🟢 渐进优化 / Quick Wins（< 30 分钟可完成的）

### TASK-011: 将 `LayeredCompressor` 标记为内部模块

**任务描述：**  
`LayeredCompressor` 是 `ContextCompressor` 的内部策略，不应被外部直接使用。通过命名约定或导出控制使其私有化。

**影响范围：** `src/codepilot/context/layered_compressor.py`、`src/codepilot/context/__init__.py`

**预估工作量：** 15 分钟

**验收标准：**
- [ ] `LayeredCompressor` 不在 `context` 包的 `__all__` 中
- [ ] 或重命名为 `_layered_compressor.py`

---

### TASK-012: 更新 `logging_config.py` 模块文档字符串

**任务描述：**  
`logging_config.py:1` 的 `"""企业级 structlog 日志配置模块。"""` 改为 `"""structlog 日志配置模块。"""`

**影响范围：** `src/codepilot/logging_config.py:1`

**预估工作量：** 1 分钟

---

### TASK-013: 更新 `exceptions.py` 错误码注释

**任务描述：**  
`exceptions.py:6,16` 的 `# 企业理由：RFC 7807 Problem Details 要求...` 改为 `# 设计理由：结构化错误码便于日志分析和问题定位。`

**影响范围：** `src/codepilot/exceptions.py:6,16`

**预估工作量：** 2 分钟

---

### TASK-014: 更新 `session/storage.py` 数据保留注释

**任务描述：**  
`session/storage.py:228` 的 `# 企业理由：GDPR/CCPA 数据最小化原则...` 改为 `# 数据保留策略：防止本地存储无限增长。`

**影响范围：** `src/codepilot/session/storage.py:228`

**预估工作量：** 1 分钟

---

### TASK-015: 更新 `app.py` 信号处理注释

**任务描述：**  
`app.py:464` 的 `# 企业理由：12-Factor 第九条要求进程可优雅关闭` 改为 `# 信号处理：确保 Ctrl+C 时进程可优雅关闭`

**影响范围：** `src/codepilot/app.py:464`

**预估工作量：** 1 分钟

---

### TASK-016: 重命名 `utils.py` 为更具描述性的名称

**任务描述：**  
`utils.py` 是"垃圾抽屉"反模式命名。当前仅含 `atomic_write` 和 `deprecated` 两个函数。

**方案：**
- 重命名为 `fs_utils.py`（原子写入是文件系统操作）
- 将 `deprecated` 移至 `decorators.py`
- 或保持 `utils.py` 但在文件头注释说明"仅放置无法归类的通用函数，新增函数应优先考虑放入领域模块"

**影响范围：** `src/codepilot/utils.py` 及所有引用处

**预估工作量：** 15 分钟

**验收标准：**
- [ ] 全项目 `from codepilot.utils import ...` 导入更新
- [ ] 所有测试通过

---

### TASK-017: 为 `RepoMapper` 的 tree-sitter 兼容层补充测试

**任务描述：**  
`repomap/mapper.py` 中多个 tree-sitter 兼容分支标记了 `# pragma: no cover`（行 101, 251, 260, 261, 419, 422, 425, 427）。在有 tree-sitter 的环境中可覆盖这些分支。

**影响范围：** `tests/unit/` 新增测试文件

**预估工作量：** 30 分钟

**验收标准：**
- [ ] tree-sitter 兼容层分支被测试覆盖
- [ ] 覆盖率提升

---

## 任务依赖关系图

```mermaid
graph LR
    TASK001[TASK-001<br/>拆分 AgentLoop] --> TASK005[TASK-005<br/>拆分 App]
    TASK002[TASK-002<br/>清理注释遗毒]
    TASK003[TASK-003<br/>拆分 config.py]
    TASK004[TASK-004<br/>拆分 display.py]
    TASK006[TASK-006<br/>拆分测试文件]
    TASK007[TASK-007<br/>统一记忆格式]
    TASK008[TASK-008<br/>错误处理策略]
    TASK009[TASK-009<br/>ADR-003 一致性]
    TASK010[TASK-010<br/>SQLite context manager]
    TASK011[TASK-011<br/>LayeredCompressor 私有化]
    TASK012[TASK-012<br/>更新 logging 文档]
    TASK013[TASK-013<br/>更新 exceptions 注释]
    TASK014[TASK-014<br/>更新 storage 注释]
    TASK015[TASK-015<br/>更新 app 注释]
    TASK016[TASK-016<br/>重命名 utils.py]
    TASK017[TASK-017<br/>补充 tree-sitter 测试]

    TASK002 -.-> TASK012
    TASK002 -.-> TASK013
    TASK002 -.-> TASK014
    TASK002 -.-> TASK015

    style TASK001 fill:#ff6b6b,color:#fff
    style TASK002 fill:#ff6b6b,color:#fff
    style TASK003 fill:#ffd43b,color:#333
    style TASK004 fill:#ffd43b,color:#333
    style TASK005 fill:#ffd43b,color:#333
    style TASK006 fill:#ffd43b,color:#333
    style TASK007 fill:#ffd43b,color:#333
    style TASK008 fill:#ffd43b,color:#333
    style TASK009 fill:#ffd43b,color:#333
    style TASK010 fill:#ffd43b,color:#333
    style TASK011 fill:#51cf66,color:#fff
    style TASK012 fill:#51cf66,color:#fff
    style TASK013 fill:#51cf66,color:#fff
    style TASK014 fill:#51cf66,color:#fff
    style TASK015 fill:#51cf66,color:#fff
    style TASK016 fill:#51cf66,color:#fff
    style TASK017 fill:#51cf66,color:#fff
```

---

## 工作量汇总

| 优先级 | 任务数 | 预估总工作量 |
|--------|--------|-------------|
| 🔴 方向性纠偏 | 2 | 3.5-5.5 人天 |
| 🟡 架构重构 | 8 | 6-9 人天 |
| 🟢 Quick Wins | 7 | ~2 小时 |
| **合计** | **17** | **~10-15 人天** |

> **建议执行顺序：**  
> 1. 先做 TASK-002（清理注释，立即见效，无风险）  
> 2. 再做 TASK-001（拆分 AgentLoop，解除核心瓶颈）  
> 3. 并行推进 TASK-003 ~ TASK-008（架构重构）  
> 4. 穿插完成 Quick Wins 任务  
> 5. TASK-009 需讨论后决定方案  

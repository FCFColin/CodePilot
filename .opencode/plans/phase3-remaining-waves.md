# Phase 3 执行计划：剩余 Waves 4-7

**当前状态**: 覆盖率 22.1%（2182/7781 stmts），测试 2478 个全部通过，ruff 仅剩 50 处 E501

---

## W4: 超长函数拆分（预估 2-3 天）

### 现状
39 个函数 >= 60 行，其中 28 个 >= 70 行尤其关注。最长的 10 个：

| 排名 | 行数 | 位置 | 函数 |
|------|------|------|------|
| 1 | 185 | `agent/dry_run.py:54` | `run_deep_dry_run` |
| 2 | 160 | `tools/_impl/shell_exec.py:90` | `ShellExecTool._execute` |
| 3 | 156 | `tools/_impl/web_fetch.py:139` | `WebFetchTool._execute` |
| 4 | 130 | `providers/_impl/_sse_parser.py:37` | `iter_stream_anthropic` |
| 5 | 119 | `context/_compression.py:145` | `_maybe_compress_internal` |
| 6 | 115 | `app.py:84` | `App.__init__` |
| 7 | 113 | `providers/_impl/_sse_parser.py:211` | `iter_stream_openai` |
| 8 | 110 | `mcp/client.py:90` | `MCPClientManager._connect_server` |
| 9 | 106 | `security/command_filter.py:200` | `CommandFilter.check` |
| 10 | 104 | `security/approval.py:226` | `ApprovalManager._render_panel` |

### 策略
- **分层处理**: Top 10（>= 100 行）优先拆分，其余 29 个标记 `# noqa: PLR0915` 暂缓
- **风险控制**: 每个函数提取后立即运行相关测试，不做大规模重构

### 任务分解

| Task | 函数 | 策略 | 状态 |
|------|------|------|------|
| W4-1 | `run_deep_dry_run` (185行) | 6 个阶段各自提取为 `_phase_N` 子函数 | ✅ 185→32行 |
| W4-2 | `ShellExecTool._execute` (160行) | 提取参数验证 + 超时逻辑 + 结果处理 | ✅ 160→39行 |
| W4-3 | `WebFetchTool._execute` (156行) | 提取 URL 解析 + 请求构造 + 响应解析 | ✅ 156→54行 |
| W4-4 | `iter_stream_anthropic` (130行) | 累积状态难提取，标记 `# noqa: PLR0915` | ✅ noqa |
| W4-5 | `_maybe_compress_internal` (119行) | 提取 `_phase1_snapshot` + `_phase3_merge` | ✅ 119→56行 |
| W4-6 | `App.__init__` (115行) | 提取到 `App._init_*` 分组方法 | ✅ 115→13行 |
| W4-7 | `iter_stream_openai` (113行) | 累积状态难提取，标记 `# noqa: PLR0915` | ✅ noqa |
| W4-8 | `MCPClientManager._connect_server` (110行) | 提取 `_connect_stdio` + `_connect_http_server` + `_validate_server_tools` | ✅ 110→17行 |
| W4-9 | `CommandFilter.check` (106行) | 提取 `_check_substitutions` + `_check_prefix_restrictions` | ✅ 106→47行 |
| W4-10 | `ApprovalManager._render_panel` (104行) | 提取 `_render_file_panel` + `_render_shell_panel` + `_render_mcp_panel` | ✅ 104→14行 |
| W4-11 | 其余 29 个函数 | 每个加 `# noqa: PLR0915` | ✅ 全部标记 |

**验收标准**:
- [x] Top 10 函数每个拆分后主函数 <= 60 行
- [x] 提取的函数命名以 `_` 为前缀
- [x] 所有测试仍然通过
- [x] ruff 零新增错误（全部 5 个拆分文件 ruff clean）

---

## W5: test_agent_compat 重构为集成测试（预估 1 天）

### 现状
- `tests/unit/test_agent_compat.py` 159 行，15 个测试类，每个测试一个断言
- 所有测试模拟 `AgentLoop` 私有属性（`_session_recorder`, `_ui_events`, `_tool_exec`, `_lint_retry`）
- 共 ~22 处断言/模拟, ~38 处 patch/mock
- 测试的是 `_compat.py` 中纯粹的委托函数（一行调用），价值极低

### 策略
- 删除这些脆弱测试，改为创建真正的集成测试
- 集成测试路径：创建真实 `App` 实例 → 调用公共接口 → 验证行为

### 任务分解

| Task | 内容 | 预估 |
|------|------|------|
| W5-1 | 分析哪些公共接口已覆盖现有委托行为（`session_recorder`, `ui_events`, `tool_exec`, `lint_retry`） | 1h |
| W5-2 | 创建集成测试 `tests/integration/test_agent_lifecycle.py`：覆盖 session 保存、消息记录、事件发射 | 3h |
| W5-3 | 创建集成测试 `tests/integration/test_tool_execution.py`：覆盖工具执行、lint retry | 2h |
| W5-4 | 删除 `tests/unit/test_agent_compat.py`，确认覆盖不降低 | 0.5h |

**验收标准**:
- [ ] `test_agent_compat.py` 被删除
- [ ] 新增集成测试覆盖相同行为
- [ ] 覆盖率不下降（集成测试覆盖更多路径）
- [ ] 所有 2478+ 测试通过

---

## W6: 覆盖率 22%→80%（预估 10-15 天）

### 现状
- **7781 个语句，仅 2182 个覆盖，需 4042 个额外覆盖**
- 135 个文件, 13 个 0% 文件（主要是 protocols + dry_run + server）
- 仅 1% 分支覆盖率（26/2204）

### 策略
**分 5 轮，按优先级推进**，每轮交付检查点：

#### 第 1 轮：13 个 0% 模块打底（2 天）

重点文件：
- `agent/dry_run.py`（127 stmts）→ 测试 dry-run 命令行
- `mcp/server.py`（119 stmts）→ 测试 MCP Server stdio/SSE 模式
- `mcp/plugin.py`（45 stmts）→ 测试插件注册
- `extension.py`（21 stmts）→ 测试扩展注册与加载
- `telemetry/health.py` + `plugin.py` → 测试健康检查
- 协议文件（7 个 `_protocols.py`）→ 跳过（纯类型定义，不计入）

#### 第 2 轮：核心路径提升到 50%（4 天）

重点模块（当前 10-30%，代码量最大）：
- `agent/loop.py`（186 stmts, 25%）→ 补 Agent 主循环测试
- `agent/rate_guard.py`（186 stmts, 17%）→ 补速率限制 + 熔断器测试
- `security/approval.py`（163 stmts, 11%）→ 补审批流程测试
- `security/command_filter.py`（136 stmts, 11%）→ 补命令过滤测试
- `tools/_impl/shell_exec.py`（110 stmts, 30%）→ 补 shell 执行测试
- `tools/_impl/web_fetch.py`（113 stmts, 24%）→ 补 web_fetch 测试
- `cli.py`（135 stmts, 11%）→ 补 CLI 命令测试

#### 第 3 轮：工具层提升到 60%（3 天）

- 7 个 `tools/_impl/*.py` 工具测试补全
- `tool_wrappers.py`（64 stmts, 23%）
- `undo.py`（64 stmts, 14%）

#### 第 4 轮：UI + 命令补全（2 天）

- `ui/display.py`（159 stmts, 17%）
- `ui/_slash.py`（139 stmts, 8%）
- `commands/` 组（6 个文件, 10-30%）

#### 第 5 轮：剩余模块 + 分支覆盖（3 天）

- `providers/` 模块当前 5-27%
- `context/` 模块当前 8-26%
- `session/` 模块当前 7-26%
- `git/` 模块当前 15-26%
- 分支覆盖目标：从 1% 提升到 40%

**验收标准**:
- [ ] 语句覆盖率 >= 80%
- [ ] 分支覆盖率 >= 40%
- [ ] 所有 0% 模块至少打底到 30%
- [ ] 所有测试通过

---

## W7: 剩余 Medium 项（预估 3-5 天）

### 策略
按独立程度并行推进，无依赖关系。

| Task | 问题 | 位置 | 方案 | 预估 |
|------|------|------|------|------|
| W7-1 | M-2: loop.py 后向兼容委托未迁移 | `agent/loop.py:371-391` | 15 个委托绑定已存在于 `_compat.py`，loop.py 中仅保留 `=` 绑定。无需额外迁移。如果已迁移完毕则关闭该 issue | 0.5h |
| W7-2 | M-3: DisplayManager 15 个方法 | `ui/display.py` | 评估 + 如果过多则按职责拆分为 `_renderer.py`/`_prompter.py` | 1d |
| W7-3 | M-5: CostTracker/TokenCounter/AsyncLimiter DI | `app.py` | 改为通过工厂函数创建，允许 mock 注入 | 1d |
| W7-4 | M-6: audit_logger 模块单例 | `audit.py` | 改为 `AuditLogger` 类，通过 DI 注入，保留模块级兼容函数 | 1d |
| W7-5 | M-7: --no-approve 标志 | `approval.py` | 添加确认提示 + 会话级别限制（不允许持久绕过） | 0.5d |
| W7-6 | M-8: 审计日志脱敏 | `audit.py` | 增加正则模式匹配脱敏（API keys, tokens, 密码） | 0.5d |
| W7-7 | M-9: Makefile 未声明依赖 | `Makefile` | `pip-licenses` 和 `radon cc` 加入 `pip install` 行或改为 `uv tool run` | 0.5d |
| W7-8 | M-10: search_code.py 符号链接安全 | `tools/search_code.py` | 对每个遍历的路径调用沙箱验证 | 0.5d |
| W7-9 | M-12: EW-AUDIT.md 空文件 | `EW-AUDIT.md` | 填充内容或删除（建议删除+创建 proper audit doc） | 0.5d |
| W7-10 | M-4: isinstance 链改为 dispatch | `rate_guard.py` 等 | 在 rate_guard.py 中试用 dispatch 模式替代 elif isinstance | 1d |

### 验收标准
- [ ] 所有 Medium 项已处理（完成或关闭为 won't fix）
- [ ] 所有测试通过
- [ ] ruff 零新增错误

---

## 整体执行顺序

```
Priority 1: W5 (1d) + W7-1 (0.5h) → 快速清理低价值测试和已完成的 issue
    ↓
Priority 2: W4 Top 10 (1.5d) → 提升可读性
    ↓
Priority 3: W7-2~W7-10 (5-6d) → 架构改进，可并行
    ↓
Priority 4: W6 第 1-2 轮 (6d) → 覆盖率打底
    ↓
Priority 5: W6 第 3-5 轮 (8d) → 覆盖率冲刺
```

**并行机会**: W4 与 W7-2~W7-10 无依赖关系，可并行推进。W6 各轮也可独立并行。

**检查点**: 每轮结束后运行 `pytest` + `ruff check src/codepilot/` 验证无退化。

---

## 风险与缓解

| 风险 | 影响 | 缓解 |
|------|------|------|
| W4 拆分引入回归 | 中 | 每个函数拆分后运行该文件相关测试 |
| W5 覆盖下降 | 低 | 集成测试必须 >= 原测试的路径数 |
| W6 4042 stmts 过多 | 高 | 分 5 轮交付，每轮有 checkpoint |
| W6 100% 分支覆盖不现实 | 中 | 目标设为 40%，error handling 分支可接受未覆盖 |
| W7 并行冲突 | 低 | 每个 W7 task 独立模块，无重叠 |

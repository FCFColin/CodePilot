# 实施检查清单（垂直审计 v2）

> 配合 `docs/tasks-vertical-v2.md` 使用。
> 每个任务完成后勾选对应复选框，并填写实际完成日期与验证结果。
> 验证命令需在项目根目录 `d:/Project/编码智能体CLI/` 下执行。

---

## 任务依赖关系图

```
T01 (CVE 修复) ──────────────────────────────────────┐
T02 (Cosign 签名) ──────────────────────────────────┤
T03 (metrics 绑定) ─────────────────────────────────┤
T04 (.env.example) ─── T05 (.gitignore 验证) ───────┤── P0 Gate
                                                      │
T07 (ruff lint) ─── T08 (ruff format) ──────────────┤
T06 (mypy strict) ──────────────────────────────────┤
T09 (vulture 死代码) ───────────────────────────────┤
T10 (拆分 run_repl) ────────────────────────────────┤── P1 Gate
T11 (提取 _execute_tools) ── T12 (字符串拼接优化) ──┤
                                                      │
T13 (MCP inputSchema) ──────────────────────────────┤
T14 (detect-secrets) ───────────────────────────────┤
T15 (UndoTracker 上限) ─────────────────────────────┤── P2 Gate
T16 (审计日志优化) ──────────────────────────────────┤
T17 (SLI/SLO 文档) ──────────────────────────────────┤
T18 (devcontainer) ──────────────────────────────────┘
                                                      │
T19-T25 (P3 技术债) ─────────────────────────────────── P3
```

**关键依赖**：
- T07 → T08（先修复 lint，再格式化）
- T10 → T11（`run_repl` 拆分后更易于阅读 `loop.py` 重构）
- T01 → T14（CVE 修复后再配置 pre-commit hook）

---

## P0：立即修复（安全关键 + 阻塞 CI）

### T01: 修复 13 个依赖 CVE 漏洞

- [ ] 升级 `pip` 到 >= 26.1.2
  ```cmd
  python -m pip install --upgrade pip>=26.1.2
  ```
- [ ] 升级 `setuptools` 到 >= 78.1.1
  ```cmd
  python -m pip install --upgrade setuptools>=78.1.1
  ```
- [ ] 升级 `pyarrow` 到 >= 23.0.1（如有依赖）
- [ ] 升级 `pymdown-extensions` 到 >= 10.21.3
- [ ] 更新 `pyproject.toml` 中对应版本约束
- [ ] 更新 `uv.lock`（如使用 uv）
- [ ] 评估 `torch` CVE-2025-3000 的实际暴露面（CLI 工具可能不直接依赖）
- [ ] **验证**: `pip-audit` 零漏洞
  ```cmd
  pip-audit
  ```
- [ ] 实际完成日期: `____-__-__`

---

### T02: 启用镜像 Cosign 签名

- [ ] 打开 `.github/workflows/ci.yml`，定位第 87-89 行
- [ ] 取消注释 Cosign 签名步骤
- [ ] 确认 `COSIGN_PRIVATE_KEY` secret 已在 GitHub Secrets 中配置
- [ ] 确认 cosign action 版本为最新稳定版
- [ ] **验证**: 推送提交后 CI 产出签名产物
- [ ] 实际完成日期: `____-__-__`

---

### T03: 修复 metrics server 绑定地址

- [ ] 打开 `src/codepilot/metrics.py`，定位第 174 行
- [ ] 将 `0.0.0.0` 改为 `127.0.0.1`
- [ ] 在 `config.py` 中添加 `metrics_bind_address: str = "127.0.0.1"` 配置项
- [ ] `metrics.py` 从配置读取绑定地址
- [ ] **验证**:
  ```cmd
  bandit -r src/ -ll
  ```
  零 B104 告警
- [ ] 实际完成日期: `____-__-__`

---

### T04: 添加 .env.example 文件

- [ ] 创建 `.env.example` 文件
- [ ] 列出以下环境变量（使用占位符值）：
  - `CODEPILOT_API_KEY=sk-your-api-key-here`
  - `CODEPILOT_AUDIT_HMAC_KEY=your-hmac-key-here`
  - `CODEPILOT_OTEL_ENABLED=false`
  - `CODEPILOT_MODEL=claude-sonnet-4-20250514`
  - `CODEPILOT_PROVIDER=anthropic`
  - `CODEPILOT_LOG_LEVEL=INFO`
  - `CODEPILOT_METRICS_ENABLED=false`
- [ ] 确认文件中不含任何真实密钥
- [ ] **验证**: 文件存在且 `grep -r "sk-" .env.example` 仅返回占位符
- [ ] 实际完成日期: `____-__-__`

---

### T05: 验证 .gitignore 包含 .env

- [ ] 检查 `.gitignore` 是否包含 `.env` 行
- [ ] 如不包含，添加 `.env` 到 `.gitignore`
- [ ] 同时添加 `.env.local` 和 `.env.*.local`
- [ ] **验证**:
  ```cmd
  git check-ignore .env
  ```
  返回匹配
- [ ] 实际完成日期: `____-__-__`

---

## P1：高优先级（代码质量 + 类型安全）

### T06: 修复 48 个 mypy --strict 错误

- [ ] 运行基线扫描，记录当前错误清单：
  ```cmd
  mypy src/ --strict
  ```
- [ ] 修复 `shell_exec.py:156` — `os.killpg`/`os.getpgid` Windows 兼容性（用 `hasattr` + 平台检查包裹）
- [ ] 修复 `mcp/client.py` — 添加 `dict[str, Any]` 类型参数；修复 `AsyncExitStack | None` union-attr
- [ ] 修复 `config.py:224` — `dict` → `dict[str, Any]`
- [ ] 修复 `session/manager.py:47` — 类型不匹配
- [ ] 修复其余 9 个文件的类型错误
- [ ] **验证**:
  ```cmd
  mypy src/ --strict
  ```
  Success: no issues found
- [ ] 实际完成日期: `____-__-__`

---

### T07: 修复 64 个 ruff lint 错误

- [ ] 运行自动修复：
  ```cmd
  ruff check --fix src/ tests/
  ```
- [ ] 手动修复剩余 F401（未使用导入）— 确认确实未使用后删除
- [ ] 手动修复 E501（行过长）— 拆行或缩短字符串
- [ ] 手动修复 I001（导入排序）— 按 isort 规则排序
- [ ] **验证**:
  ```cmd
  ruff check src/ tests/
  ```
  All checks passed
- [ ] 实际完成日期: `____-__-__`

---

### T08: 修复 20 个格式化问题

> **依赖**: T07 完成后执行

- [ ] 运行格式化：
  ```cmd
  ruff format src/ tests/
  ```
- [ ] 检查 diff 确认格式化无逻辑变更
- [ ] **验证**:
  ```cmd
  ruff format --check src/ tests/
  ```
  0 files would be reformatted
- [ ] 实际完成日期: `____-__-__`

---

### T09: 修复 vulture 发现的死代码

- [ ] `app.py:686` — 信号处理函数 `signum`/`frame` 参数重命名为 `_` 或添加 `# noqa: Vulture`
- [ ] `logging_config.py:26,40,56` — `method_name` 变量：如 structlog processor 签名要求则加 `# noqa`，否则删除
- [ ] **验证**:
  ```cmd
  vulture src/ --min-confidence 80
  ```
  零发现
- [ ] 实际完成日期: `____-__-__`

---

### T10: 拆分 `run_repl` 上帝函数

- [ ] 阅读 `src/codepilot/app.py:641-791`，理解 `run_repl` 的三个职责
- [ ] 提取 `_read_input()` 方法 — 处理用户输入读取和信号注册
- [ ] 提取 `_dispatch_command(command: str) -> bool` 方法 — 命令路由，返回是否为内置命令
- [ ] 提取 `_run_agent(user_input: str)` 方法 — 调用 agent loop
- [ ] `run_repl` 简化为三方法调用的循环
- [ ] 确保 `signal.signal` 注册在循环外或入口处
- [ ] **验证**:
  ```cmd
  radon cc src/codepilot/app.py -a
  ```
  `run_repl` 复杂度降为 B 级（≤10）
- [ ] 运行现有测试确认无回归：
  ```cmd
  python -m pytest tests/unit/test_app.py -v
  ```
- [ ] 实际完成日期: `____-__-__`

---

### T11: 提取 `_execute_tools` 中的重复逻辑

> **依赖**: T10 完成后更易于阅读

- [ ] 阅读 `src/codepilot/agent/loop.py:678-754`，对比只读分支和非只读分支
- [ ] 提取 `_record_tool_execution(tc, result_str, success, duration_ms)` 方法
- [ ] 提取 `_check_loop_detection(tc, tool_calls_count)` 方法（消除 704-716 与 740-751 重复）
- [ ] 两个分支调用公共方法
- [ ] **验证**:
  ```cmd
  radon cc src/codepilot/agent/loop.py -a
  ```
  `_execute_tools` 复杂度降为 B 级
- [ ] 运行现有测试：
  ```cmd
  python -m pytest tests/unit/test_agent_loop.py -v
  ```
- [ ] 实际完成日期: `____-__-__`

---

### T12: 流式响应字符串拼接优化

- [ ] 打开 `src/codepilot/agent/loop.py`，定位第 520、523 行
- [ ] 在循环前初始化 `text_parts: list[str] = []`
- [ ] 循环内改为 `text_parts.append(event.text)`
- [ ] 循环后改为 `accumulated_text = "".join(text_parts)`
- [ ] 检查 `audit.py:377` 是否有同类问题
- [ ] **验证**:
  ```cmd
  python -m pytest tests/bench/ -v
  ```
  性能不劣于基线
- [ ] 实际完成日期: `____-__-__`

---

## P2：中优先级（安全加固 + SRE）

### T13: MCP inputSchema 验证

- [ ] 打开 `src/codepilot/mcp/client.py`，定位第 140-148 行
- [ ] 添加 `_validate_input_schema(tool)` 函数：
  - 检查 `inputSchema` 是 `dict` 类型
  - 检查包含 `type` 字段且值为 `"object"`
  - 检查 `properties` 字段存在且为 `dict`
  - 如验证失败，log warning 并跳过该工具
- [ ] 编写单元测试覆盖正常 schema 和恶意 schema
- [ ] **验证**:
  ```cmd
  python -m pytest tests/unit/ -k mcp -v
  ```
- [ ] 实际完成日期: `____-__-__`

---

### T14: 集成密钥扫描（detect-secrets）

> **依赖**: T01 完成后配置 pre-commit

- [ ] 安装 detect-secrets: `pip install detect-secrets`
- [ ] 生成基线: `detect-secrets scan > .secrets.baseline`
- [ ] 审查基线中的误报并排除
- [ ] 更新 `.pre-commit-config.yaml` 添加 detect-secrets hook
- [ ] 在 `Makefile` 添加 `secrets-scan` 目标:
  ```makefile
  secrets-scan:
  	detect-secrets scan --baseline .secrets.baseline
  ```
- [ ] **验证**:
  ```cmd
  detect-secrets scan --baseline .secrets.baseline
  ```
  零新发现
- [ ] 实际完成日期: `____-__-__`

---

### T15: UndoTracker 添加大小上限

- [ ] 打开 `src/codepilot/app.py`，定位第 82-88 行 `UndoTracker` 类
- [ ] 添加 `max_stack_size: int = 1000` 参数到 `__init__`
- [ ] 在 `push()` 方法中，当 `len(self._stack) >= self.max_stack_size` 时：
  - `self._stack.pop(0)` 丢弃最旧记录
  - `logger.warning("Undo stack overflow, discarding oldest entry")`
- [ ] 编写单元测试覆盖溢出场景
- [ ] **验证**:
  ```cmd
  python -m pytest tests/unit/test_app.py -k undo -v
  ```
- [ ] 实际完成日期: `____-__-__`

---

### T16: 审计日志异步写入优化

- [ ] 打开 `src/codepilot/audit.py`，定位第 373-379 行
- [ ] 在 `AuditLogger.__init__` 中添加 `fsync_enabled: bool = True` 参数
- [ ] 将 `os.fsync(self._fh.fileno())` 包裹在 `if self.fsync_enabled:`
- [ ] 在 `config.py` 添加 `audit_fsync_enabled: bool = True` 配置项
- [ ] 文档中记录权衡：关闭 fsync 降低持久性保证，换取性能
- [ ] **验证**:
  ```cmd
  python -m pytest tests/unit/ -k audit -v
  ```
- [ ] 实际完成日期: `____-__-__`

---

### T17: 添加 SLI/SLO 定义文档

- [ ] 创建 `docs/slo.md`
- [ ] 定义核心用户旅程的 SLI：
  - **可用性**: `successful_requests / total_requests`（目标 99.9%）
  - **延迟**: LLM 响应 P99 < 30s，工具执行 P99 < 10s
  - **正确性**: 工具执行成功率 > 99%
- [ ] 定义 SLO 目标和 Error Budget
- [ ] 定义测量方法（基于 `metrics.py` 的 Prometheus 指标）
- [ ] 定义 Burn Rate 告警阈值
- [ ] **验证**: 文档存在且 SLO 阈值合理
- [ ] 实际完成日期: `____-__-__`

---

### T18: 添加 devcontainer 配置

- [ ] 创建 `.devcontainer/devcontainer.json`
- [ ] 配置 Python 3.11 开发环境
- [ ] 在 `postCreateCommand` 中安装 ruff/mypy/pytest/pre-commit
- [ ] 配置 VS Code 扩展推荐（Python, Ruff, Pylance）
- [ ] **验证**: 在 VS Code 中能使用 Dev Container 打开
- [ ] 实际完成日期: `____-__-__`

---

## P3：低优先级（改善体验 + 技术债）

### T19: 提取魔法数字为具名常量

- [ ] `rate_limiter.py:78` — `max_requests=10` → `DEFAULT_LLM_RPM = 10`
- [ ] `rate_limiter.py:81` — `max_requests=60` → `DEFAULT_TOOL_RPM = 60`
- [ ] `config.py:52` — `max_tokens=8192` → `DEFAULT_MAX_TOKENS = 8192`
- [ ] `agent/loop.py:270` — `max_tool_calls_per_turn=25` → `DEFAULT_MAX_TOOL_CALLS = 25`
- [ ] 全局搜索其他魔法数字并提取
- [ ] **验证**: `grep -rn "[0-9]\{2,\}" src/ --include="*.py"` 无裸数字
- [ ] 实际完成日期: `____-__-__`

---

### T20: 添加热重载支持

- [ ] 在 `pyproject.toml` 的 `[project.optional-dependencies]` 添加 `watchfiles`
- [ ] 在 `Makefile` 添加 `watch` 目标:
  ```makefile
  watch:
  	watchfiles "python -m codepilot" src/
  ```
- [ ] **验证**: 修改源码后自动重启
- [ ] 实际完成日期: `____-__-__`

---

### T21: 添加数据保留策略

- [ ] 打开 `src/codepilot/session/storage.py`
- [ ] 在 `config.py` 添加 `max_session_age_days: int = 90` 配置项
- [ ] 在 `list_sessions()` 方法中添加自动清理逻辑：
  - 遍历会话文件，检查修改时间
  - 超过 `max_session_age_days` 的文件删除并 log info
- [ ] 添加 `cleanup_old_sessions()` 公共方法
- [ ] 编写单元测试覆盖过期清理
- [ ] **验证**:
  ```cmd
  python -m pytest tests/unit/test_session.py -v
  ```
- [ ] 实际完成日期: `____-__-__`

---

### T22: 统一错误响应过滤

- [ ] 创建 `src/codepilot/security/output_filter.py`
- [ ] 实现 `sanitize_error_response(error: Exception) -> str` 函数：
  - 过滤内部文件路径（正则替换 `d:/Project/...` → `[REDACTED]`）
  - 过滤堆栈追踪（只保留顶层异常消息）
  - 过滤数据库错误细节
  - 过滤环境变量名
- [ ] 在 `shell_exec.py`、`agent/loop.py`、`app.py` 的错误处理中调用
- [ ] 编写单元测试覆盖各种泄露场景
- [ ] **验证**: 错误响应不含内部路径
- [ ] 实际完成日期: `____-__-__`

---

### T23: 修复 benchmark 失败

- [ ] 运行失败的基准测试获取详细错误：
  ```cmd
  python -m pytest tests/bench/test_tool_execution.py::test_read_file_benchmark -v -s
  ```
- [ ] 分析失败原因（可能是 fixture 路径问题或 API 变更）
- [ ] 修复测试代码
- [ ] **验证**:
  ```cmd
  python -m pytest tests/bench/ -v
  ```
  全部通过
- [ ] 实际完成日期: `____-__-__`

---

### T24: 提取 `openai_compat.py` 流式/非流式解析重复逻辑

- [ ] 阅读 `src/codepilot/providers/openai_compat.py:203-375`
- [ ] 对比 `_iter_stream` (203-315) 和非流式方法 (317-375)
- [ ] 提取 `_parse_tool_call_arguments(raw: str | None) -> dict[str, Any]` 公共方法
- [ ] 提取 `_handle_finish_reason(reason: str) -> None` 公共方法
- [ ] 两个方法调用公共方法
- [ ] **验证**:
  ```cmd
  python -m pytest tests/unit/test_providers.py -v
  ```
  功能不变
- [ ] 实际完成日期: `____-__-__`

---

### T25: 清理 `logging_config.py` 空函数

- [ ] 打开 `src/codepilot/logging_config.py`，定位第 55-59 行
- [ ] 检查 `_filter_stdlib_log_level` 是否被引用（`grep -rn "_filter_stdlib_log_level" src/`）
- [ ] 如无引用：删除函数
- [ ] 如有引用（如 structlog processor 链）：添加 `# noqa: Vulture` 或实现实际过滤逻辑
- [ ] **验证**:
  ```cmd
  python -m pytest tests/ -v
  ```
  日志功能不变
- [ ] 实际完成日期: `____-__-__`

---

## 总体验证门控

完成所有 P0 任务后执行：

```cmd
:: P0 验证门控
pip-audit
bandit -r src/ -ll
git check-ignore .env
```

完成所有 P1 任务后执行：

```cmd
:: P1 验证门控
mypy src/ --strict
ruff check src/ tests/
ruff format --check src/ tests/
vulture src/ --min-confidence 80
radon cc src/ -a -nc
python -m pytest tests/ -v
```

完成所有 P2 任务后执行：

```cmd
:: P2 验证门控
python -m pytest tests/ -v
detect-secrets scan --baseline .secrets.baseline
```

---

## 工时估算汇总

| 优先级 | 任务数 | 估算工时 | 建议完成时间 |
|--------|--------|----------|-------------|
| P0     | 5      | 4-6h     | 1 天内      |
| P1     | 7      | 20-28h   | 1 周内      |
| P2     | 6      | 12-18h   | 2 周内      |
| P3     | 7      | 10-16h   | 1 月内      |
| **合计** | **25** | **46-68h** | **约 6 周** |

---

## 风险与注意事项

1. **T06 (mypy strict)**: 修复类型错误可能引入行为变更，每个修复需配套测试验证
2. **T10/T11 (函数拆分)**: 重构有回归风险，必须确保现有测试全通过后再合并
3. **T16 (审计日志 fsync)**: 关闭 fsync 降低持久性保证，仅在高频审计场景下按需关闭
4. **T01 (torch CVE)**: 如 torch 不是直接依赖，评估是否可从依赖树中移除
5. **T22 (错误响应过滤)**: 需平衡调试便利性与信息泄露风险，开发模式可保留完整错误

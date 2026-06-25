# 实施任务清单（垂直审计 v2）

> 基于审计报告 `docs/audit-vertical-v2.md`，按优先级排序。
> 每个任务需在代码注释或文档中记录决策依据。

---

## P0：立即修复（安全关键 + 阻塞 CI）

### T01: 修复 13 个依赖 CVE 漏洞
- **文件**: `pyproject.toml`, `uv.lock`
- **操作**: 升级 pip>=26.1.2, setuptools>=78.1.1, pyarrow>=23.0.1, pymdown-extensions>=10.21.3
- **企业理由**: 已知 CVE 的依赖是供应链攻击的入口，OWASP A06
- **验证**: `pip-audit` 零漏洞

### T02: 启用镜像 Cosign 签名
- **文件**: `.github/workflows/ci.yml:87-89`
- **操作**: 取消注释 Cosign 签名步骤
- **企业理由**: 镜像签名是 SLSA Level 3 和 EU CRA 的基础要求
- **验证**: CI 产出签名文件

### T03: 修复 metrics server 绑定地址
- **文件**: `src/codepilot/metrics.py:174`
- **操作**: 将 `0.0.0.0` 改为 `127.0.0.1`，或添加配置项控制绑定地址
- **企业理由**: bandit B104 告警；共享环境中暴露 metrics 无鉴权
- **验证**: bandit 零告警

### T04: 添加 .env.example 文件
- **文件**: `.env.example`（新建）
- **操作**: 列出所有需要的环境变量（CODEPILOT_API_KEY, CODEPILOT_AUDIT_HMAC_KEY, CODEPILOT_OTEL_ENABLED 等），使用占位符值
- **企业理由**: 新开发者引导的基础要求；防止误配导致安全风险
- **验证**: 文件存在且不含真实密钥

### T05: 验证 .gitignore 包含 .env
- **文件**: `.gitignore`
- **操作**: 确认 `.env` 在 .gitignore 中，如不在则添加
- **企业理由**: 防止密钥泄漏到版本控制
- **验证**: `git check-ignore .env` 返回匹配

---

## P1：高优先级（代码质量 + 类型安全）

### T06: 修复 48 个 mypy --strict 错误
- **文件**: 13 个源文件
- **重点**:
  - `shell_exec.py:156` — `os.killpg`/`os.getpgid` Windows 兼容性类型修复
  - `mcp/client.py` — 添加 `dict[str, Any]` 类型参数；修复 `AsyncExitStack | None` union-attr
  - `config.py:224` — `dict` → `dict[str, Any]`
  - `session/manager.py:47` — 类型不匹配修复
- **企业理由**: 类型安全是防止运行时错误的第一道防线
- **验证**: `mypy src/ --strict` 零错误

### T07: 修复 64 个 ruff lint 错误
- **文件**: 多个源文件和测试文件
- **操作**: `ruff check --fix src/ tests/` 自动修复 28 个，手动修复剩余 36 个
- **企业理由**: 代码风格一致性是团队协作的基础
- **验证**: `ruff check src/ tests/` 零错误

### T08: 修复 20 个格式化问题
- **文件**: 20 个需重新格式化的文件
- **操作**: `ruff format src/ tests/`
- **企业理由**: 格式化自动化减少 code review 中的风格争论
- **验证**: `ruff format --check src/ tests/` 零差异

### T09: 修复 vulture 发现的死代码
- **文件**: `app.py:686`, `logging_config.py:26,40,56`
- **操作**: 将未使用的参数重命名为 `_` 或添加 `# noqa` 注释（如 structlog processor 签名要求）
- **企业理由**: 死代码增加维护负担和认知负荷
- **验证**: `vulture src/ --min-confidence 80` 零发现

### T10: 拆分 `run_repl` 上帝函数
- **文件**: `src/codepilot/app.py:641-791`
- **操作**: 拆分为 `_read_input()`、`_dispatch_command()`、`_run_agent()` 三个方法
- **企业理由**: 单一职责原则；圈复杂度 D 级降至 B 级
- **验证**: radon cc `run_repl` 降级为 B

### T11: 提取 `_execute_tools` 中的重复逻辑
- **文件**: `src/codepilot/agent/loop.py:678-754`
- **操作**: 提取 `_record_tool_execution(tc, result_str, success, duration_ms)` 方法，消除只读/非只读分支的重复代码
- **企业理由**: DRY 原则；减少维护时遗漏修改的风险
- **验证**: radon cc `_execute_tools` 降级为 B

### T12: 流式响应字符串拼接优化
- **文件**: `src/codepilot/agent/loop.py:520,523`
- **操作**: 将 `accumulated_text += event.text` 改为 `text_parts: list[str] = []` + `"".join(text_parts)`
- **企业理由**: Python 字符串不可变，`+=` 在循环中产生 O(n²) 复杂度
- **验证**: 基准测试性能提升

---

## P2：中优先级（安全加固 + SRE）

### T13: MCP inputSchema 验证
- **文件**: `src/codepilot/mcp/client.py:140-148`
- **操作**: 对 MCP 服务器返回的 `tool.inputSchema` 做基本验证（必须是 dict、有 type 字段、有 properties 字段）
- **企业理由**: MCP 是外部信任边界，恶意 inputSchema 可操纵 LLM 行为
- **验证**: 单元测试覆盖恶意 schema 场景

### T14: 集成密钥扫描（detect-secrets）
- **文件**: `.pre-commit-config.yaml`（新建或更新）, `Makefile`
- **操作**: 添加 detect-secrets pre-commit hook 和 `make secrets-scan` 目标
- **企业理由**: 防止密钥泄漏到版本控制；OWASP A07
- **验证**: `detect-secrets scan` 零发现

### T15: UndoTracker 添加大小上限
- **文件**: `src/codepilot/app.py:82-88`
- **操作**: 添加 `max_stack_size: int = 1000` 参数，超过时丢弃最旧记录并 warn
- **企业理由**: 防止长时间会话内存泄漏
- **验证**: 单元测试覆盖溢出场景

### T16: 审计日志异步写入优化
- **文件**: `src/codepilot/audit.py:373-379`
- **操作**: 将 `os.fsync` 改为可选（通过配置控制），高频场景使用批量写入
- **企业理由**: `os.fsync` 是同步系统调用，在高频审计场景下阻塞事件循环
- **权衡**: 降低持久性保证换取性能；默认保持 fsync，配置允许关闭
- **验证**: 基准测试对比

### T17: 添加 SLI/SLO 定义文档
- **文件**: `docs/slo.md`（新建）
- **操作**: 定义核心用户旅程的 SLI（可用性、延迟、正确性）和 SLO 目标
- **企业理由**: SRE 实践的核心；没有 SLO 就没有可靠性目标
- **验证**: 文档存在且 SLO 阈值合理

### T18: 添加 devcontainer 配置
- **文件**: `.devcontainer/devcontainer.json`（新建）
- **操作**: 配置 Python 3.11 开发环境，安装 ruff/mypy/pytest
- **企业理由**: 解决"在我机器上能跑"问题；降低新开发者上手成本
- **验证**: 在 VS Code 中能使用 Dev Container 打开

---

## P3：低优先级（改善体验 + 技术债）

### T19: 提取魔法数字为具名常量
- **文件**: `rate_limiter.py`, `config.py`, `agent/loop.py`
- **操作**: `max_requests=10` → `DEFAULT_LLM_RPM = 10`；`max_tool_calls_per_turn=25` → `DEFAULT_MAX_TOOL_CALLS = 25`
- **企业理由**: 具名常量比魔法数字更易理解和维护
- **验证**: 无魔法数字

### T20: 添加热重载支持
- **文件**: `Makefile`, `pyproject.toml`
- **操作**: 添加 `watchfiles` 可选依赖和 `make watch` 目标
- **企业理由**: 开发效率提升
- **验证**: 修改源码后自动重启

### T21: 添加数据保留策略
- **文件**: `src/codepilot/session/storage.py`
- **操作**: 添加 `max_session_age_days: int = 90` 配置，`list_sessions` 时自动清理过期会话
- **企业理由**: GDPR 数据最小化原则；防止磁盘空间耗尽
- **验证**: 过期会话被清理

### T22: 统一错误响应过滤
- **文件**: 新建 `src/codepilot/security/output_filter.py`
- **操作**: 统一过滤错误响应中的内部路径、堆栈追踪、数据库错误细节
- **企业理由**: OWASP A05 安全配置错误；错误信息泄露内部实现
- **验证**: 错误响应不含内部路径

### T23: 修复 benchmark 失败
- **文件**: `tests/bench/test_tool_execution.py`
- **操作**: 修复 `test_read_file_benchmark` 失败
- **企业理由**: 基准测试是防止性能回退的基础
- **验证**: 所有基准测试通过

### T24: 提取 `openai_compat.py` 流式/非流式解析重复逻辑
- **文件**: `src/codepilot/providers/openai_compat.py:203-375`
- **操作**: 提取 `_parse_tool_call_arguments()` 和 `_handle_finish_reason()` 公共方法
- **企业理由**: DRY 原则
- **验证**: 功能不变，代码行数减少

### T25: 清理 `logging_config.py` 空函数
- **文件**: `src/codepilot/logging_config.py:55-59`
- **操作**: `_filter_stdlib_log_level` 是空函数，如无未来计划则删除
- **企业理由**: 死代码增加认知负荷
- **验证**: 日志功能不变

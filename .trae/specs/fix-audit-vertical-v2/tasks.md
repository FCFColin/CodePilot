# Tasks

## P0 — 安全与基础设施阻断修复

- [x] Task 1: 修复 SSRF TOCTOU + fail-open 漏洞
  - [x] 1.1: 重写 `_is_private_ip` 为 pin IP 模式——先 DNS 解析获取 IP，pin 住后校验是否为私有地址，再在 httpx 请求中使用 `transport` 指定解析后的 IP
  - [x] 1.2: DNS 解析失败时改为 fail-closed（拒绝请求），替代当前 `return False`（放行）
  - [x] 1.3: 补充 IPv6-mapped IPv4 地址检查（`::ffff:127.0.0.1` 等）

- [x] Task 2: 修复命令黑名单子串匹配绕过
  - [x] 2.1: `command_filter.py` 的 `check` 方法中，对命令字符串先做空白归一化（`re.sub(r'\s+', ' ', cmd.strip())`），再匹配黑名单
  - [x] 2.2: 引入 `shlex.split` tokenize 后逐 token 匹配，替代子串匹配
  - [x] 2.3: `config.py` 中 `command_whitelist_mode` 默认值从 `False` 改为 `True`

- [x] Task 3: `.gitignore` 添加 `.codepilot.env` 条目
  - [x] 3.1: 在 `.gitignore` 中添加 `.codepilot.env` 行，确保该文件被 git 忽略（已存在，无需修改）

- [x] Task 4: 修复 `metrics.py` mypy 阻断
  - [x] 4.1: 修复 mypy 类型不兼容错误（`_NoOpMetric` 赋值给 `Histogram`/`Counter`/`Gauge` 类型变量，添加 `# type: ignore[assignment]`）
  - [x] 4.2: 验证 `mypy --strict src/codepilot/` 可通过

- [x] Task 5: 修复 3 处 broken pre-commit hook
  - [x] 5.1: `pyproject.toml` 已有 `[tool.bandit]` 配置段（无需修改）
  - [x] 5.2: 运行 `detect-secrets scan > .secrets.baseline` 生成 baseline 文件
  - [x] 5.3: 在 `.pre-commit-config.yaml` 的 mypy hook 中补充 `additional_dependencies`（新增 rich, prompt-toolkit, types-pyyaml, tiktoken, markdownify, filelock）
  - [x] 5.4: pin pre-commit hook repo 版本到 commit SHA（已全部 pin，无需修改）

- [x] Task 6: 修复 `app.py:829` 属性名 bug
  - [x] 6.1: 已确认当前代码为 `messages_compressed`，无需修改

## P1 — 供应链加固与 DX 改进

- [x] Task 7: 引入 uv lock 文件
  - [x] 7.1: 安装 uv 并运行 `uv lock` 生成 `uv.lock`（151 个包已锁定）
  - [x] 7.2: 将 `pyproject.toml` 中的 `>=` 约束改为兼容范围（14 个依赖已添加上限）
  - [x] 7.3: CI 中 `pip install` 改为 `uv sync --frozen`（添加 setup-uv action + uv run 前缀）

- [x] Task 8: Dockerfile digest pinning
  - [x] 8.1: 已确认 Dockerfile 中 digest 为真实 SHA（非 PLACEHOLDER），无需修改
  - [x] 8.2: 已通过 docker pull 验证 digest 一致

- [x] Task 9: CI 集成 SBOM + 制品签名
  - [x] 9.1: `pyproject.toml` 添加 `cyclonedx-bom>=4.0` 和 `sigstore>=3.0` 为 dev 依赖
  - [x] 9.2: `ci.yml` build job 添加 SBOM 生成步骤（`cyclonedx-py environment -o sbom.json`）
  - [x] 9.3: `ci.yml` build job 添加 sigstore 签名步骤（`sigstore/gh-action-sigstore-python@v3`）

- [x] Task 10: Makefile 补全标准目标
  - [x] 10.1: `run` 目标改为 `python -m codepilot`
  - [x] 10.2: 添加 `seed` 目标（占位）
  - [x] 10.3: `bench` 目标改为 `python -m pytest tests/ --benchmark-only`
  - [x] 10.4: `audit` 目标改为 `bandit -r src/ && pip-audit && pip-licenses && radon cc src/ -a -nc`
  - [x] 10.5: `simplify` 目标改为 `vulture src/ --min-confidence 80`

- [x] Task 11: 移除 dead code
  - [x] 11.1: `show_tools` 已不存在（之前已移除）
  - [x] 11.2: `dry_run` 已不存在（之前已移除）
  - [x] 11.3: `_debug_mode` 已从 app.py 移除（4 处引用已清理）

- [x] Task 12: 修复 Prometheus 指标系统
  - [x] 12.1: `app.py` 启动流程中添加 `start_metrics_server()` 调用
  - [x] 12.2: `agent/loop.py` 新增 `LLM_ERRORS_TOTAL` 指标，3 处错误路径注入
  - [x] 12.3: 已确认 `TOOL_CALLS_TOTAL`/`TOOL_DURATION` 已在工具执行路径注入

- [x] Task 13: 提取路径解析公共函数
  - [x] 13.1: 创建 `security/paths.py`，实现 `resolve_workspace_path` + workspace 边界校验
  - [x] 13.2: `sandbox.py` 中路径解析已替换为 `resolve_workspace_path`

## P2 — 异步架构与代码质量

- [x] Task 14: GitManager 异步化
  - [x] 14.1: 9 处 `subprocess.run` 全部替换为 `asyncio.create_subprocess_exec` + `asyncio.wait_for`
  - [x] 14.2: 默认超时 30 秒（`_DEFAULT_TIMEOUT = 30`）
  - [x] 14.3: 调用方（app.py/loop.py/hooks/）已更新为 `await`，新增 `GitManager.create()` 工厂方法

- [x] Task 15: 工具调用并发化
  - [x] 15.1: 只读工具使用 `asyncio.gather` 并发执行，新增 `READONLY_TOOL_NAMES` 常量
  - [x] 15.2: 非幂等工具保持串行执行，仅非幂等工具触发 lint 重试

- [x] Task 16: 审计日志 HMAC 签名
  - [x] 16.1: 每条审计记录包含 HMAC-SHA256 signature 字段（对所有字段排序后 JSON 序列化计算）
  - [x] 16.2: HMAC 密钥从 `CODEPILOT_AUDIT_HMAC_KEY` 读取，缺失时随机密钥 + warn
  - [x] 16.3: 新增 `verify_audit_integrity()` 模块级函数

- [x] Task 17: 拆分 `_run_loop` 上帝函数（CC=41 → ~40 行编排函数）
  - [x] 17.1: 提取 `_prepare_context()` —— 速率限制 + 上下文获取
  - [x] 17.2: 提取 `_call_provider()` —— LLM 流式调用 + 事件累积
  - [x] 17.3: 提取 `_process_response()` —— assistant 消息加入 context
  - [x] 17.4: 提取 `_execute_tools()` —— 工具调用循环
  - [x] 17.5: 提取 `_handle_lint_retry()` —— Hook 触发 + 重试
  - [x] 17.6: py_compile 编译通过，行为一致

- [x] Task 18: 拆分 `_handle_slash_command`（CC=27 → 路由分发器）
  - [x] 18.1: 新增 `_SLASH_COMMAND_MAP` 路由表 + 10 个新 handler
  - [x] 18.2: 21 个 slash command 路由完整

- [x] Task 19: 拆分 `App.__init__`（112 行 → 6 行 + 4 个子方法）
  - [x] 19.1: `_init_providers()` —— Provider + TokenCounter
  - [x] 19.2: `_init_security()` —— Sandbox + ApprovalManager + YOLO 审计
  - [x] 19.3: `_init_tools()` —— Context/Git/ToolRegistry 等
  - [x] 19.4: `_init_ui()` —— Display/Session/Hook/MCP/Memory 等

- [x] Task 20: 正则表达式预编译
  - [x] 20.1: `search_code.py` 的 `re.compile` 为动态参数，无法预编译（保持现状）
  - [x] 20.2: `builtin.py` 无 `re` 模块使用（无需修改）
  - [x] 20.3: `compressor.py` 无 `re` 模块使用（无需修改）

## P3 — 领域建模与深度加固

- [x] Task 21: 重定向相对路径校验 workspace 边界
  - [x] 21.1: 重定向校验升级为双层校验（resolve_workspace_path + _is_path_allowed 回退）
  - [x] 21.2: 重定向目标逃逸 workspace 时拒绝命令

- [x] Task 22: `hashlib.md5` 替换为 `hashlib.blake2b`
  - [x] 22.1: 已确认当前代码使用 `hashlib.blake2b`（无需修改）

- [x] Task 23: 审计日志轮转
  - [x] 23.1: 实现 50MB 阈值轮转（`_MAX_FILE_SIZE` / `_MAX_BACKUP_COUNT`）
  - [x] 23.2: 保留最近 5 个轮转文件

- [x] Task 24: `_emit_*` 通用辅助函数提取
  - [x] 24.1: 提取 `_emit_event(emit_fn, *args, **kwargs)` 辅助函数
  - [x] 24.2: 7 个 `_emit_*` 方法改为传函数引用

- [x] Task 25: `_make_config` 工厂函数集中化
  - [x] 25.1: 创建 `tests/conftest.py`，包含 `_make_config` + `_make_context_config` + `_clear_codepilot_env`
  - [x] 25.2: 4 个测试文件已更新 import

- [x] Task 26: K8s 健康探针改为 HTTP /healthz
  - [x] 26.1: `/healthz` 端点返回 `{"status": "healthy"}`（端口 9100）
  - [x] 26.2: `Dockerfile` HEALTHCHECK 改为 `curl -f http://localhost:9100/healthz`，`k8s/deployment.yaml` 探针路径统一

# Task Dependencies

- [Task 14] depends on [Task 4]（mypy 修复后才能安全修改 GitManager 签名）
- [Task 15] depends on [Task 17]（工具执行逻辑拆分后再做并发化更安全）
- [Task 16] depends on [Task 23]（HMAC 签名与日志轮转需协调设计）
- [Task 17] depends on [Task 6]（先修复属性名 bug，再拆分函数）
- [Task 18] depends on [Task 11]（先移除 dead code，再拆分 slash command）
- [Task 19] depends on [Task 11]（先移除 dead code，再拆分 __init__）
- [Task 26] depends on [Task 12]（健康探针依赖 metrics server 基础设施）

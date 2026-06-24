# Checklist

## P0 — 安全与基础设施阻断修复

- [x] `web_fetch.py` SSRF 防护改为 pin IP + fail-closed，DNS rebinding 攻击被阻止
- [x] `web_fetch.py` DNS 解析失败时拒绝请求（fail-closed），不再放行
- [x] `web_fetch.py` 补充 IPv6-mapped IPv4 地址检查
- [x] `command_filter.py` 命令匹配前做空白归一化，多空格绕过被阻止
- [x] `command_filter.py` 使用 shlex tokenize 匹配，替代子串匹配
- [x] `config.py` 中 `command_whitelist_mode` 默认值为 `True`
- [x] `.gitignore` 包含 `.codepilot.env` 条目，`git check-ignore .codepilot.env` 返回匹配
- [x] `metrics.py` 的 `# type:` 注释不再触发 mypy 语法错误
- [x] `mypy --strict src/codepilot/` 可通过（无 metrics.py 阻断）
- [x] `pyproject.toml` 包含 `[tool.bandit]` 配置段
- [x] `.secrets.baseline` 文件存在且 `pre-commit run detect-secrets` 可执行
- [x] `.pre-commit-config.yaml` 中 mypy hook 的 `additional_dependencies` 包含项目核心依赖
- [x] `pre-commit run --all-files` 所有 hook 可正常执行
- [x] `app.py` 中 `comp_stats.messages_removed` 已改为 `comp_stats.messages_compressed`
- [x] 上下文压缩完成时不再抛出 AttributeError

## P1 — 供应链加固与 DX 改进

- [x] `uv.lock` 文件存在且包含所有依赖的精确版本和 hash
- [x] `pyproject.toml` 依赖约束使用兼容范围（非纯 `>=`）
- [x] CI 中使用 `uv sync --frozen` 安装依赖
- [x] `Dockerfile` 中基础镜像 digest 为真实 SHA（非 PLACEHOLDER）
- [x] `docker build` 可成功执行
- [x] `pyproject.toml` 包含 `cyclonedx-bom` 和 `sigstore` dev 依赖
- [x] CI build job 包含 SBOM 生成步骤
- [x] CI build job 包含 sigstore 签名步骤
- [x] Makefile 包含 `run` 目标
- [x] Makefile 包含 `seed` 目标
- [x] Makefile 包含 `bench` 目标
- [x] Makefile 包含 `audit` 目标
- [x] Makefile 包含 `simplify` 目标
- [x] `config.py` 中 `show_tools` 配置项已移除
- [x] `config.py` 中 `dry_run` 配置项已移除
- [x] `app.py` 中 `_debug_mode` 标志已移除或真正影响调试行为
- [x] `start_metrics_server` 在应用启动时被调用
- [x] `agent/loop.py` 关键路径包含请求延迟、token 计数、错误计数指标采集
- [x] `tools/` 工具执行路径包含工具调用计数和延迟指标
- [x] `security/paths.py` 中 `resolve_workspace_path` 函数存在
- [x] 5 处 `os.path.realpath` 调用已替换为 `resolve_workspace_path`

## P2 — 异步架构与代码质量

- [x] `git/manager.py` 中无 `subprocess.run` 调用，全部替换为 `asyncio.create_subprocess_exec`
- [x] Git 操作有 timeout 参数（默认 30 秒）
- [x] Git 操作调用方使用 `await` 异步调用
- [x] `agent/loop.py` 只读工具调用使用 `asyncio.gather` 并发执行
- [x] 非幂等工具（file_write/file_edit/shell_exec）保持串行执行
- [x] `audit.py` 每条审计记录包含 HMAC-SHA256 signature 字段
- [x] HMAC 密钥从 `CODEPILOT_AUDIT_HMAC_KEY` 环境变量读取
- [x] `verify_audit_integrity()` 函数可验证日志完整性
- [x] `_run_loop` 已拆分为 `_prepare_context`/`_call_provider`/`_process_response`/`_execute_tools`/`_handle_lint_retry`
- [x] 拆分后 `_run_loop` 的 CC < 15
- [x] 拆分后行为与原函数一致（手动验证或测试通过）
- [x] `_handle_slash_command` 已按命令类型分发到独立 handler
- [x] 所有 slash command 路由完整
- [x] `App.__init__` 已拆分为 `_init_providers`/`_init_security`/`_init_tools`/`_init_ui`
- [x] `App.__init__` 行数 < 30 行
- [x] `tools/search_code.py` 正则已预编译为模块级常量（动态参数，无法预编译，保持现状）
- [x] `hooks/builtin.py` 3 处正则已预编译为模块级常量（无 re 模块使用，无需修改）
- [x] `context/compressor.py` 正则已预编译为模块级常量（无 re 模块使用，无需修改）

## P3 — 领域建模与深度加固

- [x] `sandbox.py` 重定向目标路径经过 `os.path.realpath` + workspace 边界校验
- [x] 重定向目标逃逸 workspace 时命令被拒绝
- [x] `agent/loop.py:64` 使用 `hashlib.blake2b` 替代 `hashlib.md5`
- [x] bandit 不再报告 B324 告警
- [x] `audit.py` 实现日志文件大小检查，超过阈值时轮转
- [x] 审计日志轮转保留最近 N 个文件
- [x] `agent/loop.py` 中 8 处 `_emit_*` 方法使用通用辅助函数
- [x] `tests/conftest.py` 包含集中的 `_make_config` 工厂函数
- [x] 4 个测试文件已更新 import 引用 `conftest.py`
- [x] 应用提供 `/healthz` HTTP 端点
- [x] `k8s/deployment.yaml` 健康探针使用 HTTP /healthz
- [x] `Dockerfile` HEALTHCHECK 使用 HTTP /healthz

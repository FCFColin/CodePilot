# 审计问题修复 Spec

## Why
项目审计报告（`docs/audit-vertical-v2.md`）发现 89 项问题（4 Critical / 14 High / 31 Medium / 40 Low），涉及安全漏洞、供应链缺口、异步架构缺陷、可观测性失效、代码质量不达标等系统性问题，需按优先级分批修复。

## What Changes

### P0 — 安全与基础设施阻断修复（6 项）
- 修复 `web_fetch.py` SSRF TOCTOU + fail-open 漏洞
- 修复 `command_filter.py` 黑名单子串匹配绕过 + 默认白名单关闭
- `.gitignore` 添加 `.codepilot.env` 条目
- 修复 `metrics.py` mypy 阻断（`# type:` 注释误解析）
- 修复 3 处 broken pre-commit hook（bandit 配置缺失、detect-secrets baseline 缺失、mypy additional_dependencies 为空）
- 修复 `app.py:829` 属性名 bug（`messages_removed` → `messages_compressed`）

### P1 — 供应链加固与 DX 改进（7 项）
- 引入 `uv` 生成 lock 文件，替代 `>=` 下限约束
- Dockerfile digest pinning（替换 PLACEHOLDER）
- CI 集成 SBOM 生成（cyclonedx-py）+ 制品签名（sigstore-python）
- Makefile 补全 7 个标准目标（run/migrate/seed/generate/bench/audit/simplify）
- 移除 dead code（`show_tools`/`dry_run`/`_debug_mode`）
- 修复 Prometheus 指标采集点（注入 observe/inc/set 调用 + 调用 start_metrics_server）
- 提取路径解析公共函数 `security.paths.resolve_workspace_path`

### P2 — 异步架构与代码质量（7 项）
- GitManager 9 处 `subprocess.run` 异步化
- `agent/loop.py` 工具调用并发化（`asyncio.gather`）
- 审计日志 HMAC 签名防篡改
- 拆分 `_run_loop` 上帝函数（CC=41）
- 拆分 `_handle_slash_command`（CC=27）
- 拆分 `App.__init__`（112 行）
- 正则表达式预编译（4 处函数内 `re.compile` → 模块级常量）

### P3 — 领域建模与深度加固（6 项）
- 重定向相对路径校验 workspace 边界（`sandbox.py:342-356`）
- `hashlib.md5` 替换为 `hashlib.blake2b`
- 审计日志轮转（当前无限增长）
- `_emit_*` 通用辅助函数提取（8 处 try/except 模板）
- `_make_config` 工厂函数集中化（4 个测试文件）
- K8s 健康探针改为 HTTP /healthz

## Impact
- Affected code: `web_fetch.py`, `command_filter.py`, `.gitignore`, `metrics.py`, `app.py`, `pre-commit-config.yaml`, `pyproject.toml`, `Dockerfile`, `ci.yml`, `Makefile`, `config.py`, `agent/loop.py`, `git/manager.py`, `audit.py`, `security/sandbox.py`, `hooks/builtin.py`, `tools/search_code.py`, `context/compressor.py`, `session/storage.py`, `k8s/deployment.yaml`
- **BREAKING**: `command_filter.py` 默认启用白名单模式可能影响现有用户命令执行

## ADDED Requirements

### Requirement: SSRF 防护加固
系统 SHALL 在 `web_fetch.py` 中实现 pin IP + fail-closed 的 SSRF 防护，替代当前 TOCTOU + fail-open 实现。

#### Scenario: DNS rebinding 攻击被阻止
- **WHEN** 攻击者通过 LLM 控制的 URL 发起请求，且 DNS 解析首次返回公网 IP
- **THEN** 系统 SHALL 在实际 HTTP 请求时 pin 住首次解析的 IP，阻止 DNS rebinding 返回内网 IP

#### Scenario: DNS 解析失败时 fail-closed
- **WHEN** `_is_private_ip` DNS 解析失败
- **THEN** 系统 SHALL 拒绝请求（fail-closed），而非放行（fail-open）

### Requirement: 命令过滤白名单模式
系统 SHALL 默认启用命令白名单模式，并对命令进行空白归一化 + shlex tokenize 后匹配。

#### Scenario: 多空格绕过被阻止
- **WHEN** LLM 生成 `rm  -rf  /`（含多空格）
- **THEN** 系统 SHALL 归一化空白后匹配黑名单，阻止执行

#### Scenario: 白名单模式默认启用
- **WHEN** 用户未显式配置 `command_whitelist_mode`
- **THEN** 系统 SHALL 默认启用白名单模式

### Requirement: .codepilot.env 泄漏防护
系统 SHALL 确保 `.codepilot.env` 被 `.gitignore` 覆盖，防止 API Key 意外提交。

#### Scenario: .codepilot.env 被 gitignore 匹配
- **WHEN** 开发者将 API Key 写入 `.codepilot.env`
- **THEN** git SHALL 忽略该文件，阻止意外提交

### Requirement: metrics.py mypy 兼容
系统 SHALL 确保 `metrics.py` 可通过 mypy --strict 检查。

#### Scenario: mypy 不再阻断
- **WHEN** 运行 `mypy --strict src/`
- **THEN** `metrics.py` 不产生语法错误

### Requirement: pre-commit hook 可用
系统 SHALL 确保所有 pre-commit hook 可正常执行。

#### Scenario: bandit 配置生效
- **WHEN** 运行 `pre-commit run bandit`
- **THEN** bandit 使用 `pyproject.toml` 中的 `[tool.bandit]` 配置

#### Scenario: detect-secrets baseline 存在
- **WHEN** 运行 `pre-commit run detect-secrets`
- **THEN** `.secrets.baseline` 文件存在且可被引用

#### Scenario: mypy 可导入第三方库
- **WHEN** 运行 `pre-commit run mypy`
- **THEN** mypy 可正确解析第三方库类型

### Requirement: app.py 属性名修复
系统 SHALL 修复 `app.py:829` 的属性名引用错误。

#### Scenario: CompressionStats 属性正确引用
- **WHEN** 上下文压缩完成并输出统计信息
- **THEN** 系统 SHALL 引用 `messages_compressed` 而非 `messages_removed`，不抛出 AttributeError

### Requirement: 供应链可重现性
系统 SHALL 通过 uv lock 文件 + Dockerfile digest pinning + SBOM + 制品签名实现 SLSA Level 1。

#### Scenario: 依赖可重现构建
- **WHEN** 在不同机器上执行 `uv sync --frozen`
- **THEN** 依赖版本完全一致

#### Scenario: Dockerfile 可构建
- **WHEN** 执行 `docker build`
- **THEN** 基础镜像 digest 为真实 SHA，非 PLACEHOLDER

### Requirement: Prometheus 指标系统生效
系统 SHALL 在关键路径注入指标采集点，并启动 metrics server。

#### Scenario: 指标可观测
- **WHEN** 应用运行并处理请求
- **THEN** Prometheus 指标端点暴露黄金信号（延迟/流量/错误/饱和度）

### Requirement: GitManager 异步化
系统 SHALL 将 GitManager 中 9 处 `subprocess.run` 替换为 `asyncio.create_subprocess_exec`。

#### Scenario: Git 操作不阻塞事件循环
- **WHEN** 执行 `git status`/`git log` 等 Git 操作
- **THEN** 操作异步执行，不阻塞 asyncio 事件循环

### Requirement: 工具调用并发化
系统 SHALL 对只读工具调用使用 `asyncio.gather` 并发执行。

#### Scenario: 多个只读工具并发执行
- **WHEN** LLM 一次返回多个只读工具调用（如 read_file）
- **THEN** 系统 SHALL 并发执行这些调用

### Requirement: 审计日志 HMAC 签名
系统 SHALL 为审计日志记录添加 HMAC 签名，防止篡改。

#### Scenario: 审计记录不可篡改
- **WHEN** 审计日志被写入
- **THEN** 每条记录 SHALL 包含 HMAC signature 字段

#### Scenario: 篡改可检测
- **WHEN** 审计日志被篡改
- **THEN** 验证时 SHALL 检测到签名不匹配

### Requirement: 上帝函数拆分
系统 SHALL 将 CC > 15 的函数拆分为职责单一的子函数。

#### Scenario: _run_loop 拆分
- **WHEN** `_run_loop` 函数被调用
- **THEN** 其逻辑 SHALL 由 `_prepare_context`/`_call_provider`/`_process_response`/`_execute_tools`/`_handle_lint_retry` 等子函数组合实现

### Requirement: 重定向路径校验
系统 SHALL 校验重定向目标路径不逃逸 workspace 边界。

#### Scenario: 重定向逃逸被阻止
- **WHEN** 命令重定向目标为 `../../etc/passwd`
- **THEN** 系统 SHALL 拒绝该重定向

### Requirement: MD5 替换为 BLAKE2b
系统 SHALL 将 `hashlib.md5` 替换为 `hashlib.blake2b`。

#### Scenario: 循环检测使用安全哈希
- **WHEN** `LoopDetector` 计算消息哈希
- **THEN** 系统 SHALL 使用 `hashlib.blake2b` 而非 `hashlib.md5`

### Requirement: 审计日志轮转
系统 SHALL 实现审计日志轮转，防止无限增长。

#### Scenario: 审计日志自动轮转
- **WHEN** 审计日志文件超过指定大小
- **THEN** 系统 SHALL 自动轮转日志文件

### Requirement: K8s 健康探针有效性
系统 SHALL 将 K8s 健康探针从 `--version` 改为 HTTP /healthz。

#### Scenario: 健康探针验证应用可用性
- **WHEN** K8s 执行 liveness/readiness 探针
- **THEN** 探针 SHALL 验证应用核心功能可用，而非仅验证二进制存在

## MODIFIED Requirements

### Requirement: 命令过滤默认行为
`config.py` 中 `command_whitelist_mode` 默认值从 `False` 改为 `True`。用户需显式设置 `command_whitelist_mode: False` 才能使用黑名单模式。

### Requirement: .gitignore 覆盖范围
`.gitignore` 中 `.env*` 规则 SHALL 扩展为同时匹配 `.env*` 和 `.codepilot.env`。

## REMOVED Requirements

### Requirement: dead code 移除
**Reason**: `show_tools`/`dry_run`/`_debug_mode` 三个配置项未实际使用，属于 dead code
**Migration**: 移除这三个配置项，如有外部依赖需确认后移除

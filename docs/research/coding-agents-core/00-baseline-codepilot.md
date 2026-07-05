# CodePilot 核心能力基线文档

> 调研日期：2026-07-05
> 调研范围：CodePilot 非 TUI 核心模块（TUI 由 research-tui-clis 负责）
> 锚点文档：[docs/architecture.md](../../../docs/architecture.md)、[ADR-008](../../../docs/adr/008-rich-prompt-toolkit.md)、[ADR-012](../../../docs/adr/012-build-vs-reuse.md)、[ADR-014](../../../docs/adr/014-strip-enterprise-infra.md)、[ADR-016](../../../docs/adr/016-event-based-provider-streaming.md)、[ADR-018](../../../docs/adr/018-sqlite-repomap-cache.md)、[ADR-019](../../../docs/adr/019-filelock-cross-process-sync.md)

---

## 1. 技术栈速览

| 层面 | 技术 |
|---|---|
| 语言 | Python 3.11–3.13 |
| 构建 | hatchling + uv workspace（monorepo: `packages/codepilot-security`、`packages/codepilot-tools`、`packages/codepilot-foundation`） |
| UI | Rich（渲染）+ prompt_toolkit（输入），非完整 TUI（ADR-008） |
| 数据模型 | Pydantic v2 + BaseSettings（ADR-001） |
| 日志 | structlog JSON 结构化日志（ADR-002） |
| 依赖注入 | Protocol 结构子类型（ADR-003），组合根模式在 `App` 类中组装 |
| LLM SDK | openai SDK + anthropic SDK |
| Token 计数 | tiktoken（ADR-007） |
| 可选依赖 | tree-sitter-language-pack、networkx、mcp、watchfiles、filelock |
| 弹性原语 | aiobreaker（熔断）+ tenacity（重试）+ aiolimiter（限流）（ADR-014） |
| 架构模式 | 单用户、单进程本地 CLI（ADR-014），组合根（Composition Root） |

---

## 2. 13 个现有模块详述

### 模块 1：Agent Loop / Pipeline

| 属性 | 值 |
|---|---|
| 文件路径 | `src/codepilot/agent/loop.py`、`pipeline.py`、`loop_detector.py`、`rate_guard.py`、`lint_retry.py`、`dry_run.py`、`tool_executor.py`、`events.py`、`session_recorder.py` |
| 核心类 | `AgentLoop`（`loop.py:73`）、`Pipeline`（`pipeline.py`）、`ModeConfig`（`pipeline.py:33`）、`LoopDetector`（`loop_detector.py:15`） |
| 核心函数 | `AgentLoop.run()`、`Pipeline._run_loop()`、`LoopDetector.record_call()`（`loop_detector.py:23`） |

**关键设计：**
- **act/plan 双模式**：`ModeConfig`（`pipeline.py:33`）定义模式配置——`ACT_MODE`（`pipeline.py:53`）全工具可用，`PLAN_MODE`（`pipeline.py:59`）仅只读工具 + plan 专属 system prompt。模式切换通过 `AgentRole`（`role.py`）实现 code/ask/plan 三角色。
- **循环检测**：`LoopDetector`（`loop_detector.py:15`）使用滚动哈希窗口（blake2b），窗口大小 5、最大重复 3 次即判定循环，替代了早期的 `difflib.SequenceMatcher`。
- **速率守护**：`rate_guard.py` 中的 `ToolExecService` 管理工具执行速率，`READONLY_TOOL_NAMES` 定义只读工具集。
- **Lint 重试**：`lint_retry.py` 中 `LintRetryService`，`MAX_LINT_RETRIES` 限制重试次数。工具执行后触发 `HookRegistry.trigger(HookEvent.TOOL_CALL_AFTER)`，若 Hook 返回 `should_retry=True` 则将 lint 错误回传 LLM 修复。
- **Dry Run**：`dry_run.py` 支持 `--dry-run` 模式，工具调用不实际执行只输出意图。
- **事件分发**：`events.py` 中 `UIEventService` 和 `UICallback` Protocol 定义 UI 回调接口。`AgentEvent` 联合类型（`TextDelta | ThinkingDelta | ToolCall | Usage | Done`）在 `codepilot_foundation.protocols._core` 中定义。
- **服务提取**：`_compat.py` 提取了 `_call_provider`、`_execute_tool`、`_emit_event` 等辅助函数，`tool_executor.py` 中的 `ToolExecutor` 封装工具执行逻辑。

### 模块 2：Provider 抽象与流式

| 属性 | 值 |
|---|---|
| 文件路径 | `src/codepilot/providers/base.py`、`_impl/openai_compat.py`、`_impl/anthropic.py`、`_impl/failover_provider.py`、`_impl/_sse_parser.py`、`_impl/_request_builder.py`、`_resilience.py`、`_config.py` |
| 核心类 | `BaseProvider`（ABC）、`OpenAICompatProvider`、`AnthropicProvider`、`FailoverProvider`（`failover_provider.py:18`） |
| 核心函数 | `BaseProvider.chat()` → `AsyncIterator[AgentEvent]`、`FailoverProvider.chat()`（`failover_provider.py:45`） |

**关键设计：**
- **AgentEvent 流式接口**（ADR-016）：`BaseProvider.chat()` 返回 `AsyncIterator[AgentEvent]`，事件类型为 `TextDelta | ThinkingDelta | ToolCall | Usage | Done`。async generator 天然支持背压——消费者未调用 `__anext__` 时生产者不继续推送。
- **双后端**：`OpenAICompatProvider` 支持 OpenAI 兼容 API（DeepSeek、GPT-4o 等），`AnthropicProvider` 支持 Anthropic 原生 API（Claude）。
- **消息格式转换**：`base.py` 定义 `OpenAIToolCall`、`OpenAIAssistantMessage`、`AnthropicToolResultBlock` 等 TypedDict，两种后端的消息格式互转。
- **Failover**：`FailoverProvider`（`failover_provider.py:18`）包装多个 provider，自动故障切换。维护健康状态列表，连续失败标记为不健康，`health_check_interval`（默认 60s）后自动恢复。
- **SSE 解析**：`_sse_parser.py` 实现 Server-Sent Events 解析。
- **熔断器集成**：`_resilience.py` 中 `make_circuit_breaker()`（line 13）创建 `aiobreaker.CircuitBreaker`，provider 自持熔断器。
- **工具格式**：`_impl/_formatting.py`（在 codepilot_tools 包中）定义 `OpenAIToolDef`、`AnthropicToolDef`、`ToolPolicy`。

### 模块 3：工具系统

| 属性 | 值 |
|---|---|
| 文件路径 | `packages/codepilot-tools/src/codepilot_tools/registry.py`、`_base.py`、`_impl/`（10 个工具实现）、`src/codepilot/tool_wrappers.py` |
| 核心类 | `ToolRegistry`（`registry.py:24`）、`BaseTool`（`_base.py`）、`TrackedToolWrapper`（`tool_wrappers.py:33`）、`MCPToolWrapper` |
| 10 个工具 | `read_file`、`write_file`、`edit_file`、`list_files`、`shell_exec`、`search_code`、`diagnose`、`plan`、`web_fetch`、`get_context` |

**关键设计：**
- **BaseTool ABC**（ADR-020）：抽象基类定义 `name`、`description`、`readonly`、`get_parameters()`、`execute()`、`to_openai_format()`、`to_anthropic_format()` 等接口。尽管项目偏好 Protocol（ADR-003），工具系统仍用 ABC（ADR-020），因为工具需要共享 `to_openai_format`/`to_anthropic_format` 等具体方法。
- **ToolRegistry**（`registry.py:24`）：注册表模式，`register()`、`get()`、`list_tools()`、`to_openai_format()`、`to_anthropic_format()`、`filter_by_policy(readonly=...)` 按 ToolPolicy 过滤。
- **TrackedToolWrapper**（`tool_wrappers.py:33`）：装饰器模式包装 `write_file`/`edit_file`，执行前记录文件原内容到 `UndoTracker`，执行成功后可选触发 `GitManager.auto_commit`。
- **MCPToolWrapper**：将 MCP 服务器工具适配为 `BaseTool` 接口，使 MCP 工具与内置工具统一管理。
- **`_UICallbackWithCost`**：在 `on_usage` 回调时同步记录到 `CostTracker`，将费用追踪嵌入 UI 回调链。

### 模块 4：安全层

| 属性 | 值 |
|---|---|
| 文件路径 | `packages/codepilot-security/src/codepilot_security/sandbox.py`、`approval.py`、`command_filter.py`、`ssrf.py`、`output_filter.py`、`defaults.py`、`_path_validator.py`、`_redactor.py` |
| 核心类 | `Sandbox`（`sandbox.py:44`）、`ApprovalManager`（`approval.py:39`）、`CommandFilter`、`SSRFProtectionError` |

**关键设计：**
- **三层安全**（见 architecture.md §3）：
  - L1 路径沙箱 `Sandbox.validate_path`：null byte 检查 → URL 编码绕过检查 → blocked_paths 检查 → workspace 边界检查 → 敏感文件写入检查
  - L2 命令沙箱 `Sandbox.validate_command` + `CommandFilter`：重定向检查 → 链式命令拆解 → 逐段黑/白名单检查 → 交互式命令检查 → 提权命令检查
  - L3 用户审批 `ApprovalManager`：Y/N/A/! 四选一（本次批准/拒绝/会话级自动批准/YOLO 模式），YOLO 模式有超时自动关闭（默认 30 分钟）
- **SSRF 防护**：`ssrf.py` 中 `validate_url_against_ssrf()` 检查 URL 是否指向内网/元数据服务。
- **输出过滤**：`output_filter.py` 过滤工具输出中的敏感信息。
- **路径验证器**：`_path_validator.py` 独立模块处理路径校验逻辑，返回 `ValidationResult`。
- **敏感信息脱敏**：`_redactor.py` 中 `redact_sensitive_values()` 和 `SENSITIVE_KEY_PATTERNS`，用于会话记录脱敏。
- **默认规则**：`defaults.py` 提供 `default_blocked_paths`、`default_command_blacklist`、`default_command_whitelist`。

### 模块 5：上下文管理与压缩

| 属性 | 值 |
|---|---|
| 文件路径 | `src/codepilot/context/manager.py`、`compressor.py`、`layered_compressor.py`、`token_counter.py`、`_strategies.py`、`_strategy_summary.py`、`_strategy_truncate.py`、`_strategy_hybrid.py`、`_compression.py`、`_messages.py`、`providers/` |
| 核心类 | `ContextManager`（`manager.py:42`）、`ContextCompressor`（`compressor.py:38`）、`LayeredCompressor`、`TokenCounter`、`MessageStore`（`_messages.py`） |
| 核心类型 | `CompressionStrategy = Literal["summary", "truncate", "hybrid", "layered"]`（`compressor.py:35`） |

**关键设计：**
- **四策略压缩**（`compressor.py:35`）：
  - `summary`：调用 `provider.chat` 用结构化提示压缩可压缩区（provider 不可用时回退 truncate）
  - `truncate`：直接丢弃可压缩区，生成简短摘要
  - `hybrid`：工具输出截断 + 对话部分 summary/truncate
  - `layered`：四层渐进压缩（40%/60%/75%/88%），由 `LayeredCompressor` 执行
- **两阶段锁策略**（`manager.py:7-8`）：持锁快照 → 释放锁执行 LLM 压缩 → 重新持锁合并，确保压缩期间 `add_message` 不被阻塞。
- **消息存储**：`MessageStore`（`_messages.py`）委托管理消息列表。
- **SystemContext 插件**：`providers/` 目录下的 `SystemContext` 接口支持插件式上下文提供者（P0 Context Provider 架构），`providers/registry.py` 注册上下文提供者，`providers/impl/` 有 7 个实现。
- **Token 计数**：`TokenCounter` 基于 tiktoken（ADR-007），对非 OpenAI 模型精度有限但用于压缩阈值判断。
- **历史保存**：压缩前将完整历史追加写入 `history_file`（JSONL 格式），`save_full_history=True` 时启用。
- **project_instructions**：`project_instructions.py` 支持从 `.codepilot/instructions.md` 加载项目指令。

### 模块 6：会话持久化与 resume

| 属性 | 值 |
|---|---|
| 文件路径 | `src/codepilot/session/manager.py`、`storage.py`、`export.py`、`_record.py`、`_cleanup.py`、`_protocols.py` |
| 核心类 | `SessionManager`（`manager.py`）、`SessionStorage`（`storage.py`）、`SessionExporter`（`export.py`）、`SessionRecord`（`_record.py`） |

**关键设计：**
- **JSON 单文件持久化**（ADR-010）：`SessionStorage` 以 JSON 格式持久化会话到 `~/.codepilot/sessions/` 目录。
- **断点续跑**：`SessionManager` 支持加载历史会话继续对话（`--resume` / `/resume`）。
- **敏感信息脱敏**（`manager.py:21-27`）：`_redact_message_content()` 对消息内容中的敏感值做 redact，共享 `security._redactor.SENSITIVE_KEY_PATTERNS`。
- **双格式导出**：`SessionExporter` 支持 JSON 和 Markdown 两种导出格式。
- **写入失败静默**：`SessionManager.save()` 写入失败只 log warning，不抛异常，不影响主流程（`manager.py:4-5`）。
- **SQLite 迁移中**：`storage.py` 已开始迁移到 SQLite（`db/` 目录），`session_repo.py` 为 SQLite 仓储层。

### 模块 7：记忆系统

| 属性 | 值 |
|---|---|
| 文件路径 | `src/codepilot/memory/manager.py` |
| 核心类 | `MemoryManager`（`manager.py:19`） |

**关键设计：**
- **双层记忆**（ADR-017）：项目级（`{workspace}/.codepilot/memories.json`）+ 用户级（`~/.codepilot/memories.json`）。
- **双格式存储**：支持 JSON 格式（新）和 Markdown 格式（legacy，`memories.md`），`_legacy_project_memories_path` 兼容旧格式。
- **SQLite 迁移中**：`MemoryManager.__init__` 接受可选的 `DatabaseManager`，若提供则使用 SQLite 同步连接（`_sync_conn`），否则从文件加载（`_load_memories_from_files`）。
- **跨进程同步**：使用 `filelock.FileLock` 保证并发写入安全。
- **CRUD 操作**：`load_from_db()`、`add_memory()`、`delete_memory()`、`search_memories()` 等方法。

### 模块 8：Git 集成

| 属性 | 值 |
|---|---|
| 文件路径 | `src/codepilot/git/manager.py`、`commit.py`、`_protocols.py` |
| 核心类 | `GitManager`（`manager.py:26`）、`CommitMessageGenerator`（`commit.py`） |

**关键设计：**
- **subprocess 调用真实 git**（ADR-015）：所有 git 操作通过 `asyncio.create_subprocess_exec` 调用真实 git 命令，禁止使用 GitPython 库。
- **自动提交**：`GitManager.auto_commit()` 在工具执行成功后自动提交变更，提交信息前缀 `[codepilot]`（`manager.py:20`）。
- **撤销**：`GitManager` 支持撤销到上一个 codepilot 提交。
- **脏检测**：`GitManager` 检测工作区是否有未提交变更。
- **静默失败**：在非 git 仓库中所有操作静默失败，返回 `None/False/[]`，不抛异常（`manager.py:5`）。
- **CommitMessageGenerator**：`commit.py` 中生成提交信息，可调用 LLM 生成语义化提交信息。

### 模块 9：RepoMap / 代码理解

| 属性 | 值 |
|---|---|
| 文件路径 | `src/codepilot/repomap/mapper.py`、`symbols.py`、`_cache.py`、`_parsers.py`、`_ranking.py` |
| 核心类 | `RepoMapper`（`mapper.py:49`）、`Symbol`（`symbols.py`）、`RepoCache`（`_cache.py`） |

**关键设计：**
- **tree-sitter 解析**（ADR-009）：`_parsers.py` 中 `parse_python` 使用 tree-sitter-language-pack 解析源文件，提取类与函数符号。
- **PageRank 排序**（`_ranking.py`）：用 networkx 构建文件间引用图并运行 PageRank 排序，`rank_files()` 和 `order_for_query()` 排序文件。
- **SQLite 缓存**（ADR-018）：`RepoCache` 以「文件路径 + mtime」为键缓存解析结果，避免重复解析。
- **token 预算**：使用 `TokenCounter` 估算累计 token，超出 `max_tokens` 时停止追加。
- **可选依赖**：tree-sitter 和 networkx 为可选依赖，`is_available()` 检测可用性，不可用时 `build()` 返回空字符串。
- **异常静默**：所有解析/图算法异常被捕获，返回已生成部分或空字符串。

### 模块 10：费用追踪

| 属性 | 值 |
|---|---|
| 文件路径 | `src/codepilot/cost/tracker.py` |
| 核心类 | `CostTracker`、`UsageRecord`（`tracker.py:49`） |
| 核心函数 | `estimate_cost()`（`tracker.py:30`）、`PRICE_TABLE`（`tracker.py:16`） |

**关键设计：**
- **单一真值源**：`PRICE_TABLE`（`tracker.py:16-24`）是全项目唯一的定价表，以模型名查表，未命中时用 `_DEFAULT_PRICE`（input $0.50/M、output $2.00/M）。
- **按量估算**：`estimate_cost(model, input_tokens, output_tokens)` 按模型估算费用（美元）。
- **累计统计**：`CostTracker` 累计每次 LLM 调用的 token 用量和费用，`/cost` 命令显示详细费用估算。
- **痛点**：`PRICE_TABLE` 硬编码在源码中，无模型注册表（无能力/窗口/定价元数据），新增模型需改代码。

### 模块 11：MCP 集成

| 属性 | 值 |
|---|---|
| 文件路径 | `src/codepilot/mcp/client.py`、`server.py`、`sandbox_proxy.py`、`plugin.py`、`_tool_invoker.py` |
| 核心类 | `MCPClientManager`（`client.py:26`）、`MCPToolInvoker`（`_tool_invoker.py`） |

**关键设计：**
- **双传输模式**：`MCPClientManager` 支持 stdio 和 streamable_http 两种 MCP 传输模式。
- **连接管理**：`connect_all()` 首次连接所有服务器，后续仅重试失败的服务器。`AsyncExitStack` 管理连接生命周期。`_failed_servers` 追踪失败的服务器。
- **SSRF 防护**：HTTP 模式连接前调用 `validate_url_against_ssrf()` 检查 URL 安全性。
- **工具适配**：`MCPToolWrapper`（在 `tool_wrappers.py` 中）将 MCP 工具适配为 `BaseTool` 接口。
- **MCP Server**：`server.py` 实现 `--serve-mcp` 模式，CodePilot 可作为 MCP 服务器暴露自身工具。
- **Sandbox Proxy**：`sandbox_proxy.py` 为 MCP 工具调用提供沙箱代理。
- **审计集成**：`_audit_logger` 记录 MCP 工具调用。

### 模块 12：韧性 / 弹性工程

| 属性 | 值 |
|---|---|
| 文件路径 | `src/codepilot/resilience.py`、`providers/_resilience.py` |
| 核心函数 | `make_circuit_breaker()`（`resilience.py:22`） |

**关键设计：**
- **aiobreaker 熔断器**（ADR-014）：`make_circuit_breaker(name, fail_max=5, reset_timeout=60.0)` 创建 `CircuitBreaker` 实例。provider 自持熔断器，连续失败 5 次后熔断 60 秒。
- **tenacity 重试**：provider 层使用 `tenacity` 做异步重试，指数退避 + 可组合的停止/重试条件。
- **aiolimiter 限流**：`AsyncLimiter` 节流，组合根注入到 `AgentLoop`。
- **CircuitBreakerProtocol**：`codepilot_foundation.protocols._resilience` 定义熔断器协议接口。

### 模块 13：审计 / 日志

| 属性 | 值 |
|---|---|
| 文件路径 | `src/codepilot/audit.py`、`logging_config.py` |
| 核心类 | `AuditLogger`、`AuditEventType`（`audit.py:29`，StrEnum） |
| 核心函数 | `audit_logger`（模块级单例） |

**关键设计：**
- **JSONL 追加写入**（ADR-010）：审计日志以 JSON Lines 格式追加写入 `~/.codepilot/audit.jsonl`，与主日志通道分离。
- **12 种事件类型**（`audit.py:29-43`）：`YOLO_MODE_TOGGLE`、`COMMAND_BLOCKED`、`PATH_BLOCKED`、`OPERATION_APPROVED`、`OPERATION_REJECTED`、`SSRF_BLOCKED`、`LLM_CALL`、`TOOL_EXECUTION`、`AGENT_START`、`AGENT_END`、`CONFIG_CHANGE`、`DRY_RUN`。
- **自动轮转**：按大小（10MB）和按时间（每天）自动轮转，保留最近备份。
- **structlog 结构化日志**（ADR-002）：`logging_config.py` 配置 structlog，开发/生产双渲染器，contextvars 自动注入 request_id。
- **SQLite 迁移中**：`audit.py` 支持 `DatabaseManager`，`db/repositories/audit_repo.py` 为 SQLite 仓储层。
- **局限**：单用户本地安全留痕，无远程备份，无防篡改链（`architecture.md` §5.1）。

### 模块 14（附加）：Hooks 系统

| 属性 | 值 |
|---|---|
| 文件路径 | `src/codepilot/hooks/registry.py`、`builtin.py`、`commit.py`、`lint.py`、`_protocols.py` |
| 核心类 | `HookEvent`（`registry.py:27`，Enum）、`HookResult`（`registry.py:43`，TypedDict）、`BaseHook`、`HookRegistry` |

**关键设计：**
- **6 种 Hook 事件**（`registry.py:29-35`）：`TOOL_CALL_BEFORE`、`TOOL_CALL_AFTER`、`TURN_END`、`SESSION_START`、`SESSION_END`、`ERROR`。
- **HookResult**：`success`、`output`、`should_retry`（仅 `TOOL_CALL_AFTER` 有效）、`retry_message`。
- **内置 Hook**：`LintHook`（`lint.py`）工具执行后自动 lint，失败时触发重试；`GitCommitHook`（`commit.py`）工具执行后自动 git 提交。
- **异常保护**：所有 Hook 禁止抛异常，异常由调用方包裹 try/except 保护。

### 模块 15（附加）：扩展系统（占位）

| 属性 | 值 |
|---|---|
| 文件路径 | `src/codepilot/extension.py` |
| 核心类 | `ExtensionRegistry`（`extension.py:14`） |

**关键设计：**
- **entry_points 占位**：`ExtensionRegistry.load()` 通过 `importlib.metadata.entry_points(group="codepilot.extensions")` 加载扩展。扩展工厂函数接收 `App` 实例，返回任意对象。
- **现状**：仅占位实现，无版本协商、无类型化接口、无独立 SDK 包。这是 17 个缺口之一。

### 模块 16（附加）：DB 迁移（进行中）

| 属性 | 值 |
|---|---|
| 文件路径 | `src/codepilot/db/manager.py`、`repositories/audit_repo.py`、`repositories/memory_repo.py`、`repositories/session_repo.py` |
| 核心类 | `DatabaseManager` |

**关键设计：**
- **SQLite 迁移中**：`DatabaseManager` 管理 SQLite 连接，为 `MemoryManager`、`AuditLogger`、`SessionStorage` 提供 SQLite 仓储层。
- **迁移脚本**：`codepilot_foundation.migrations` 提供 `migrate()` 函数和 `MEMORY_MIGRATIONS` 迁移脚本。
- **同步连接**：`get_sync_conn()` 提供同步 SQLite 连接，用于不需要 async 的场景。

### 模块 17（附加）：遥测

| 属性 | 值 |
|---|---|
| 文件路径 | `src/codepilot/telemetry/health.py`、`metrics.py`、`plugin.py`、`spans.py` |
| 核心类 | `HealthChecker`、`MetricsCollector` |

**关键设计：**
- **ADR-014 精简后保留**：移除了 Prometheus（ADR-011 废弃）和 OpenTelemetry（ADR-005 废弃），保留轻量健康检查和指标采集。
- **健康检查**：`health.py` 中 `HealthChecker` 检查系统组件健康状态。
- **指标采集**：`metrics.py` 中 `MetricsCollector` 采集运行时指标。

---

## 3. 17 个缺失/薄弱模块

### 缺口 1：子智能体编排（Sub-agent / Multi-Agent）

- **缺失原因**：CodePilot 仅有 code/ask/plan 三角色单选（`agent/role.py`），`AgentLoop` 是单循环结构（`loop.py:73`），无并行派发、任务分片、结果汇总机制。
- **期望能力**：多智能体团队协作（coordinator + specialist）、并行任务执行、团队状态持久化、子任务派发与结果汇总。
- **引入难度**：中-大。需要重构 `AgentLoop` 支持嵌套调用，或引入独立的 Sub-agent 编排层。

### 缺口 2：Skills 系统

- **缺失原因**：无 skill 注册/发现/加载机制，无 `.codepilot/skills/` 目录约定，无 SKILL.md frontmatter 解析。
- **期望能力**：Skill 注册表、`.codepilot/skills/` 目录约定、SKILL.md frontmatter（name/description/triggers）、skill 自动发现与加载、skill 触发条件匹配。
- **引入难度**：小-中。主要是目录约定 + frontmatter 解析 + 注册表，不涉及核心架构变更。

### 缺口 3：Plugin / SDK 扩展

- **缺失原因**：`extension.py:14-30` 仅 `entry_points` 占位，无版本协商、无类型化接口、无独立 SDK 包。`ExtensionRegistry.load()` 只调用工厂函数返回任意对象。
- **期望能力**：独立 SDK 包（`codepilot-sdk`）、版本化 API 合同、类型化插件接口、生命周期钩子（init/start/stop）、插件权限隔离。
- **引入难度**：中-大。需要定义稳定的 API 合同、拆分 SDK 包、设计插件生命周期。

### 缺口 4：LSP 集成

- **缺失原因**：诊断靠外部 linter（`hooks/lint.py`），无 goto-def/hover/references/workspace symbols。`diagnose` 工具（`tools/_impl/diagnose.py`）调用外部命令而非 LSP。
- **期望能力**：LSP 客户端管理器、多语言 server 按扩展名 spawn、goto-def/hover/references/workspace symbols/call hierarchy 工具、诊断实时推送。
- **引入难度**：中。Python 生态有 `pylsp`/`multilspy` 可复用，但需要设计 LSP 工具与现有工具系统的集成。

### 缺口 5：Snapshot / Checkpoint

- **缺失原因**：仅 session JSON（`session/storage.py`），无完整状态快照（上下文/压缩状态/撤销栈/provider 状态）。`UndoTracker` 只追踪文件操作，不追踪 Agent 状态。
- **期望能力**：完整状态快照（上下文 + 压缩 + 撤销栈 + provider 状态）、Git tree 内容寻址快照、选择性恢复（selective restore）、revert 到任意 checkpoint。
- **引入难度**：中。需要定义快照格式、序列化所有状态、设计恢复机制。

### 缺口 6：Question / Clarification 工具

- **缺失原因**：无结构化 `ask_user` 工具，Agent 循环中不能多选项提问。用户交互仅限于审批面板（`ApprovalManager`）和 slash 命令。
- **期望能力**：`question` 工具（多选项 + 自由文本）、Deferred 阻塞机制（Agent 等待用户回答）、Location-scoped 提问、多选项渲染。
- **引入难度**：小。主要是新增一个 `question` 工具 + UI 回调接口扩展。

### 缺口 7：模型目录 / Marketplace

- **缺失原因**：`PRICE_TABLE`（`cost/tracker.py:16-24`）硬编码 7 个模型，无模型注册表（能力/窗口/定价/工具调用元数据），无 `models-dev` 集成。
- **期望能力**：模型注册表（name → capabilities/context_window/pricing/tool_call_support）、small model 智能选择、会话内模型切换、`models-dev` API 集成。
- **引入难度**：小-中。主要是数据结构设计 + 数据源（可从 `models-dev` API 拉取或本地 YAML）。

### 缺口 8：PTY 持久终端

- **缺失原因**：`shell_exec` 工具使用 `subprocess`（非 PTY），无交互式命令支持、无 watch 模式、无历史回放。
- **期望能力**：PTY 持久会话、attach/replay（环形 buffer）、多订阅者、长时进程监控、交互式命令支持。
- **引入难度**：中。Python 生态有 `ptyprocess`/`pexpect` 可复用，但需要设计 PTY 会话管理与 UI 集成。

### 缺口 9：多模态（图像）

- **缺失原因**：无图像读取/编码，`AgentEvent` 无 image block，Provider 无多模态消息构造。
- **期望能力**：图像读取与 Base64 编码、AgentEvent 支持 image block、Provider 多模态消息构造、图像尺寸/字节限制、可选 WASM resizer。
- **引入难度**：小-中。主要是 AgentEvent 扩展 + Provider 消息构造 + 工具实现。

### 缺口 10：Codemode（受限代码执行沙箱）

- **缺失原因**：无"代码即命令"模式（把文件片段当指令执行），无受限代码执行沙箱。
- **期望能力**：AST 解释器（无 ambient authority）、三限制（时间/内存/IO）、代码片段执行工具、安全沙箱。
- **引入难度**：中-大。需要设计安全沙箱（Python 生态有 `RestrictedPython`，但功能有限），或集成外部沙箱。

### 缺口 11：持久事件总线 / 事件溯源

- **缺失原因**：仅 `audit.jsonl` append（`audit.py`），无内存/磁盘事件总线、无订阅者、无跨进程投递、无 durable aggregate + seq + projector + replay。
- **期望能力**：持久化事件总线（durable aggregate + seq + projector + replay + owner claim）、强类型事件、订阅者模式、跨进程投递。
- **引入难度**：大。需要设计事件存储、序列号管理、投影器、回放机制，是架构级变更。

### 缺口 12：内联补全（Inline autocomplete）

- **缺失原因**：无补全引擎、无 LSP completion 集成、无 editor 集成。CodePilot 是 CLI 工具，不涉及 editor 内联补全。
- **期望能力**：补全引擎、LSP completion 集成、editor 集成（但 CLI 场景可能不适用）。
- **引入难度**：大/不适用。CLI 工具的内联补全场景有限，可能不适合跟进。

### 缺口 13：运行模式与外部触发

- **缺失原因**：有 act/plan/dry_run 模式（`pipeline.py:53-59`），但缺 Slack/HTTP/cron/headless 等外部触发方式。
- **期望能力**：Headless 模式（`--json` 输入输出）、定时触发（cron）、消息平台集成（Slack/Telegram/Discord）、HTTP API 触发。
- **引入难度**：中。Headless 模式较容易（主要是 JSON I/O），消息平台集成需要 webhook/adapter 层。

### 缺口 14：Apply-patch / References

- **缺失原因**：无 unified-diff apply 工具，`edit_file` 是 search/replace 模式。无 references 工具。
- **期望能力**：`apply_patch` 工具（unified diff 格式）、`references` 工具（远程仓库缓存）、diff 解析与应用。
- **引入难度**：小。`apply_patch` 主要是 diff 解析 + 文件写入，Python 生态有 `patch` 库可用。

### 缺口 15：Credential / OAuth / ACP

- **缺失原因**：`crypto.py` 有 Fernet+keyring 加密存储，但无 OAuth 流程、token 刷新、credential provider 抽象。无 ACP（Agent Client Protocol）支持。
- **期望能力**：OAuth 流程（auto/code/refresh）、credential provider 抽象、token 刷新、ACP 协议（Zed/JetBrains 集成）。
- **引入难度**：中。OAuth 流程需要 HTTP 服务器回调，credential provider 需要设计抽象接口。

### 缺口 16：Evals / HTTP 录制 / 浏览器自动化

- **缺失原因**：全缺。无 eval 框架、无 HTTP 录制回放、无浏览器自动化。
- **期望能力**：eval 框架（测试用例 + 评分 + CI 集成）、HTTP 录制回放（cassette + redaction + 严格顺序）、浏览器自动化（Playwright/Puppeteer）。
- **引入难度**：中-大。eval 框架需要设计测试用例格式和评分标准，HTTP 录制需要拦截层。

### 缺口 17：Kanban / Scheduled Agents

- **缺失原因**：无看板任务管理、无定时 Agent。Agent 只在用户交互时运行。
- **期望能力**：Kanban 看板（每卡独立 worktree + 依赖链）、Scheduled Agents（cron 跨重启持久）、任务状态持久化。
- **引入难度**：大。需要任务管理系统、worktree 管理、cron 调度器、状态持久化。

---

## 4. 五条具体痛点

### 痛点 1：PRICE_TABLE 硬编码，新增模型需改代码

- **位置**：`src/codepilot/cost/tracker.py:16-24`
- **问题**：7 个模型价格硬编码在源码中，新增模型需要修改源码并重新发布。无模型能力元数据（context window、tool call support 等），导致无法做智能模型选择。
- **影响**：用户使用新模型时费用追踪不准（用默认价格），且无法根据任务复杂度自动选择合适模型。

### 痛点 2：AgentLoop 单循环结构，无子智能体编排

- **位置**：`src/codepilot/agent/loop.py:73`（`class AgentLoop`）
- **问题**：`AgentLoop` 是单循环结构，code/ask/plan 三角色通过 `AgentRole`（`role.py`）单选切换，无法并行派发子任务、无法多智能体协作。复杂任务只能串行处理。
- **影响**：大型重构任务无法分片并行，Agent 效率受限；无法实现"coordinator 分派 + specialist 执行"的团队协作模式。

### 痛点 3：无结构化 Question 工具，Agent 无法向用户提问

- **位置**：`src/codepilot/tools/_impl/` 目录中无 `question` 工具
- **问题**：Agent 循环中无法向用户提出多选项问题。用户交互仅限于审批面板（`ApprovalManager`，`approval.py:39`）和 slash 命令，Agent 遇到歧义时只能猜测而非询问。
- **影响**：Agent 在需求不明确时可能做出错误假设，导致工具执行方向偏差。

### 痛点 4：会话持久化仅 JSON 快照，无事件溯源 / 回放

- **位置**：`src/codepilot/session/storage.py`（`SessionStorage` JSON 单文件）
- **问题**：会话以 JSON 快照保存，不是事件流。无法回放会话历史到任意时间点、无法做事件溯源（durable aggregate + seq + projector + replay）。压缩后历史丢失（虽有 `history_file` JSONL 但不可回放）。
- **影响**：调试困难（无法重现问题会话）、无法做时间旅行调试、无法从中间状态恢复。

### 痛点 5：Extension 系统仅 entry_points 占位，无真正的插件能力

- **位置**：`src/codepilot/extension.py:14-30`（`ExtensionRegistry`）
- **问题**：`ExtensionRegistry.load()` 通过 `entry_points` 加载扩展，但工厂函数返回任意对象（`dict[str, Any]`），无类型化接口、无版本协商、无生命周期管理、无权限隔离。
- **影响**：第三方无法安全地扩展 CodePilot，插件与主程序之间无契约保障，版本升级可能导致插件不兼容。

---

## 5. 三条硬约束

### 约束 1：Rich + prompt_toolkit UI 技术栈不替换

- **依据**：[ADR-008](../../../docs/adr/008-rich-prompt-toolkit.md)
- **说明**：Rich 负责渲染（Markdown、代码高亮、diff、面板），prompt_toolkit 负责输入（多行编辑、历史、补全、键绑定）。两者通过 `App` 组合根协作。不引入 textual 或其他完整 TUI 框架（TUI 演进由 research-tui-clis 调研决定）。
- **影响**：任何新能力（如 Question 工具、Diff 审批）必须基于 Rich + prompt_toolkit 实现。

### 约束 2：asyncio 单进程本地 CLI 架构

- **依据**：[ADR-014](../../../docs/adr/014-strip-enterprise-infra.md)
- **说明**：CodePilot 定位为单用户、单进程的本地终端编码智能体。移除了 Prometheus（ADR-011 废弃）和 OpenTelemetry（ADR-005 废弃），弹性原语替换为 aiobreaker/aiolimiter。不引入多进程、微服务、分布式架构。
- **影响**：事件总线只能是进程内（或基于 SQLite/filelock 跨进程），不能引入 Kafka/RabbitMQ/NATS 等分布式消息队列。

### 约束 3：Python 3.11-3.13 生态，优先复用 PyPI 包

- **依据**：项目技术栈 + [ADR-012](../../../docs/adr/012-build-vs-reuse.md)
- **说明**：差异化能力（沙箱/审批/压缩）自研，弹性原语复用成熟包。新能力引入时优先搜索 PyPI 已有包（如 `ptyprocess`/`pexpect` for PTY、`multilspy` for LSP、`RestrictedPython` for Codemode），次选自研。标注不可移植项（如 Go Bubble Tea 特有、TypeScript Effect-TS 特有）。
- **影响**：调研 5 个 TypeScript/Go 项目时，需要评估每个能力的 Python 生态等价实现路径。

---

## 6. 模块成熟度矩阵

| # | 模块 | 成熟度 | 关键文件 | 行数估算 |
|---|---|---|---|---|
| 1 | Agent Loop / Pipeline | 完整 | `agent/loop.py` + `pipeline.py` + 7 辅助模块 | ~1200 |
| 2 | Provider 抽象 | 完整 | `providers/base.py` + 3 实现 + SSE/resilience | ~800 |
| 3 | 工具系统 | 完整 | `codepilot_tools/registry.py` + `_base.py` + 10 工具 + `tool_wrappers.py` | ~1500 |
| 4 | 安全层 | 完整 | `codepilot_security/` 8 文件 | ~1200 |
| 5 | 上下文压缩 | 完整 | `context/` 12 文件 + 4 策略 | ~1000 |
| 6 | 会话持久化 | 完整 | `session/` 6 文件 | ~600 |
| 7 | 记忆 | 完整 | `memory/manager.py` | ~250 |
| 8 | Git 集成 | 完整 | `git/manager.py` + `commit.py` | ~400 |
| 9 | RepoMap | 完整 | `repomap/` 5 文件 | ~500 |
| 10 | 费用追踪 | 完整（有痛点） | `cost/tracker.py` | ~150 |
| 11 | MCP | 完整 | `mcp/` 5 文件 | ~600 |
| 12 | 韧性 | 完整 | `resilience.py` + `providers/_resilience.py` | ~100 |
| 13 | 审计/日志 | 完整 | `audit.py` + `logging_config.py` | ~400 |
| 14 | Hooks | 完整 | `hooks/` 5 文件 | ~400 |
| 15 | 扩展系统 | 占位 | `extension.py` | ~30 |
| 16 | DB 迁移 | 进行中 | `db/` 4 文件 | ~300 |
| 17 | 遥测 | 精简 | `telemetry/` 4 文件 | ~300 |

---

## 7. 调研锚点总结

本基线文档作为后续 5 个项目深挖的对比锚点。每个项目按 30 维度调研时：

- **A 组 13 维**（已有模块对标）：对比该项目与 CodePilot 的实现差异，找出他人更优的实现方式
- **B 组 17 维**（缺失/薄弱能力）：重点学习他人的详细实现机制、架构意图、关键设计决策

CodePilot 的核心优势在于：安全三层防护、四策略上下文压缩、tree-sitter RepoMap、Hooks 系统、MCP 双向集成。
CodePilot 的核心短板在于：无子智能体编排、无 Skills、无 LSP、无事件溯源、无 Question 工具、无模型目录、扩展系统仅占位。

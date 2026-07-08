> **Python-era record** — intent preserved, TypeScript equivalents adopted.
> 
# ADR-002: 使用 structlog 替代 stdlib logging

## 状态

已采纳

## 上下文

CodePilot 需要日志系统来记录运行时事件（LLM 调用、工具执行、安全拦截、压缩触发等）。在企业环境中，日志通常被采集到 ELK / Loki / Datadog 等集中式平台进行结构化查询和告警。

可选方案：

1. **Python 标准库 logging** — 内置、零依赖、广泛兼容
2. **structlog** — 结构化日志库，支持 JSON 输出、contextvars、双渲染器
3. **loguru** — 第三方库，API 简洁，但结构化能力弱于 structlog

## 决策

选择 **structlog** 作为日志库，配合 `logging_config.py` 模块统一配置。

## 理由

1. **结构化 JSON 日志**：`JSONRenderer` 输出原生 JSON，是 ELK/Datadog 的最佳摄入格式，避免正则解析的性能损耗和解析错误。开发时切换 `ConsoleRenderer` 获得彩色可读输出。

2. **contextvars 自动注入**：`structlog.contextvars.merge_contextvars` 处理器自动将上下文变量（如 `request_id`、`trace_id`）注入每条日志，无需手动传参。在异步并发场景下，这是区分不同请求日志的唯一可靠方式。

3. **双渲染器无缝切换**：`setup_logging(verbose=True)` 切换到 ConsoleRenderer，`verbose=False` 切换到 JSONRenderer。开发和生产环境使用同一套代码，仅配置不同。

4. **stdlib 兼容**：`structlog.stdlib.redirect_to_logging()` 将标准库日志重定向到 structlog，第三方库（httpx、openai 等）的日志也经过统一处理链。

5. **审计日志隔离**：`AuditLogger` 使用独立的 structlog logger（名称 `"audit"`），与主日志通道完全隔离，写入独立的 `audit.jsonl` 文件。

6. **处理器链可组合**：共享处理器链（`merge_contextvars → add_request_id → TimeStamper → add_log_level → StackInfoRenderer → format_exc_info → UnicodeDecoder`）确保所有日志格式一致。

## 后果

### 优势

- 日志可直接被 ELK/Datadog 摄取，无需额外解析
- request_id 自动注入，实现请求级日志追踪
- 开发/生产环境零代码切换
- 第三方库日志统一处理
- 审计日志与主日志物理隔离

### 劣势

- 引入外部依赖（`structlog>=24.0`）
- 团队需学习 structlog 的处理器链概念
- JSON 日志在终端可读性差（需 `verbose=True` 或 `jq` 辅助）
- contextvars 在子线程中需手动传播（`asyncio.to_thread` 已自动处理）


> **Python-era record** — intent preserved, TypeScript equivalents adopted.
> 
# ADR-005: 使用 OpenTelemetry 做可观测性

## 状态

Superseded

**Superseded-by**: ADR-014（strip-enterprise-infra）

> 本决策针对"企业级可观测性"场景。随着项目重新定位为**精简本地 CLI**（单用户、单进程），
> 分布式追踪不再适用。`telemetry.py` 及所有 OTel 调用点已移除，日志关联保留 `request_id` 即可。
> 详见 [ADR-014](014-strip-enterprise-infra.md)。

---

## （历史）状态

已采纳

## 上下文

在企业环境中，单次用户请求可能跨越多个组件（CLI → LLM Provider → 工具执行 → Hook 处理），传统日志难以串联完整调用链。需要分布式追踪能力实现端到端请求链路可视化、耗时分析、异常根因追溯。

可选方案：

1. **仅日志（structlog）** — 已有结构化日志，但缺乏 span 语义和链路串联
2. **OpenTelemetry** — 行业标准，支持 trace/span 语义，多后端集成
3. **自建追踪** — 自定义 trace_id 传播，但无生态支持

## 决策

选择 **OpenTelemetry** 作为可选依赖（`pip install codepilot-cli[otel]`），通过 `telemetry.py` 模块集成。

## 理由

1. **行业标准**：OpenTelemetry 是 CNCF 毕业项目，所有主流可观测性平台（Jaeger、Zipkin、Datadog、Grafana Tempo）原生支持 OTLP 协议。

2. **可选依赖（Graceful Degradation）**：OpenTelemetry 并非所有用户都需要（个人开发者、内网部署等场景）。通过 `try/except ImportError` 检测包可用性，不可用时提供 no-op 实现（`_NoOpTracer`、`_NoOpSpan`），确保核心功能不受影响。

3. **trace_id 与 structlog 联动**：`_inject_trace_id` 函数将当前 span 的 trace_id 注入 structlog contextvars，实现日志与追踪的关联。在 ELK/Datadog 中可通过 trace_id 串联同一请求的所有日志与 span。

4. **环境变量控制**：`CODEPILOT_OTEL_ENABLED=1` 启用追踪，`CODEPILOT_OTEL_ENDPOINT` 指定 OTLP gRPC endpoint。未指定 endpoint 时使用 ConsoleSpanExporter 便于开发调试。

5. **便利装饰器**：`@trace_span("operation_name", key="value")` 装饰器自动创建 span、记录异常、设置状态，减少样板代码。

6. **已有埋点**：`AgentLoop.run` 和 `_execute_tool` 中已使用 `tracer.start_as_current_span` 创建 span，覆盖核心调用路径。

## 后果

### 优势

- 端到端请求链路可视化（CLI → Provider → Tool）
- 工具调用耗时分析与瓶颈定位
- trace_id 串联日志与追踪，一键跳转
- 可选依赖，不影响核心包体积和安装体验
- 多后端支持（Jaeger/Zipkin/Datadog/Console）

### 劣势

- 可选依赖增加安装复杂度（`pip install codepilot-cli[otel]`）
- OpenTelemetry SDK 本身较重（约 10MB），不适合轻量部署
- no-op 实现需覆盖完整 API（`start_as_current_span`、`set_attribute`、`record_exception` 等），维护成本
- 当前仅在 `AgentLoop` 中埋点，工具内部（如 `shell_exec`、`web_fetch`）尚未覆盖
- BatchSpanProcessor 在进程崩溃时可能丢失缓冲的 span（通过 `shutdown_telemetry` 缓解）


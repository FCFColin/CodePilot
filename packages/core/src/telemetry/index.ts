// @codepilot/core — telemetry 子模块入口
// 对应 Python: src/codepilot/telemetry/__init__.py
//
// 模块结构:
// - types.ts — HealthResponse / Span / TelemetryBackend / MetricName / BUILTIN_METRICS
//              + DEFAULT_SERVICE_NAME / DEFAULT_HEALTH_PORT 等常量
// - service.ts — TelemetryService (Context.Tag) + TelemetryLive + TelemetryNoopLive
//                + MockTelemetryBackendLive + withSpan() + isTelemetryEnabled()
//                + buildHealthResponse()
//
// ADR-024 (全盘 Effect-TS): 所有 telemetry I/O 通过 Effect 表达。
// 设计要点：
// - OpenCode Honeycomb/Sentry 集成 → TelemetryService (Effect)
// - 默认 TelemetryNoopLive 始终 no-op（与 Python opentelemetry 未安装时一致）
// - 实际集成由调用方注入自定义 TelemetryBackendLive（@opentelemetry/sdk-node 等）
// - spans.py 的 trace() 装饰器 → withSpan() Effect 辅助

export * from "./types"
export * from "./service"
// Task 1.3.4: requestId/traceId FiberRef 传播 (S3 可观测性修复)
export * from "./trace-context"
// Merged from cost/ module (2026-07-09 codebase simplification)
export * from "./cost-types"
export * from "./cost-service"

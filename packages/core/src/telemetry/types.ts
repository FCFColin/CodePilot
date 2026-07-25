// @codepilot/core — telemetry 子模块类型定义
// : Schema.TaggedErrorClass + readonly interface + 常量
//
// 设计要点：
// - OpenCode Honeycomb/Sentry 集成 → TelemetryService (Effect)
//   Python 通过 opentelemetry-api OTLP 导出；TS 改为 TelemetryBackend 抽象（Context.Tag），
//   默认 TelemetryNoopLive 始终 no-op（与 Python opentelemetry 未安装时一致）。
// - 指标定义（metrics.py）保留 Python 9 个核心计数器/直方图语义。
// - span 包装（spans.py）保留 trace() 装饰器风格 + setSpanAttribute + recordException。
// - 健康检查（health.py）作为独立辅助函数保留（不作为 Service 方法）。

import { Schema, Effect } from 'effect';

// ============================================================================
// 常量（对应 Python telemetry/__init__.py 中的环境变量）
// ============================================================================

/** 强制启用/禁用 telemetry 的环境变量名（对应 Python CODEPILOT_TELEMETRY_ENABLED）。 */
export const ENV_TELEMETRY_ENABLED = 'CODEPILOT_TELEMETRY_ENABLED';

/** OTLP 端点环境变量名（对应 Python OTEL_EXPORTER_OTLP_ENDPOINT）。 */
export const ENV_OTLP_ENDPOINT = 'OTEL_EXPORTER_OTLP_ENDPOINT';

/** 默认 service.name（对应 Python "codepilot-cli"）。 */
export const DEFAULT_SERVICE_NAME = 'codepilot-cli';

/** 默认健康检查 TCP 端口（对应 Python 9199）。 */
export const DEFAULT_HEALTH_PORT = 9199;

/** 默认健康检查 Unix socket 路径（对应 Python _HEALTH_SOCKET_PATH）。 */
export const DEFAULT_HEALTH_SOCKET_PATH = '/tmp/codepilot-health.sock';

// ============================================================================
// 指标类型定义（对应 Python metrics.py 中的 9 个 counter/histogram）
// ============================================================================

/** 指标名称枚举（对应 Python metrics.py 中的字符串字面量）。 */
export type MetricName =
  | 'llm.calls'
  | 'tool.calls'
  | 'tool.errors'
  | 'security.blocks'
  | 'session.count'
  | 'llm.latency'
  | 'tool.latency'
  | 'llm.input_tokens'
  | 'llm.output_tokens';

/** 指标类型（counter 累加 / histogram 分布）。 */
export type MetricKind = 'counter' | 'histogram';

/** 指标定义（对应 Python meter.create_counter / create_histogram 调用）。 */
export interface MetricDefinition {
  readonly name: MetricName;
  readonly kind: MetricKind;
  readonly unit: string;
  readonly description: string;
}

/** 内置指标清单（对应 Python Metrics._ensure_init 中的 9 个指标）。 */
export const BUILTIN_METRICS: ReadonlyArray<MetricDefinition> = [
  { name: 'llm.calls', kind: 'counter', unit: '1', description: 'LLM 调用次数' },
  { name: 'tool.calls', kind: 'counter', unit: '1', description: '工具调用次数' },
  { name: 'tool.errors', kind: 'counter', unit: '1', description: '工具执行错误次数' },
  { name: 'security.blocks', kind: 'counter', unit: '1', description: '安全拦截次数' },
  { name: 'session.count', kind: 'counter', unit: '1', description: '会话次数' },
  { name: 'llm.latency', kind: 'histogram', unit: 'ms', description: 'LLM 调用延迟' },
  { name: 'tool.latency', kind: 'histogram', unit: 'ms', description: '工具执行延迟' },
  { name: 'llm.input_tokens', kind: 'histogram', unit: '1', description: 'LLM 输入 token' },
  { name: 'llm.output_tokens', kind: 'histogram', unit: '1', description: 'LLM 输出 token' },
] as const;

// ============================================================================
// 指标属性（对应 Python attributes 字典）
// ============================================================================

/** 指标属性键值对（对应 Python attributes={"tool_name": name, ...}）。 */
export type MetricAttributes = Readonly<Record<string, string | number | boolean>>;

// ============================================================================
// Span 类型（对应 Python spans.py）
// ============================================================================

/** Span 属性值类型（与 MetricAttributes 一致，支持 OTel GenAI 数值属性如 token 计数）。 */
export type SpanAttributeValue = string | number | boolean;

/** Span 句柄（对应 OpenTelemetry span，可设置属性 / 记录异常 / 结束）。 */
export interface Span {
  /** 设置 span 属性（对应 Python span.set_attribute）。 */
  readonly setAttribute: (key: string, value: SpanAttributeValue) => Effect.Effect<void>;
  /** 记录异常（对应 Python span.record_exception）。 */
  readonly recordException: (error: unknown) => Effect.Effect<void>;
  /** 结束 span（对应 Python span.__exit__）。 */
  readonly end: () => Effect.Effect<void>;
}

/** 空 Span：no-op 实现（对应 Python tracer 为 None 时的 nullcontext）。 */
export const noopSpan: Span = {
  setAttribute: () => Effect.void,
  recordException: () => Effect.void,
  end: () => Effect.void,
};

// ============================================================================
// 健康检查类型（对应 Python health.py）
// ============================================================================

/** 健康检查响应体（对应 Python _handle_health 返回的 JSON）。 */
export interface HealthResponse {
  readonly status: 'ok';
  readonly service: typeof DEFAULT_SERVICE_NAME;
  readonly ready?: boolean;
}

// ============================================================================
// 错误类型
// ============================================================================

export class TelemetryError extends Schema.TaggedError<TelemetryError>()('TelemetryError', {
  message: Schema.String,
  operation: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Unknown),
}) {}

// ============================================================================
// 后端接口：TelemetryBackend（抽象 OpenTelemetry，便于注入测试 Mock）
// ============================================================================

/**
 * Telemetry 后端契约（抽象 OpenTelemetry trace / metrics API）。
 *
 * 实现方负责：
 * - tracer/meter 的初始化与导出（OTLP / Honeycomb / Sentry 等）
 * - 启动 span / 记录指标
 *
 * 注意：与 Python 不同，TS 不直接依赖 @opentelemetry/api；调用方需通过
 * provide 自定义 TelemetryBackendLive（如 @opentelemetry/sdk-node 适配）。
 */
export interface TelemetryBackend {
  /** Telemetry 是否启用（对应 Python is_enabled()）。 */
  readonly enabled: boolean;
  /** 启动 span（对应 Python tracer.start_as_current_span）。 */
  readonly startSpan: (
    name: string,
    attributes?: MetricAttributes,
  ) => Effect.Effect<Span, TelemetryError>;
  /** 计数器自增（对应 Python counter.add）。 */
  readonly incrementCounter: (
    name: MetricName,
    value?: number,
    attributes?: MetricAttributes,
  ) => Effect.Effect<void, TelemetryError>;
  /** 直方图记录（对应 Python histogram.record）。 */
  readonly recordHistogram: (
    name: MetricName,
    value: number,
    attributes?: MetricAttributes,
  ) => Effect.Effect<void, TelemetryError>;
  /** 关闭后端（刷新待发送的 span/metric）。 */
  readonly shutdown: () => Effect.Effect<void, TelemetryError>;
}

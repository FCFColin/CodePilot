// TelemetryService Effect Service
// : Context.Tag Service + Layer.effect + TelemetryBackend 注入
//
// - OpenCode Honeycomb/Sentry 集成 → TelemetryService (Effect)
//   Python 通过 opentelemetry-api OTLP 导出；TS 改为 TelemetryBackend 抽象。
// - 默认 TelemetryNoopLive 始终 no-op（与 Python opentelemetry 未安装时一致）。
// - spans.py 的 trace() 装饰器 → Effect.withSpan() 辅助函数
// - metrics.py 的 Metrics 类 → TelemetryService 的 recordLlmCall / recordToolCall 等方法
// - 健康检查（health.py）作为独立辅助函数 startHealthServer（不作为 Service 方法）
//
//

import { Context, Effect, Layer, Ref } from 'effect';
import {
  DEFAULT_HEALTH_PORT,
  DEFAULT_HEALTH_SOCKET_PATH,
  ENV_OTLP_ENDPOINT,
  ENV_TELEMETRY_ENABLED,
  type HealthResponse,
  type MetricAttributes,
  type MetricName,
  type Span,
  type TelemetryBackend,
  type TelemetryError,
  noopSpan,
} from './types';

// ============================================================================
// 环境变量探测（对应 Python telemetry/__init__.py 的 _is_enabled）
// ============================================================================

/**
 * 检查 telemetry 是否应启用（对应 Python _is_enabled）。
 *
 * 规则：
 * 1. CODEPILOT_TELEMETRY_ENABLED=1/true/yes → 启用
 * 2. CODEPILOT_TELEMETRY_ENABLED=0/false/no → 禁用
 * 3. 自动检测：OTEL_EXPORTER_OTLP_ENDPOINT 已配置时启用
 *
 * @param env 环境变量读取函数（默认 process.env，便于测试注入）
 */
export function isTelemetryEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const envVal = (env[ENV_TELEMETRY_ENABLED] ?? '').trim().toLowerCase();
  if (envVal === '1' || envVal === 'true' || envVal === 'yes') return true;
  if (envVal === '0' || envVal === 'false' || envVal === 'no') return false;
  return Boolean((env[ENV_OTLP_ENDPOINT] ?? '').trim());
}

// ============================================================================
// TelemetryBackendTag — 抽象 OpenTelemetry 实现
// ============================================================================


// ============================================================================
// OTel GenAI 语义约定（OpenTelemetry GenAI Semantic Conventions）
// ============================================================================

/**
 * OTel GenAI 语义约定属性键名（P3-A-1, ADR-001）。
 *
 * 遵循 OpenTelemetry GenAI Semantic Conventions，用于在 span/metric 上标注
 * GenAI 操作的标准化属性，使导出到 Grafana Tempo / Jaeger / Honeycomb 等
 * OTLP 后端的数据可被 GenAI 仪表盘统一识别。
 *
 * @see https://opentelemetry.io/docs/specs/semconv/gen-ai/
 */
export const GEN_AI_ATTRIBUTES = {
  /** GenAI 操作名（如 "chat" / "generate" / "tool_call"）。 */
  OPERATION_NAME: 'gen_ai.operation.name',
  /** GenAI 系统标识（如 "openai" / "anthropic" / "deepseek"）。 */
  SYSTEM: 'gen_ai.system',
  /** 请求使用的模型名（如 "gpt-4o" / "deepseek-chat"）。 */
  REQUEST_MODEL: 'gen_ai.request.model',
  /** 输入 token 用量（prompt tokens）。 */
  USAGE_INPUT_TOKENS: 'gen_ai.usage.input_tokens',
  /** 输出 token 用量（completion tokens）。 */
  USAGE_OUTPUT_TOKENS: 'gen_ai.usage.output_tokens',
} as const;

export class TelemetryBackendTag extends Context.Tag('TelemetryBackend')<
  TelemetryBackendTag,
  TelemetryBackend
>() {}

// ============================================================================
// TelemetryService — Effect Context Service
// ============================================================================

export class TelemetryService extends Context.Tag('TelemetryService')<
  TelemetryService,
  {
    /** 返回 telemetry 是否已启用（对应 Python is_enabled）。 */
    readonly isEnabled: () => Effect.Effect<boolean>;

    /** 启动 span（对应 Python spans.trace）。 */
    readonly startSpan: (
      name: string,
      attributes?: MetricAttributes,
    ) => Effect.Effect<Span, TelemetryError>;

    /** 给当前 span 设置属性（对应 Python spans.set_span_attribute）。 */
    readonly setSpanAttribute: (key: string, value: string) => Effect.Effect<void>;

    /** 记录当前 span 的异常（对应 Python spans.record_exception）。 */
    readonly recordException: (error: unknown) => Effect.Effect<void>;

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

    /**
     * 记录通用指标（P3-A-1）：name/value/unit/attributes。
     * 实现按 histogram 观测处理（OTLP 导出时按 metric 原名上报）。
     */
    readonly recordMetric: (
      name: string,
      value: number,
      unit?: string,
      attributes?: MetricAttributes,
    ) => Effect.Effect<void, TelemetryError>;

    /** 记录一次性事件（P3-A-1）：作为无 duration 的 span 上报。 */
    readonly recordEvent: (
      name: string,
      attributes?: MetricAttributes,
    ) => Effect.Effect<void, TelemetryError>;

    /** 记录 LLM 调用（对应 Python Metrics.record_llm_call）。 */
    readonly recordLlmCall: (input: {
      readonly inputTokens?: number;
      readonly outputTokens?: number;
      readonly latencyMs?: number;
    }) => Effect.Effect<void, TelemetryError>;

    /** 记录工具调用（对应 Python Metrics.record_tool_call）。 */
    readonly recordToolCall: (input: {
      readonly name: string;
      readonly durationMs?: number;
      readonly error?: boolean;
    }) => Effect.Effect<void, TelemetryError>;

    /** 记录安全拦截（对应 Python Metrics.record_security_block）。 */
    readonly recordSecurityBlock: (blockType: string) => Effect.Effect<void, TelemetryError>;

    /** 记录会话启动（对应 Python Metrics.record_session）。 */
    readonly recordSession: () => Effect.Effect<void, TelemetryError>;

    /** 关闭 telemetry（对应 Python _tracer_provider/shutdown）。 */
    readonly shutdown: () => Effect.Effect<void, TelemetryError>;
  }
>() {}

// ============================================================================
// TelemetryLive — 默认 Layer（通过 TelemetryBackend 注入）
// ============================================================================

export const TelemetryLive = (): Layer.Layer<TelemetryService, never, TelemetryBackendTag> =>
  Layer.effect(
    TelemetryService,
    Effect.gen(function* () {
      const backend = yield* TelemetryBackendTag;
      // 当前 span 栈：用于 setSpanAttribute / recordException（fiber-local 简化版）
      const spanStackRef = yield* Ref.make<Span[]>([]);

      const pushSpan = (span: Span) => Ref.update(spanStackRef, (s) => [...s, span]);
      const popSpan = () => Ref.update(spanStackRef, (s) => s.slice(0, -1));
      const currentSpan = () =>
        Effect.gen(function* () {
          const stack = yield* Ref.get(spanStackRef);
          return stack.length > 0 ? stack[stack.length - 1] : null;
        });

      return TelemetryService.of({
        isEnabled: () =>
          Effect.succeed(backend.enabled).pipe(
            Effect.catchAll((e) =>
              Effect.logWarning(`Telemetry isEnabled failed: ${String(e)}`).pipe(
                Effect.andThen(Effect.succeed(false)),
              ),
            ),
          ),

        startSpan: (name, attributes) =>
          Effect.gen(function* () {
            const span = yield* backend.startSpan(name, attributes);
            yield* pushSpan(span);
            const wrapped: Span = {
              setAttribute: (k, v) => span.setAttribute(k, v),
              recordException: (e) => span.recordException(e),
              end: () =>
                Effect.gen(function* () {
                  yield* span.end();
                  yield* popSpan();
                }),
            };
            return wrapped;
          }),

        setSpanAttribute: (key, value) =>
          Effect.gen(function* () {
            const span = yield* currentSpan();
            if (span !== null) yield* span.setAttribute(key, value);
          }),

        recordException: (error) =>
          Effect.gen(function* () {
            const span = yield* currentSpan();
            if (span !== null) yield* span.recordException(error);
          }),

        incrementCounter: (name, value = 1, attributes) =>
          backend
            .incrementCounter(name, value, attributes)
            .pipe(
              Effect.catchAll((e) =>
                Effect.logWarning(`Telemetry incrementCounter failed: ${String(e)}`).pipe(
                  Effect.andThen(Effect.void),
                ),
              ),
            ),

        recordHistogram: (name, value, attributes) =>
          backend
            .recordHistogram(name, value, attributes)
            .pipe(
              Effect.catchAll((e) =>
                Effect.logWarning(`Telemetry recordHistogram failed: ${String(e)}`).pipe(
                  Effect.andThen(Effect.void),
                ),
              ),
            ),

        recordMetric: (name, value, _unit, attributes) =>
          backend
            .recordHistogram(name as MetricName, value, attributes)
            .pipe(
              Effect.catchAll((e) =>
                Effect.logWarning(`Telemetry recordMetric failed: ${String(e)}`).pipe(
                  Effect.andThen(Effect.void),
                ),
              ),
            ),

        recordEvent: (name, attributes) =>
          Effect.gen(function* () {
            const span = yield* backend.startSpan(`event.${name}`, attributes);
            yield* span.end();
          }).pipe(
            Effect.catchAll((e) =>
              Effect.logWarning(`Telemetry recordEvent failed: ${String(e)}`).pipe(
                Effect.andThen(Effect.void),
              ),
            ),
          ),

        recordLlmCall: (input) =>
          Effect.gen(function* () {
            yield* backend.incrementCounter('llm.calls', 1);
            if (input.inputTokens) {
              yield* backend.recordHistogram('llm.input_tokens', input.inputTokens);
            }
            if (input.outputTokens) {
              yield* backend.recordHistogram('llm.output_tokens', input.outputTokens);
            }
            if (input.latencyMs) {
              yield* backend.recordHistogram('llm.latency', input.latencyMs);
            }
          }).pipe(
            Effect.catchAll((e) =>
              Effect.logWarning(`Telemetry recordLlmCall failed: ${String(e)}`).pipe(
                Effect.andThen(Effect.void),
              ),
            ),
          ),

        recordToolCall: (input) =>
          Effect.gen(function* () {
            const attrs: MetricAttributes = { tool_name: input.name };
            yield* backend.incrementCounter('tool.calls', 1, attrs);
            if (input.error) {
              yield* backend.incrementCounter('tool.errors', 1, attrs);
            }
            if (input.durationMs) {
              yield* backend.recordHistogram('tool.latency', input.durationMs, attrs);
            }
          }).pipe(
            Effect.catchAll((e) =>
              Effect.logWarning(`Telemetry recordToolCall failed: ${String(e)}`).pipe(
                Effect.andThen(Effect.void),
              ),
            ),
          ),

        recordSecurityBlock: (blockType) =>
          backend
            .incrementCounter('security.blocks', 1, { type: blockType })
            .pipe(
              Effect.catchAll((e) =>
                Effect.logWarning(`Telemetry recordSecurityBlock failed: ${String(e)}`).pipe(
                  Effect.andThen(Effect.void),
                ),
              ),
            ),

        recordSession: () =>
          backend
            .incrementCounter('session.count', 1)
            .pipe(
              Effect.catchAll((e) =>
                Effect.logWarning(`Telemetry recordSession failed: ${String(e)}`).pipe(
                  Effect.andThen(Effect.void),
                ),
              ),
            ),

        shutdown: () => backend.shutdown(),
      });
    }),
  );

// ============================================================================
// TelemetryNoopLive — 始终 no-op 的 Layer（对应 Python opentelemetry 未安装时）
// ============================================================================

/** Telemetry 始终 no-op 的 Layer：enabled=false，所有操作静默降级。 */
export const TelemetryNoopLive: Layer.Layer<TelemetryService, never> = Layer.effect(
  TelemetryService,
  Effect.gen(function* () {
    return TelemetryService.of({
      isEnabled: () => Effect.succeed(false),

      startSpan: () => Effect.succeed(noopSpan),
      setSpanAttribute: () => Effect.void,
      recordException: () => Effect.void,

      incrementCounter: () => Effect.void,
      recordHistogram: () => Effect.void,
      recordMetric: () => Effect.void,
      recordEvent: () => Effect.void,

      recordLlmCall: () => Effect.void,
      recordToolCall: () => Effect.void,
      recordSecurityBlock: () => Effect.void,
      recordSession: () => Effect.void,

      shutdown: () => Effect.void,
    });
  }),
);

// ============================================================================
// 测试用 TelemetryBackend Layer：内存 mock，用于单元测试
// ============================================================================

/** Mock TelemetryBackend 配置：可注入预定义返回值。 */
export interface MockTelemetryBackendConfig {
  readonly enabled?: boolean;
}

/** Mock TelemetryBackend Live Layer（用于测试）。 */
export const MockTelemetryBackendLive = (
  cfg: MockTelemetryBackendConfig = {},
): Layer.Layer<TelemetryBackendTag, never> =>
  Layer.succeed(TelemetryBackendTag, {
    enabled: cfg.enabled ?? true,

    startSpan: () => Effect.succeed(noopSpan),
    incrementCounter: () => Effect.void,
    recordHistogram: () => Effect.void,
    shutdown: () => Effect.void,
  });

// ============================================================================
// TelemetryOtlpStubLive — OTLP opt-in stub (P1-A-6, ADR-001)
// ============================================================================

/**
 * OTLP 后端 stub (P1-A-6, ADR-001)。
 *
 * Desktop/Server 模式可 opt-in OTLP 上报。本实现为 stub:
 * - enabled = true（调用方通过 isTelemetryEnabled / OTEL_EXPORTER_OTLP_ENDPOINT 决定是否装配）
 * - 所有 span/metric 操作为 no-op，附带 TODO 等待 P3-A 接入 @opentelemetry/sdk-node
 *
 * 未来实现 (P3-A-2): 遵循 OTel GenAI semantic conventions，通过 OTLP HTTP/protobuf
 * 上报到用户配置的 endpoint，字段包含 gen_ai.operation.name / gen_ai.system /
 * gen_ai.request.model / gen_ai.usage.input_tokens / gen_ai.usage.output_tokens。
 *
 * 装配方式: Layer.provide(TelemetryLive(), TelemetryOtlpStubLive)
 */
export const TelemetryOtlpStubLive: Layer.Layer<TelemetryBackendTag, never> = Layer.succeed(
  TelemetryBackendTag,
  {
    enabled: true,
    // TODO(P3-A-2): 接入 @opentelemetry/sdk-node，创建真实 tracer + OTLP exporter
    startSpan: () => Effect.succeed(noopSpan),
    // TODO(P3-A-2): 通过 OTLP HTTP 上报 counter
    incrementCounter: () => Effect.void,
    // TODO(P3-A-2): 通过 OTLP HTTP 上报 histogram
    recordHistogram: () => Effect.void,
    // TODO(P3-A-2): flush + close OTLP exporter
    shutdown: () => Effect.void,
  },
);

// ============================================================================
// withSpan — Effect 风格的 trace 装饰器（对应 Python spans.trace 装饰器）
// ============================================================================

/**
 * 在 span 中执行 Effect（对应 Python `async with trace("name"): ...`）。
 *
 * 自动管理 span 生命周期：成功时正常 end，失败时记录异常后 end。
 *
 * @example
 * ```ts
 * const result = yield* withSpan("my_op", { user: "abc" }, someEffect)
 * ```
 */
export const withSpan = <A, E, R>(
  name: string,
  attributes: MetricAttributes | undefined,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | TelemetryError, R | TelemetryService> =>
  Effect.gen(function* () {
    const svc = yield* TelemetryService;
    const span = yield* svc.startSpan(name, attributes);
    return yield* effect.pipe(
      Effect.ensuring(
        Effect.gen(function* () {
          yield* span
            .end()
            .pipe(
              Effect.catchAll((e) =>
                Effect.logWarning(`Telemetry span.end failed: ${String(e)}`).pipe(
                  Effect.andThen(Effect.void),
                ),
              ),
            );
        }),
      ),
    );
  });

// ============================================================================
// 健康检查辅助（对应 Python health.py）
// ============================================================================

/**
 * 构造健康检查响应（对应 Python _handle_health 返回的 JSON）。
 *
 * 注意：HTTP 服务器由调用方注入（Node.js http/net 模块）。
 * 本函数仅构造响应体，避免在核心包引入 HTTP 依赖。
 *
 * @param path 请求路径（"/" 或 "/ready"）
 * @param ready 是否就绪（仅在 /ready 时返回）
 */
export function buildHealthResponse(path: string, ready: boolean = true): HealthResponse {
  if (path === '/ready') {
    return { status: 'ok', service: 'codepilot-cli' as const, ready };
  }
  return { status: 'ok', service: 'codepilot-cli' as const };
}

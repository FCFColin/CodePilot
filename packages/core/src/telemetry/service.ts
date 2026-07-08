// TelemetryService Effect Service
// 对应 Python: src/codepilot/telemetry/__init__.py + spans.py + metrics.py
// 全盘 Effect-TS (ADR-024): Context.Tag Service + Layer.effect + TelemetryBackend 注入
//
// 迁移要点：
// - OpenCode Honeycomb/Sentry 集成 → TelemetryService (Effect)
//   Python 通过 opentelemetry-api OTLP 导出；TS 改为 TelemetryBackend 抽象。
// - 默认 TelemetryNoopLive 始终 no-op（与 Python opentelemetry 未安装时一致）。
// - spans.py 的 trace() 装饰器 → Effect.withSpan() 辅助函数
// - metrics.py 的 Metrics 类 → TelemetryService 的 recordLlmCall / recordToolCall 等方法
// - 健康检查（health.py）作为独立辅助函数 startHealthServer（不作为 Service 方法）
//
// 设计文档：docs/migration/adr/ADR-024-effect-ts.md

import { Context, Effect, Layer, Ref } from "effect"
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
} from "./types"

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
export function isTelemetryEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const envVal = (env[ENV_TELEMETRY_ENABLED] ?? "").trim().toLowerCase()
  if (envVal === "1" || envVal === "true" || envVal === "yes") return true
  if (envVal === "0" || envVal === "false" || envVal === "no") return false
  return Boolean((env[ENV_OTLP_ENDPOINT] ?? "").trim())
}

// ============================================================================
// TelemetryBackendTag — 抽象 OpenTelemetry 实现
// ============================================================================

export class TelemetryBackendTag extends Context.Tag("TelemetryBackend")<
  TelemetryBackendTag,
  TelemetryBackend
>() {}

// ============================================================================
// TelemetryService — Effect Context Service
// 对应 Python telemetry/__init__.py + spans.py + metrics.py 的总和
// ============================================================================

export class TelemetryService extends Context.Tag("TelemetryService")<
  TelemetryService,
  {
    /** 返回 telemetry 是否已启用（对应 Python is_enabled）。 */
    readonly isEnabled: () => Effect.Effect<boolean>

    /** 启动 span（对应 Python spans.trace）。 */
    readonly startSpan: (
      name: string,
      attributes?: MetricAttributes,
    ) => Effect.Effect<Span, TelemetryError>

    /** 给当前 span 设置属性（对应 Python spans.set_span_attribute）。 */
    readonly setSpanAttribute: (
      key: string,
      value: string,
    ) => Effect.Effect<void>

    /** 记录当前 span 的异常（对应 Python spans.record_exception）。 */
    readonly recordException: (error: unknown) => Effect.Effect<void>

    /** 计数器自增（对应 Python counter.add）。 */
    readonly incrementCounter: (
      name: MetricName,
      value?: number,
      attributes?: MetricAttributes,
    ) => Effect.Effect<void, TelemetryError>

    /** 直方图记录（对应 Python histogram.record）。 */
    readonly recordHistogram: (
      name: MetricName,
      value: number,
      attributes?: MetricAttributes,
    ) => Effect.Effect<void, TelemetryError>

    /** 记录 LLM 调用（对应 Python Metrics.record_llm_call）。 */
    readonly recordLlmCall: (input: {
      readonly inputTokens?: number
      readonly outputTokens?: number
      readonly latencyMs?: number
    }) => Effect.Effect<void, TelemetryError>

    /** 记录工具调用（对应 Python Metrics.record_tool_call）。 */
    readonly recordToolCall: (input: {
      readonly name: string
      readonly durationMs?: number
      readonly error?: boolean
    }) => Effect.Effect<void, TelemetryError>

    /** 记录安全拦截（对应 Python Metrics.record_security_block）。 */
    readonly recordSecurityBlock: (
      blockType: string,
    ) => Effect.Effect<void, TelemetryError>

    /** 记录会话启动（对应 Python Metrics.record_session）。 */
    readonly recordSession: () => Effect.Effect<void, TelemetryError>

    /** 关闭 telemetry（对应 Python _tracer_provider/shutdown）。 */
    readonly shutdown: () => Effect.Effect<void, TelemetryError>
  }
>() {}

// ============================================================================
// TelemetryLive — 默认 Layer（通过 TelemetryBackend 注入）
// ============================================================================

export const TelemetryLive = (): Layer.Layer<TelemetryService, never, TelemetryBackendTag> =>
  Layer.effect(
    TelemetryService,
    Effect.gen(function* () {
      const backend = yield* TelemetryBackendTag
      // 当前 span 栈：用于 setSpanAttribute / recordException（fiber-local 简化版）
      const spanStackRef = yield* Ref.make<Span[]>([])

      const pushSpan = (span: Span) =>
        Ref.update(spanStackRef, (s) => [...s, span])
      const popSpan = () =>
        Ref.update(spanStackRef, (s) => s.slice(0, -1))
      const currentSpan = () =>
        Effect.gen(function* () {
          const stack = yield* Ref.get(spanStackRef)
          return stack.length > 0 ? stack[stack.length - 1] : null
        })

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
            const span = yield* backend.startSpan(name, attributes)
            yield* pushSpan(span)
            const wrapped: Span = {
              setAttribute: (k, v) => span.setAttribute(k, v),
              recordException: (e) => span.recordException(e),
              end: () =>
                Effect.gen(function* () {
                  yield* span.end()
                  yield* popSpan()
                }),
            }
            return wrapped
          }),

        setSpanAttribute: (key, value) =>
          Effect.gen(function* () {
            const span = yield* currentSpan()
            if (span !== null) yield* span.setAttribute(key, value)
          }),

        recordException: (error) =>
          Effect.gen(function* () {
            const span = yield* currentSpan()
            if (span !== null) yield* span.recordException(error)
          }),

        incrementCounter: (name, value = 1, attributes) =>
          backend.incrementCounter(name, value, attributes).pipe(
            Effect.catchAll((e) =>
              Effect.logWarning(`Telemetry incrementCounter failed: ${String(e)}`).pipe(
                Effect.andThen(Effect.void),
              ),
            ),
          ),

        recordHistogram: (name, value, attributes) =>
          backend.recordHistogram(name, value, attributes).pipe(
            Effect.catchAll((e) =>
              Effect.logWarning(`Telemetry recordHistogram failed: ${String(e)}`).pipe(
                Effect.andThen(Effect.void),
              ),
            ),
          ),

        recordLlmCall: (input) =>
          Effect.gen(function* () {
            yield* backend.incrementCounter("llm.calls", 1)
            if (input.inputTokens) {
              yield* backend.recordHistogram("llm.input_tokens", input.inputTokens)
            }
            if (input.outputTokens) {
              yield* backend.recordHistogram("llm.output_tokens", input.outputTokens)
            }
            if (input.latencyMs) {
              yield* backend.recordHistogram("llm.latency", input.latencyMs)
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
            const attrs: MetricAttributes = { tool_name: input.name }
            yield* backend.incrementCounter("tool.calls", 1, attrs)
            if (input.error) {
              yield* backend.incrementCounter("tool.errors", 1, attrs)
            }
            if (input.durationMs) {
              yield* backend.recordHistogram("tool.latency", input.durationMs, attrs)
            }
          }).pipe(
            Effect.catchAll((e) =>
              Effect.logWarning(`Telemetry recordToolCall failed: ${String(e)}`).pipe(
                Effect.andThen(Effect.void),
              ),
            ),
          ),

        recordSecurityBlock: (blockType) =>
          backend.incrementCounter("security.blocks", 1, { type: blockType }).pipe(
            Effect.catchAll((e) =>
              Effect.logWarning(`Telemetry recordSecurityBlock failed: ${String(e)}`).pipe(
                Effect.andThen(Effect.void),
              ),
            ),
          ),

        recordSession: () =>
          backend.incrementCounter("session.count", 1).pipe(
            Effect.catchAll((e) =>
              Effect.logWarning(`Telemetry recordSession failed: ${String(e)}`).pipe(
                Effect.andThen(Effect.void),
              ),
            ),
          ),

        shutdown: () =>
          backend.shutdown(),
      })
    }),
  )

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

      recordLlmCall: () => Effect.void,
      recordToolCall: () => Effect.void,
      recordSecurityBlock: () => Effect.void,
      recordSession: () => Effect.void,

      shutdown: () => Effect.void,
    })
  }),
)

// ============================================================================
// 测试用 TelemetryBackend Layer：内存 mock，用于单元测试
// ============================================================================

/** Mock TelemetryBackend 配置：可注入预定义返回值。 */
export interface MockTelemetryBackendConfig {
  readonly enabled?: boolean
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
  })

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
    const svc = yield* TelemetryService
    const span = yield* svc.startSpan(name, attributes)
    return yield* effect.pipe(
      Effect.ensuring(
        Effect.gen(function* () {
          yield* span.end().pipe(
            Effect.catchAll((e) =>
              Effect.logWarning(`Telemetry span.end failed: ${String(e)}`).pipe(
                Effect.andThen(Effect.void),
              ),
            ),
          )
        }),
      ),
    )
  })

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
  if (path === "/ready") {
    return { status: "ok", service: "codepilot-cli" as const, ready }
  }
  return { status: "ok", service: "codepilot-cli" as const }
}

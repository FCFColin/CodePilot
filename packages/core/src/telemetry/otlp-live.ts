// otlp-live.ts — TelemetryOtlpLive (P3-A-2, ADR-001)
//
// OTLP/HTTP JSON 后端实现：将 span/metric 通过 OTLP/HTTP (JSON 编码) 上报到
// 用户配置的 endpoint (Grafana Tempo / Jaeger / 自部署 Honeycomb 等)。
//
// 设计要点 (ADR-001):
// - 零新依赖：不引入 @opentelemetry/sdk-node，使用全局 fetch (Node 18+ / Bun 内置)
// - OTLP/HTTP JSON 编码 (POST /v1/traces, /v1/metrics)
// - SSRF 校验：endpoint hostname 通过 @codepilot/security isPrivateHost 校验
// - opt-in：仅在 OTEL_EXPORTER_OTLP_ENDPOINT 或 cfg.endpoint 配置时启用，否则降级 no-op
// - 遵循 OTel GenAI Semantic Conventions (gen_ai.* 属性，见 service.ts GEN_AI_ATTRIBUTES)
// - traceId 从 traceContextRef 继承，实现跨 turn / 子 agent 的 trace 关联

import { Effect, Layer, Ref } from 'effect';
import { isPrivateHost } from '@codepilot/security';
import {
  DEFAULT_SERVICE_NAME,
  ENV_OTLP_ENDPOINT,
  type MetricAttributes,
  type MetricName,
  type Span,
  type TelemetryBackend,
  noopSpan,
} from './types';
import { TelemetryBackendTag } from './service';
import { getTraceContext } from './trace-context';

/** OTLP headers 环境变量名 (对应 OTEL spec)。 */
const ENV_OTLP_HEADERS = 'OTEL_EXPORTER_OTLP_HEADERS';

/** 默认批量导出间隔 (ms)。 */
const DEFAULT_EXPORT_INTERVAL_MS = 5000;

/**
 * OTLP 后端配置 (P3-A-2, ADR-001)。
 *
 * endpoint / headers 优先取 cfg，其次环境变量 OTEL_EXPORTER_OTLP_ENDPOINT /
 * OTEL_EXPORTER_OTLP_HEADERS。未配置 endpoint 时降级为 no-op (opt-in 保证)。
 */
export interface OtlpBackendConfig {
  /** OTLP/HTTP 端点，如 "http://localhost:4318" (不带 /v1/traces 后缀)。 */
  readonly endpoint: string;
  /** service.name 资源属性，默认 "codepilot-cli"。 */
  readonly serviceName?: string;
  /** 批量导出间隔 (ms)，默认 5000。 */
  readonly exportIntervalMs?: number;
  /** 额外 HTTP 头 (如鉴权 token)。 */
  readonly headers?: Readonly<Record<string, string>>;
}

// ============================================================================
// OTLP/JSON 编码辅助
// ============================================================================

/** 生成 16 hex spanId (8 字节)。 */
function generateSpanId(): string {
  return randomHex(8);
}

/** 生成 32 hex traceId (16 字节)。 */
function generateTraceId(): string {
  return randomHex(16);
}

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function nowUnixNano(): string {
  return String(BigInt(Math.floor(Date.now() * 1_000_000)));
}

function toOtlpValue(v: string | number | boolean): Record<string, unknown> {
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'number') return { doubleValue: v };
  if (typeof v === 'boolean') return { boolValue: v };
  return { stringValue: String(v) };
}

function toOtlpAttributes(
  attrs?: MetricAttributes,
): Array<{ key: string; value: Record<string, unknown> }> {
  if (!attrs) return [];
  return Object.entries(attrs).map(([k, v]) => ({ key: k, value: toOtlpValue(v) }));
}

// ============================================================================
// 内部缓冲条目
// ============================================================================

interface OtlpSpanRecord {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly name: string;
  readonly startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: Array<{ key: string; value: Record<string, unknown> }>;
  status: { code: number; message?: string };
}

interface OtlpMetricRecord {
  readonly name: string;
  readonly kind: 'counter' | 'histogram';
  readonly value: number;
  readonly timeUnixNano: string;
  readonly attributes: Array<{ key: string; value: Record<string, unknown> }>;
}

// ============================================================================
// 端点 SSRF 校验
// ============================================================================

/** 校验 endpoint 是否安全 (非私有/回环地址，ADR-001 SSRF 防护)。 */
async function isEndpointSafe(endpoint: string): Promise<boolean> {
  try {
    const url = new URL(endpoint);
    const host = url.hostname;
    // 禁止私有/回环地址 (SSRF 防护)
    const privateHost = await isPrivateHost(host);
    return !privateHost;
  } catch {
    return false;
  }
}

/** 解析 OTLP headers 环境变量 ("k1=v1,k2=v2" → Record)。 */
function parseHeadersEnv(raw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const part of raw.split(',')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k) out[k] = v;
    }
  }
  return out;
}

// ============================================================================
// OTLP JSON 构造
// ============================================================================

function toOtlpSpanJson(r: OtlpSpanRecord): Record<string, unknown> {
  const out: Record<string, unknown> = {
    traceId: r.traceId,
    spanId: r.spanId,
    name: r.name,
    kind: 0, // SPAN_KIND_INTERNAL
    startTimeUnixNano: r.startTimeUnixNano,
    endTimeUnixNano: r.endTimeUnixNano,
    attributes: r.attributes,
    status: r.status,
  };
  if (r.parentSpanId) out.parentSpanId = r.parentSpanId;
  return out;
}

function buildOtlpMetrics(records: OtlpMetricRecord[]): Array<Record<string, unknown>> {
  // 按 (kind:name) 分组，每组生成一个 metric
  const groups = new Map<
    string,
    { name: string; kind: OtlpMetricRecord['kind']; points: OtlpMetricRecord[] }
  >();
  for (const r of records) {
    const key = r.kind + ':' + r.name;
    let g = groups.get(key);
    if (!g) {
      g = { name: r.name, kind: r.kind, points: [] };
      groups.set(key, g);
    }
    g.points.push(r);
  }
  const metrics: Array<Record<string, unknown>> = [];
  for (const g of groups.values()) {
    if (g.kind === 'counter') {
      metrics.push({
        name: g.name,
        unit: '1',
        sum: {
          dataPoints: g.points.map((p) => ({
            asDouble: p.value,
            timeUnixNano: p.timeUnixNano,
            attributes: p.attributes,
          })),
          isMonotonic: true,
          aggregationTemporality: 2, // AGGREGATION_TEMPORALITY_CUMULATIVE
        },
      });
    } else {
      metrics.push({
        name: g.name,
        unit: 'ms',
        histogram: {
          dataPoints: g.points.map((p) => ({
            count: 1,
            sum: p.value,
            timeUnixNano: p.timeUnixNano,
            attributes: p.attributes,
            bounds: [0, 5, 10, 25, 50, 75, 100, 250, 500, 1000, 2500, 5000, 10000],
          })),
          aggregationTemporality: 2,
        },
      });
    }
  }
  return metrics;
}

function postOtlp(
  url: string,
  body: string,
  hdrs: Record<string, string>,
): Effect.Effect<void, Error> {
  return Effect.tryPromise({
    try: async () => {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...hdrs },
        body,
      });
      if (!resp.ok) {
        throw new Error('OTLP POST ' + url + ' failed: ' + resp.status + ' ' + resp.statusText);
      }
    },
    catch: (e) => (e instanceof Error ? e : new Error(String(e))),
  });
}

// ============================================================================
// no-op 后端 (opt-out / SSRF 拒绝时降级)
// ============================================================================

function makeNoopBackend(): TelemetryBackend {
  return {
    enabled: false,
    startSpan: () => Effect.succeed(noopSpan),
    incrementCounter: () => Effect.void,
    recordHistogram: () => Effect.void,
    shutdown: () => Effect.void,
  };
}

// ============================================================================
// TelemetryOtlpLive — OTLP/HTTP JSON 后端 Layer
// ============================================================================

/**
 * OTLP/HTTP JSON 后端 Layer (P3-A-2, ADR-001)。
 *
 * 将 span/metric 通过 OTLP/HTTP (JSON 编码) 上报到用户配置的 endpoint。
 * 零新依赖 (使用全局 fetch); 端点经 SSRF 校验; opt-in (默认不装配)。
 *
 * 配置来源 (优先级: cfg > env):
 * - endpoint: cfg.endpoint ?? OTEL_EXPORTER_OTLP_ENDPOINT
 * - headers: cfg.headers ?? OTEL_EXPORTER_OTLP_HEADERS ("k1=v1,k2=v2")
 *
 * 装配方式:
 * ```ts
 * Layer.provide(TelemetryLive(), TelemetryOtlpLive())
 * ```
 *
 * 未配置 endpoint 或 SSRF 校验失败时，返回 enabled=false 的 no-op 后端，
 * 保证零行为变化 (ADR-001 opt-in 保证)。
 */
export const TelemetryOtlpLive = (
  cfg?: Partial<OtlpBackendConfig>,
): Layer.Layer<TelemetryBackendTag, never> =>
  Layer.effect(
    TelemetryBackendTag,
    Effect.gen(function* () {
      const env = ((globalThis as { process?: { env?: Record<string, string | undefined> } }).process
        ?.env ?? {}) as Record<string, string | undefined>;
      const endpoint = (cfg?.endpoint ?? env[ENV_OTLP_ENDPOINT] ?? '').trim();
      const headers = { ...parseHeadersEnv(env[ENV_OTLP_HEADERS]), ...(cfg?.headers ?? {}) };
      const serviceName = cfg?.serviceName ?? DEFAULT_SERVICE_NAME;
      const exportIntervalMs = cfg?.exportIntervalMs ?? DEFAULT_EXPORT_INTERVAL_MS;

      // 无 endpoint → 降级 no-op (opt-in 保证)
      if (!endpoint) {
        return makeNoopBackend();
      }

      // SSRF 校验 (异步，失败时降级 no-op)
      const safe = yield* Effect.tryPromise({
        try: () => isEndpointSafe(endpoint),
        catch: (e) => new Error('SSRF check failed: ' + String(e)),
      }).pipe(Effect.catchAll(() => Effect.succeed(false)));

      if (!safe) {
        yield* Effect.logWarning(
          'Telemetry OTLP endpoint rejected (SSRF/invalid): ' + endpoint + '; falling back to no-op',
        );
        return makeNoopBackend();
      }

      // 缓冲区
      const spansRef = yield* Ref.make<OtlpSpanRecord[]>([]);
      const metricsRef = yield* Ref.make<OtlpMetricRecord[]>([]);

      const resourceAttrs = toOtlpAttributes({ 'service.name': serviceName });
      const baseEndpoint = endpoint.replace(/\/$/, '');

      // flush: POST 缓冲的 span/metric 到 OTLP endpoint
      const flush = Effect.gen(function* () {
        const spans = yield* Ref.modify(spansRef, (s): readonly [OtlpSpanRecord[], OtlpSpanRecord[]] => [
          s,
          [],
        ]);
        const metrics = yield* Ref.modify(
          metricsRef,
          (m): readonly [OtlpMetricRecord[], OtlpMetricRecord[]] => [m, []],
        );
        if (spans.length === 0 && metrics.length === 0) return;
        if (spans.length > 0) {
          const body = JSON.stringify({
            resourceSpans: [
              {
                resource: { attributes: resourceAttrs },
                scopeSpans: [
                  { scope: { name: 'codepilot-cli' }, spans: spans.map(toOtlpSpanJson) },
                ],
              },
            ],
          });
          yield* postOtlp(baseEndpoint + '/v1/traces', body, headers);
        }
        if (metrics.length > 0) {
          const body = JSON.stringify({
            resourceMetrics: [
              {
                resource: { attributes: resourceAttrs },
                scopeMetrics: [
                  { scope: { name: 'codepilot-cli' }, metrics: buildOtlpMetrics(metrics) },
                ],
              },
            ],
          });
          yield* postOtlp(baseEndpoint + '/v1/metrics', body, headers);
        }
      }).pipe(
        Effect.catchAll((e) =>
          Effect.logWarning('Telemetry OTLP flush failed: ' + String(e)).pipe(
            Effect.andThen(Effect.void),
          ),
        ),
      );

      // 定期 flush (fire-and-forget)
      const timer = setInterval(() => {
        Effect.runFork(flush);
      }, exportIntervalMs);

      const backend: TelemetryBackend = {
        enabled: true,

        startSpan: (name, attributes) =>
          Effect.gen(function* () {
            // 从 traceContextRef 继承 traceId (跨 turn / 子 agent trace 关联)
            const tctx = yield* getTraceContext();
            const traceId = tctx?.traceId ?? generateTraceId();
            const parentSpanId = tctx?.spanId;
            const spanId = generateSpanId();
            const record: OtlpSpanRecord = {
              traceId,
              spanId,
              parentSpanId,
              name,
              startTimeUnixNano: nowUnixNano(),
              endTimeUnixNano: '',
              attributes: toOtlpAttributes(attributes),
              status: { code: 0 }, // STATUS_CODE_UNSET
            };
            const handle: Span = {
              setAttribute: (k, v) =>
                Effect.sync(() => {
                  record.attributes.push({ key: k, value: toOtlpValue(v) });
                }),
              recordException: (err) =>
                Effect.sync(() => {
                  const msg = err instanceof Error ? err.message : String(err);
                  record.status = { code: 2, message: msg }; // STATUS_CODE_ERROR
                  record.attributes.push({ key: 'exception.message', value: toOtlpValue(msg) });
                }),
              end: () =>
                Effect.gen(function* () {
                  if (record.endTimeUnixNano === '') {
                    record.endTimeUnixNano = nowUnixNano();
                    yield* Ref.update(spansRef, (s) => [...s, record]);
                  }
                }),
            };
            return handle;
          }),

        incrementCounter: (name, value = 1, attributes) =>
          Ref.update(metricsRef, (m): OtlpMetricRecord[] => [
            ...m,
            {
              name: name as string,
              kind: 'counter',
              value,
              timeUnixNano: nowUnixNano(),
              attributes: toOtlpAttributes(attributes),
            },
          ]),

        recordHistogram: (name, value, attributes) =>
          Ref.update(metricsRef, (m): OtlpMetricRecord[] => [
            ...m,
            {
              name: name as string,
              kind: 'histogram',
              value,
              timeUnixNano: nowUnixNano(),
              attributes: toOtlpAttributes(attributes),
            },
          ]),

        shutdown: () =>
          Effect.gen(function* () {
            clearInterval(timer);
            yield* flush;
          }),
      };
      return backend;
    }),
  );
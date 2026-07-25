// TelemetryOtlpLive 单元测试 (P3-A-2)
//
// 验证:
// 1. 无 endpoint → no-op (enabled=false, opt-in 保证)
// 2. localhost endpoint → SSRF 拒绝 → no-op
// 3. 有效 endpoint + mock fetch → span/metric 通过 OTLP/JSON 上报
//
// 注: 测试 3 使用 8.8.8.8 (公网 IP) 绕过 SSRF 校验 (dns.lookup 对 IP 字面量直接返回),
//     fetch 全程 mock，无真实网络请求。
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Effect, Layer } from 'effect';
import { TelemetryBackendTag, TelemetryLive, TelemetryService } from '../service';
import { TelemetryOtlpLive } from '../otlp-live';

describe('TelemetryOtlpLive', () => {
  // 保存/恢复环境变量，避免 OTEL_EXPORTER_OTLP_ENDPOINT 污染
  const savedEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  beforeEach(() => {
    delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  });
  afterEach(() => {
    if (savedEndpoint !== undefined) {
      process.env.OTEL_EXPORTER_OTLP_ENDPOINT = savedEndpoint;
    } else {
      delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    }
  });

  it('无 endpoint → enabled=false (opt-in no-op)', async () => {
    const enabled = await Effect.runPromise(
      Effect.gen(function* () {
        const b = yield* TelemetryBackendTag;
        return b.enabled;
      }).pipe(Effect.provide(TelemetryOtlpLive({}))),
    );
    expect(enabled).toBe(false);
  });

  it('localhost endpoint → SSRF 拒绝 → enabled=false', async () => {
    const enabled = await Effect.runPromise(
      Effect.gen(function* () {
        const b = yield* TelemetryBackendTag;
        return b.enabled;
      }).pipe(
        Effect.provide(TelemetryOtlpLive({ endpoint: 'http://localhost:4318' })),
      ),
    );
    expect(enabled).toBe(false);
  });

  it('有效 endpoint + mock fetch → span/metric 通过 OTLP/JSON 上报', async () => {
    const posts: Array<{ url: string; body: string }> = [];
    const originalFetch = globalThis.fetch;
    (globalThis as unknown as { fetch: unknown }).fetch = ((
      url: string,
      init?: { body?: string },
    ) => {
      posts.push({ url: String(url), body: init?.body ?? '' });
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as typeof fetch;

    try {
      const program = Effect.gen(function* () {
        const svc = yield* TelemetryService;
        const enabled = yield* svc.isEnabled();
        // span: start → setAttribute → end
        const span = yield* svc.startSpan('test_op', { 'gen_ai.operation.name': 'chat' });
        yield* span.setAttribute('gen_ai.system', 'openai');
        yield* span.end();
        // metrics
        yield* svc.incrementCounter('llm.calls', 1);
        yield* svc.recordHistogram('llm.latency', 100);
        // flush + clear timer
        yield* svc.shutdown();
        return enabled;
      });

      const enabled = await Effect.runPromise(
        program.pipe(
          Effect.provide(
            Layer.provideMerge(
              TelemetryLive(),
              TelemetryOtlpLive({
                endpoint: 'http://8.8.8.8:4318',
                exportIntervalMs: 60000,
              }),
            ),
          ),
        ),
      );

      expect(enabled).toBe(true);
      // 验证 fetch 被调用: traces + metrics
      const tracePost = posts.find((p) => p.url.includes('/v1/traces'));
      const metricPost = posts.find((p) => p.url.includes('/v1/metrics'));
      expect(tracePost).toBeDefined();
      expect(metricPost).toBeDefined();
      // 验证 trace body
      const traceBody = JSON.parse(tracePost!.body);
      const spanObj = traceBody.resourceSpans[0].scopeSpans[0].spans[0];
      expect(spanObj.name).toBe('test_op');
      expect(spanObj.traceId).toMatch(/^[0-9a-f]{32}$/);
      expect(spanObj.spanId).toMatch(/^[0-9a-f]{16}$/);
      // 验证 metric body
      const metricBody = JSON.parse(metricPost!.body);
      const metricNames = metricBody.resourceMetrics[0].scopeMetrics[0].metrics.map(
        (m: { name: string }) => m.name,
      );
      expect(metricNames).toContain('llm.calls');
      expect(metricNames).toContain('llm.latency');
    } finally {
      (globalThis as unknown as { fetch: unknown }).fetch = originalFetch;
    }
  });
});
// sidecar-otlp-p1.test.ts — P1-4 OTLP Sidecar 接线测试
//
// 验证点:
//   1. TelemetryOtlpLive / TelemetryLive / TelemetryNoopLive 从 @codepilot/core 导出
//   2. endpoint 为空 → TelemetryOtlpLive 降级 no-op (enabled=false)
//   3. endpoint 非空 + mock fetch → span 通过 OTLP/JSON 上报，含 GenAI 语义约定属性
//   4. OTel GenAI Semantic Conventions 属性键名在 core 中已定义
//   5. sidecar-layer.ts buildSidecarLayer 条件注入 telemetryLayer (源码验证)
//   6. sidecar-entry.ts 从 env 读取 OTLP 配置 (源码验证)
//   7. sidecar-client OTLP 全局状态管理: setSidecarOtlp/getSidecarOtlp

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Effect, Layer } from 'effect';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  TelemetryLive,
  TelemetryNoopLive,
  TelemetryOtlpLive,
  TelemetryService,
} from '@codepilot/core';
import {
  setSidecarClient,
  setSidecarOtlp,
  getSidecarOtlp,
  clearSidecarEndpoint,
} from '../sidecar-client';

// ── 辅助: 读取源码文件内容 ──
function readSrc(relPath: string): string {
  return readFileSync(join(__dirname, '..', relPath), 'utf-8');
}

describe('P1-4 OTLP Sidecar 接线', () => {
  describe('Telemetry Layer 从 @codepilot/core 导出', () => {
    it('TelemetryOtlpLive 是函数（cfg? => Layer）', () => {
      expect(typeof TelemetryOtlpLive).toBe('function');
      const layer = TelemetryOtlpLive({ endpoint: 'http://8.8.8.8:4318' });
      expect(layer).toBeDefined();
    });

    it('TelemetryLive 是函数（() => Layer）', () => {
      expect(typeof TelemetryLive).toBe('function');
      expect(TelemetryLive()).toBeDefined();
    });

    it('TelemetryNoopLive 是 Layer（直接值，非函数）', () => {
      expect(TelemetryNoopLive).toBeDefined();
    });
  });

  describe('endpoint 为空 → TelemetryNoopLive / no-op 降级', () => {
    it('TelemetryOtlpLive({}) 无 endpoint → enabled=false', async () => {
      const enabled = await Effect.runPromise(
        Effect.gen(function* () {
          const svc = yield* TelemetryService;
          return yield* svc.isEnabled();
        }).pipe(
          Effect.provide(Layer.provideMerge(TelemetryLive(), TelemetryOtlpLive({}))),
        ),
      );
      expect(enabled).toBe(false);
    });

    it('TelemetryNoopLive → enabled=false（始终 no-op）', async () => {
      const enabled = await Effect.runPromise(
        Effect.gen(function* () {
          const svc = yield* TelemetryService;
          return yield* svc.isEnabled();
        }).pipe(Effect.provide(TelemetryNoopLive)),
      );
      expect(enabled).toBe(false);
    });

    it('localhost endpoint → SSRF 拒绝 → enabled=false', async () => {
      const enabled = await Effect.runPromise(
        Effect.gen(function* () {
          const svc = yield* TelemetryService;
          return yield* svc.isEnabled();
        }).pipe(
          Effect.provide(
            Layer.provideMerge(
              TelemetryLive(),
              TelemetryOtlpLive({ endpoint: 'http://localhost:4318' }),
            ),
          ),
        ),
      );
      expect(enabled).toBe(false);
    });
  });

  describe('endpoint 非空 + mock OTLP collector → span 导出格式', () => {
    const posts: Array<{ url: string; body: string }> = [];
    let originalFetch: typeof fetch;

    beforeEach(() => {
      originalFetch = globalThis.fetch;
      (globalThis as unknown as { fetch: unknown }).fetch = ((
        url: string,
        init?: { body?: string },
      ) => {
        posts.push({ url: String(url), body: init?.body ?? '' });
        return Promise.resolve(new Response('{}', { status: 200 }));
      }) as typeof fetch;
      posts.length = 0;
    });

    afterEach(() => {
      (globalThis as unknown as { fetch: unknown }).fetch = originalFetch;
    });

    it('有效 endpoint → span 含 GenAI 语义约定属性并经 OTLP/JSON 上报', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* TelemetryService;
        const enabled = yield* svc.isEnabled();
        // 模拟 LLM 调用 span: 设置 OTel GenAI Semantic Conventions 属性
        const span = yield* svc.startSpan('llm.chat', {
          'gen_ai.operation.name': 'chat',
          'gen_ai.system': 'openai',
        });
        yield* span.setAttribute('gen_ai.request.model', 'gpt-4o');
        yield* span.setAttribute('gen_ai.usage.input_tokens', 1200);
        yield* span.setAttribute('gen_ai.usage.output_tokens', 300);
        yield* span.end();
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
      // 验证 fetch 被调用到 /v1/traces
      const tracePost = posts.find((p) => p.url.includes('/v1/traces'));
      expect(tracePost).toBeDefined();

      // 验证 OTLP/JSON span 格式
      const traceBody = JSON.parse(tracePost!.body);
      const spanObj = traceBody.resourceSpans[0].scopeSpans[0].spans[0];
      expect(spanObj.name).toBe('llm.chat');
      expect(spanObj.traceId).toMatch(/^[0-9a-f]{32}$/);
      expect(spanObj.spanId).toMatch(/^[0-9a-f]{16}$/);
      expect(spanObj.kind).toBe(0); // SPAN_KIND_INTERNAL

      // 验证 GenAI 语义约定属性覆盖
      const attrs: Record<string, unknown> = {};
      for (const a of spanObj.attributes) attrs[a.key] = a.value;
      expect(attrs['gen_ai.operation.name']).toEqual({ stringValue: 'chat' });
      expect(attrs['gen_ai.system']).toEqual({ stringValue: 'openai' });
      expect(attrs['gen_ai.request.model']).toEqual({ stringValue: 'gpt-4o' });
      // 数字属性编码为 doubleValue
      expect(attrs['gen_ai.usage.input_tokens']).toEqual({ doubleValue: 1200 });
      expect(attrs['gen_ai.usage.output_tokens']).toEqual({ doubleValue: 300 });
    });

    it('metric 经 /v1/metrics 上报，含 llm.calls counter', async () => {
      const program = Effect.gen(function* () {
        const svc = yield* TelemetryService;
        yield* svc.incrementCounter('llm.calls', 1);
        yield* svc.shutdown();
      });

      await Effect.runPromise(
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

      const metricPost = posts.find((p) => p.url.includes('/v1/metrics'));
      expect(metricPost).toBeDefined();
      const metricBody = JSON.parse(metricPost!.body);
      const metricNames = metricBody.resourceMetrics[0].scopeMetrics[0].metrics.map(
        (m: { name: string }) => m.name,
      );
      expect(metricNames).toContain('llm.calls');
    });
  });

  describe('OTel GenAI Semantic Conventions 属性键名已定义', () => {
    it('core service.ts 定义 GEN_AI_ATTRIBUTES 含 5 个 gen_ai.* 键', () => {
      const servicePath = join(__dirname, '..', '..', '..', 'core', 'src', 'telemetry', 'service.ts');
      const src = readFileSync(servicePath, 'utf-8');
      expect(src).toContain("'gen_ai.operation.name'");
      expect(src).toContain("'gen_ai.system'");
      expect(src).toContain("'gen_ai.request.model'");
      expect(src).toContain("'gen_ai.usage.input_tokens'");
      expect(src).toContain("'gen_ai.usage.output_tokens'");
    });

    it('orchestrator-live.ts 在 subagent span 上设置 gen_ai 属性', () => {
      const orchPath = join(
        __dirname,
        '..',
        '..',
        '..',
        'core',
        'src',
        'subagent',
        'orchestrator-live.ts',
      );
      const src = readFileSync(orchPath, 'utf-8');
      expect(src).toContain('GEN_AI_ATTRIBUTES.OPERATION_NAME');
      expect(src).toContain('GEN_AI_ATTRIBUTES.SYSTEM');
    });
  });

  describe('sidecar-layer.ts 条件注入 telemetryLayer (源码验证)', () => {
    it('buildSidecarLayer 接受 otlp 选项', () => {
      const src = readSrc('sidecar-layer.ts');
      expect(src).toMatch(/readonly otlp\?:\s*\{\s*readonly endpoint:\s*string/);
    });

    it('endpoint 非空时装配 TelemetryOtlpLive + TelemetryLive', () => {
      const src = readSrc('sidecar-layer.ts');
      expect(src).toMatch(/Layer\.provideMerge\(\s*TelemetryLive\(\),\s*TelemetryOtlpLive/);
    });

    it('endpoint 为空时回退 TelemetryNoopLive', () => {
      const src = readSrc('sidecar-layer.ts');
      expect(src).toMatch(/TelemetryNoopLive/);
    });

    it('telemetryLayer 传入 createAppBase', () => {
      const src = readSrc('sidecar-layer.ts');
      // telemetryLayer 作为 createAppBase 的参数传入（简写或显式赋值均可）
      expect(src).toMatch(/createAppBase\(\{[\s\S]*?telemetryLayer[\s\S]*?\}\s*\)/);
    });
  });

  describe('sidecar-entry.ts 从 env 读取 OTLP 配置 (源码验证)', () => {
    it('读取 CODEPILOT_OTLP_ENDPOINT 环境变量', () => {
      const src = readSrc('sidecar-entry.ts');
      expect(src).toContain('CODEPILOT_OTLP_ENDPOINT');
    });

    it('读取 CODEPILOT_OTLP_HEADERS 环境变量', () => {
      const src = readSrc('sidecar-entry.ts');
      expect(src).toContain('CODEPILOT_OTLP_HEADERS');
    });

    it('将 otlp 配置传入 buildSidecarLayer', () => {
      const src = readSrc('sidecar-entry.ts');
      expect(src).toMatch(/buildSidecarLayer\(\{[\s\S]*otlp:/);
    });

    it('ready event payload 含 otlp 字段', () => {
      const src = readSrc('sidecar-entry.ts');
      expect(src).toMatch(/otlp:\s*\{\s*endpoint:/);
    });
  });

  describe('sidecar-client OTLP 全局状态管理', () => {
    beforeEach(() => {
      clearSidecarEndpoint();
    });
    afterEach(() => {
      clearSidecarEndpoint();
    });

    it('初始状态 getSidecarOtlp 返回 endpoint=null', () => {
      const otlp = getSidecarOtlp();
      expect(otlp.endpoint).toBeNull();
      expect(otlp.headers).toEqual({});
    });

    it('setSidecarOtlp 存储 OTLP 配置', () => {
      setSidecarOtlp({ endpoint: 'http://collector:4318', headers: { 'x-key': 'v' } });
      const otlp = getSidecarOtlp();
      expect(otlp.endpoint).toBe('http://collector:4318');
      expect(otlp.headers).toEqual({ 'x-key': 'v' });
    });

    it('setSidecarOtlp(null) 重置为默认值', () => {
      setSidecarOtlp({ endpoint: 'http://collector:4318', headers: {} });
      setSidecarOtlp(null);
      const otlp = getSidecarOtlp();
      expect(otlp.endpoint).toBeNull();
      expect(otlp.headers).toEqual({});
    });

    it('setSidecarClient(null) 重置 OTLP 配置', () => {
      setSidecarOtlp({ endpoint: 'http://collector:4318', headers: {} });
      setSidecarClient(null);
      expect(getSidecarOtlp().endpoint).toBeNull();
    });

    it('clearSidecarEndpoint 重置 OTLP 配置', () => {
      setSidecarOtlp({ endpoint: 'http://collector:4318', headers: {} });
      clearSidecarEndpoint();
      expect(getSidecarOtlp().endpoint).toBeNull();
    });
  });
});

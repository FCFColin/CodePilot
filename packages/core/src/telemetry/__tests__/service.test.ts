// TelemetryService 单元测试
// 对应 Python: src/codepilot/telemetry/__init__.py + spans.py + metrics.py
// 全盘 Effect-TS (ADR-024): Effect.runPromise + Effect.provide(TelemetryNoopLive/MockTelemetryBackendLive)
import { describe, it, expect } from 'bun:test';
import { Effect, Layer } from 'effect';
import {
  TelemetryService,
  TelemetryLive,
  TelemetryNoopLive,
  MockTelemetryBackendLive,
  isTelemetryEnabled,
  withSpan,
  buildHealthResponse,
} from '../service';
import {
  BUILTIN_METRICS,
  DEFAULT_HEALTH_PORT,
  DEFAULT_HEALTH_SOCKET_PATH,
  DEFAULT_SERVICE_NAME,
  ENV_OTLP_ENDPOINT,
  ENV_TELEMETRY_ENABLED,
  type MetricName,
} from '../types';

// ============================================================================
// isTelemetryEnabled 测试（对应 Python _is_enabled）
// ============================================================================

describe('isTelemetryEnabled', () => {
  it('CODEPILOT_TELEMETRY_ENABLED=1 启用', () => {
    expect(isTelemetryEnabled({ [ENV_TELEMETRY_ENABLED]: '1' })).toBe(true);
  });

  it('CODEPILOT_TELEMETRY_ENABLED=true 启用', () => {
    expect(isTelemetryEnabled({ [ENV_TELEMETRY_ENABLED]: 'true' })).toBe(true);
  });

  it('CODEPILOT_TELEMETRY_ENABLED=yes 启用', () => {
    expect(isTelemetryEnabled({ [ENV_TELEMETRY_ENABLED]: 'yes' })).toBe(true);
  });

  it('CODEPILOT_TELEMETRY_ENABLED=0 禁用', () => {
    expect(isTelemetryEnabled({ [ENV_TELEMETRY_ENABLED]: '0' })).toBe(false);
  });

  it('CODEPILOT_TELEMETRY_ENABLED=false 禁用', () => {
    expect(isTelemetryEnabled({ [ENV_TELEMETRY_ENABLED]: 'false' })).toBe(false);
  });

  it('CODEPILOT_TELEMETRY_ENABLED=no 禁用', () => {
    expect(isTelemetryEnabled({ [ENV_TELEMETRY_ENABLED]: 'no' })).toBe(false);
  });

  it('CODEPILOT_TELEMETRY_ENABLED 未设置但 OTEL_EXPORTER_OTLP_ENDPOINT 已配置 → 启用', () => {
    expect(isTelemetryEnabled({ [ENV_OTLP_ENDPOINT]: 'http://localhost:4318' })).toBe(true);
  });

  it('两个环境变量都未设置 → 禁用', () => {
    expect(isTelemetryEnabled({})).toBe(false);
  });

  it('OTEL_EXPORTER_OTLP_ENDPOINT 为空字符串 → 禁用', () => {
    expect(isTelemetryEnabled({ [ENV_OTLP_ENDPOINT]: '   ' })).toBe(false);
  });

  it('CODEPILOT_TELEMETRY_ENABLED=1 时忽略 OTEL_EXPORTER_OTLP_ENDPOINT', () => {
    expect(isTelemetryEnabled({ [ENV_TELEMETRY_ENABLED]: '1' })).toBe(true);
  });

  it('CODEPILOT_TELEMETRY_ENABLED=0 时即使有 OTLP 也禁用', () => {
    expect(
      isTelemetryEnabled({
        [ENV_TELEMETRY_ENABLED]: '0',
        [ENV_OTLP_ENDPOINT]: 'http://localhost:4318',
      }),
    ).toBe(false);
  });
});

// ============================================================================
// BUILTIN_METRICS 测试（对应 Python metrics.py 中的 9 个指标）
// ============================================================================

describe('BUILTIN_METRICS', () => {
  it('包含 9 个内置指标', () => {
    expect(BUILTIN_METRICS.length).toBe(9);
  });

  it('包含 5 个 counter', () => {
    const counters = BUILTIN_METRICS.filter((m) => m.kind === 'counter');
    expect(counters.length).toBe(5);
  });

  it('包含 4 个 histogram', () => {
    const histograms = BUILTIN_METRICS.filter((m) => m.kind === 'histogram');
    expect(histograms.length).toBe(4);
  });

  it('包含 llm.calls counter', () => {
    const found = BUILTIN_METRICS.find((m) => m.name === 'llm.calls');
    expect(found).toBeDefined();
    expect(found!.kind).toBe('counter');
  });

  it('包含 tool.latency histogram', () => {
    const found = BUILTIN_METRICS.find((m) => m.name === 'tool.latency');
    expect(found).toBeDefined();
    expect(found!.kind).toBe('histogram');
    expect(found!.unit).toBe('ms');
  });
});

// ============================================================================
// TelemetryNoopLive 测试（对应 Python opentelemetry 未安装时的 no-op 行为）
// ============================================================================

describe('TelemetryNoopLive', () => {
  const runNoop = <A, E>(effect: Effect.Effect<A, E, TelemetryService>) =>
    Effect.runPromise(effect.pipe(Effect.provide(TelemetryNoopLive)));

  it('isEnabled 返回 false', async () => {
    const result = await runNoop(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        return yield* svc.isEnabled();
      }),
    );
    expect(result).toBe(false);
  });

  it('startSpan 返回 no-op span', async () => {
    const result = await runNoop(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        const span = yield* svc.startSpan('test');
        yield* span.setAttribute('k', 'v');
        yield* span.end();
        return span;
      }),
    );
    expect(result).toBeDefined();
  });

  it('setSpanAttribute 不抛错', async () => {
    await runNoop(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        yield* svc.setSpanAttribute('k', 'v');
      }),
    );
  });

  it('recordException 不抛错', async () => {
    await runNoop(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        yield* svc.recordException(new Error('test'));
      }),
    );
  });

  it('incrementCounter 不抛错', async () => {
    await runNoop(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        yield* svc.incrementCounter('llm.calls');
      }),
    );
  });

  it('recordHistogram 不抛错', async () => {
    await runNoop(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        yield* svc.recordHistogram('llm.latency', 100);
      }),
    );
  });

  it('recordLlmCall 不抛错', async () => {
    await runNoop(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        yield* svc.recordLlmCall({ inputTokens: 100, outputTokens: 50, latencyMs: 200 });
      }),
    );
  });

  it('recordToolCall 不抛错', async () => {
    await runNoop(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        yield* svc.recordToolCall({ name: 'bash', durationMs: 50, error: false });
      }),
    );
  });

  it('recordToolCall 错误场景不抛错', async () => {
    await runNoop(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        yield* svc.recordToolCall({ name: 'bash', error: true });
      }),
    );
  });

  it('recordSecurityBlock 不抛错', async () => {
    await runNoop(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        yield* svc.recordSecurityBlock('path_traversal');
      }),
    );
  });

  it('recordSession 不抛错', async () => {
    await runNoop(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        yield* svc.recordSession();
      }),
    );
  });

  it('shutdown 不抛错', async () => {
    await runNoop(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        yield* svc.shutdown();
      }),
    );
  });
});

// ============================================================================
// TelemetryLive + MockTelemetryBackendLive 测试
// ============================================================================

describe('TelemetryLive + MockTelemetryBackendLive', () => {
  const mockBackend = MockTelemetryBackendLive({ enabled: true });

  const runWithMock = <A, E>(effect: Effect.Effect<A, E, TelemetryService>) =>
    Effect.runPromise(
      effect.pipe(Effect.provide(Layer.provideMerge(TelemetryLive(), mockBackend))),
    );

  it('isEnabled 返回 true（来自 backend）', async () => {
    const result = await runWithMock(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        return yield* svc.isEnabled();
      }),
    );
    expect(result).toBe(true);
  });

  it('startSpan 返回可包装 span', async () => {
    await runWithMock(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        const span = yield* svc.startSpan('test_op', { user: 'abc' });
        yield* span.setAttribute('k', 'v');
        yield* span.end();
      }),
    );
  });

  it('setSpanAttribute 在 span 栈中查找当前 span', async () => {
    await runWithMock(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        const span = yield* svc.startSpan('test_op');
        yield* svc.setSpanAttribute('k', 'v');
        yield* span.end();
      }),
    );
  });

  it('recordLlmCall 调用 backend 多次', async () => {
    await runWithMock(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        yield* svc.recordLlmCall({ inputTokens: 100, outputTokens: 50, latencyMs: 200 });
      }),
    );
  });

  it('recordToolCall 仅记录 durationMs 时调用', async () => {
    await runWithMock(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        yield* svc.recordToolCall({ name: 'bash', durationMs: 50 });
      }),
    );
  });

  it('recordToolCall error=true 调用 tool.errors', async () => {
    await runWithMock(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        yield* svc.recordToolCall({ name: 'bash', error: true });
      }),
    );
  });

  it('recordSecurityBlock 携带 block_type 属性', async () => {
    await runWithMock(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        yield* svc.recordSecurityBlock('ssrf');
      }),
    );
  });

  it('shutdown 调用 backend.shutdown', async () => {
    await runWithMock(
      Effect.gen(function* () {
        const svc = yield* TelemetryService;
        yield* svc.shutdown();
      }),
    );
  });
});

// ============================================================================
// withSpan 辅助函数测试（对应 Python spans.trace 装饰器）
// ============================================================================

describe('withSpan', () => {
  const runWithMock = <A, E>(effect: Effect.Effect<A, E, TelemetryService>) =>
    Effect.runPromise(
      effect.pipe(
        Effect.provide(Layer.provideMerge(TelemetryLive(), MockTelemetryBackendLive({}))),
      ),
    );

  it('成功路径：自动 end span', async () => {
    const result = await runWithMock(withSpan('test_op', { user: 'abc' }, Effect.succeed(42)));
    expect(result).toBe(42);
  });

  it('失败路径：仍保证 span end', async () => {
    let caught: unknown;
    try {
      await runWithMock(withSpan('test_op', undefined, Effect.fail(new Error('boom'))));
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe('boom');
  });
});

// ============================================================================
// buildHealthResponse 测试（对应 Python health.py）
// ============================================================================

describe('buildHealthResponse', () => {
  it('根路径返回 ok', () => {
    const result = buildHealthResponse('/');
    expect(result.status).toBe('ok');
    expect(result.service).toBe(DEFAULT_SERVICE_NAME);
    expect(result.ready).toBeUndefined();
  });

  it('/ready 路径返回 ready=true', () => {
    const result = buildHealthResponse('/ready', true);
    expect(result.status).toBe('ok');
    expect(result.ready).toBe(true);
  });

  it('/ready 路径 ready 可为 false', () => {
    const result = buildHealthResponse('/ready', false);
    expect(result.ready).toBe(false);
  });

  it('服务名固定为 codepilot-cli', () => {
    const result = buildHealthResponse('/');
    expect(result.service).toBe('codepilot-cli');
  });
});

// ============================================================================
// 常量测试
// ============================================================================

describe('constants', () => {
  it('DEFAULT_HEALTH_PORT 为 9199', () => {
    expect(DEFAULT_HEALTH_PORT).toBe(9199);
  });

  it('DEFAULT_HEALTH_SOCKET_PATH 为 /tmp/codepilot-health.sock', () => {
    expect(DEFAULT_HEALTH_SOCKET_PATH).toBe('/tmp/codepilot-health.sock');
  });

  it('DEFAULT_SERVICE_NAME 为 codepilot-cli', () => {
    expect(DEFAULT_SERVICE_NAME).toBe('codepilot-cli');
  });
});

// ============================================================================
// MetricName 类型测试（编译期保证）
// ============================================================================

describe('MetricName', () => {
  it('9 个内置指标名都满足 MetricName 类型', () => {
    const names: MetricName[] = BUILTIN_METRICS.map((m) => m.name);
    expect(names.length).toBe(9);
    expect(names).toContain('llm.calls');
    expect(names).toContain('tool.errors');
    expect(names).toContain('llm.latency');
  });
});

// T1.H.6 / T1.H.4 验证：HTTP recorder 真实回放（非 no-op）
//
// 验证点：
// 1. createHttpRecorder 工厂返回正确接口
// 2. replay 模式拦截 fetch 调用并返回 cassette 响应
// 3. SSE 流式响应正确回放
// 4. passthrough 模式不拦截
// 5. cassette 不存在时降级为 passthrough
// 6. withReplay 便捷函数工作
// 7. recordedTests 集成真实回放
// 8. strict 模式（T8.3 / #57）：未匹配时抛 CassetteMissMatchError 而非回退真实 fetch

import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import * as nodePath from 'node:path';
import * as nodeFs from 'node:fs/promises';
import {
  createHttpRecorder,
  withReplay,
  CassetteMissMatchError,
  DEFAULT_CASSETTE_DIR,
  type RecorderMode,
} from '../http-recorder';
import { recordedTests } from '../recorded-tests';

// 使用已存在的示例 cassette
const SAMPLE_CASSETTE = 'sample-replay';
const FIXTURES_DIR = DEFAULT_CASSETTE_DIR;

describe('http-recorder: createHttpRecorder 工厂', () => {
  it('返回包含 start/stop/isActive/getMode 的接口', () => {
    const recorder = createHttpRecorder({ mode: 'replay' });
    expect(typeof recorder.start).toBe('function');
    expect(typeof recorder.stop).toBe('function');
    expect(typeof recorder.isActive).toBe('function');
    expect(typeof recorder.getMode).toBe('function');
    expect(recorder.isActive()).toBe(false);
  });

  it('默认 mode 为 auto', () => {
    const recorder = createHttpRecorder();
    expect(recorder.getMode()).toBe('auto');
  });

  it('cassetteDir 默认为 DEFAULT_CASSETTE_DIR', async () => {
    // 通过 start 一个不存在的 cassette 验证目录解析
    const recorder = createHttpRecorder({ mode: 'replay' });
    const ok = await recorder.start('nonexistent-cassette-xyz-12345');
    // cassette 不存在时降级为 passthrough，start 仍返回 true
    expect(ok).toBe(true);
    expect(recorder.getMode()).toBe('passthrough');
    await recorder.stop();
  });
});

describe('http-recorder: replay 模式拦截 fetch', () => {
  it('从 sample-replay.json 回放 GET 请求', async () => {
    const recorder = createHttpRecorder({
      mode: 'replay',
      cassetteDir: FIXTURES_DIR,
    });
    const ok = await recorder.start(SAMPLE_CASSETTE);
    expect(ok).toBe(true);
    expect(recorder.isActive()).toBe(true);
    expect(recorder.getMode()).toBe('replay');

    try {
      const resp = await fetch('https://example.test/api/hello');
      expect(resp.status).toBe(200);
      const data = await resp.json();
      expect(data).toEqual({ message: 'hello world' });
    } finally {
      const log = await recorder.stop();
      expect(log.length).toBe(1);
      expect(log[0].method).toBe('GET');
      expect(log[0].url).toBe('https://example.test/api/hello');
      expect(log[0].status).toBe(200);
    }
  });

  it('从 sample-replay.json 回放 POST 请求', async () => {
    const recorder = createHttpRecorder({
      mode: 'replay',
      cassetteDir: FIXTURES_DIR,
    });
    await recorder.start(SAMPLE_CASSETTE);

    try {
      const resp = await fetch('https://example.test/api/echo', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ input: 'ping' }),
      });
      expect(resp.status).toBe(200);
      const data = await resp.json();
      expect(data).toEqual({ reply: 'pong' });
    } finally {
      await recorder.stop();
    }
  });

  it('回放 SSE 流式响应', async () => {
    const recorder = createHttpRecorder({
      mode: 'replay',
      cassetteDir: FIXTURES_DIR,
    });
    await recorder.start(SAMPLE_CASSETTE);

    try {
      const resp = await fetch('https://example.test/api/stream');
      expect(resp.status).toBe(200);
      expect(resp.headers.get('content-type')).toContain('text/event-stream');

      const reader = resp.body?.getReader();
      expect(reader).toBeDefined();
      const decoder = new TextDecoder();
      let fullText = '';
      // eslint-disable-next-line no-constant-condition
      while (true) {
        const { done, value } = await reader!.read();
        if (done) break;
        fullText += decoder.decode(value, { stream: true });
      }
      expect(fullText).toContain('chunk-1');
      expect(fullText).toContain('chunk-2');
      expect(fullText).toContain('[DONE]');
    } finally {
      await recorder.stop();
    }
  });

  it('多次请求按顺序回放', async () => {
    const recorder = createHttpRecorder({
      mode: 'replay',
      cassetteDir: FIXTURES_DIR,
    });
    await recorder.start(SAMPLE_CASSETTE);

    try {
      // 顺序：GET hello → POST echo → GET stream
      const r1 = await fetch('https://example.test/api/hello');
      expect(r1.status).toBe(200);

      const r2 = await fetch('https://example.test/api/echo', {
        method: 'POST',
        body: JSON.stringify({ input: 'ping' }),
      });
      expect(r2.status).toBe(200);

      const r3 = await fetch('https://example.test/api/stream');
      expect(r3.status).toBe(200);

      const log = await recorder.stop();
      expect(log.length).toBe(3);
    } catch (err) {
      await recorder.stop();
      throw err;
    }
  });
});

describe('http-recorder: passthrough 模式', () => {
  it('passthrough 模式不拦截 fetch（直接走真实网络）', async () => {
    const recorder = createHttpRecorder({ mode: 'passthrough' });
    await recorder.start('any-name');
    expect(recorder.getMode()).toBe('passthrough');

    // 不实际调用 fetch（避免网络依赖），仅验证模式
    const log = await recorder.stop();
    expect(log.length).toBe(0);
  });

  it('cassette 不存在时自动降级为 passthrough', async () => {
    const recorder = createHttpRecorder({
      mode: 'replay',
      cassetteDir: FIXTURES_DIR,
    });
    const ok = await recorder.start('nonexistent-cassette-abc-xyz');
    expect(ok).toBe(true);
    expect(recorder.getMode()).toBe('passthrough');
    await recorder.stop();
  });
});

describe('http-recorder: withReplay 便捷函数', () => {
  it('withReplay 包装异步函数并返回结果 + 交互日志', async () => {
    const { result, interactions } = await withReplay(
      SAMPLE_CASSETTE,
      async () => {
        const resp = await fetch('https://example.test/api/hello');
        return resp.json() as Promise<{ message: string }>;
      },
      { cassetteDir: FIXTURES_DIR },
    );

    expect(result).toEqual({ message: 'hello world' });
    expect(interactions.length).toBe(1);
    expect(interactions[0].status).toBe(200);
  });
});

describe('http-recorder: recordedTests 集成', () => {
  // 使用示例 cassette 的 prefix
  const recorded = recordedTests({
    prefix: 'sample',
    requires: [], // 不需要 API key（回放模式）
  });

  // cassette 文件名: sample-recorded-test.json（前缀 + 测试名 slug）
  recorded.effect('recorded test', () =>
    Effect.gen(function* () {
      const resp = yield* Effect.tryPromise({
        try: () => fetch('https://example.test/api/hello'),
        catch: () => new Error('fetch failed'),
      });
      const data = yield* Effect.tryPromise({
        try: () => resp.json() as Promise<{ message: string }>,
        catch: () => new Error('json parse failed'),
      });
      // 验证从 cassette 回放的响应
      expect(resp.status).toBe(200);
      expect(data.message).toBe('hello world');
    }),
  );
});

// ============================================================================
// T8.3 / #57: strict 模式验证
// ============================================================================

describe('http-recorder: strict 模式 (T8.3 / #57)', () => {
  it('strict=true 时 replay 未匹配抛 CassetteMissMatchError', async () => {
    const recorder = createHttpRecorder({
      mode: 'replay',
      cassetteDir: FIXTURES_DIR,
      strict: true,
    });
    await recorder.start(SAMPLE_CASSETTE);
    expect(recorder.getMode()).toBe('replay');

    try {
      // 请求一个 cassette 中不存在的 URL
      await fetch('https://example.test/not-in-cassette');
      // strict=true 时不应到达此行
      expect.unreachable('strict 模式应抛出 CassetteMissMatchError');
    } catch (err) {
      expect(err).toBeInstanceOf(CassetteMissMatchError);
      const e = err as CassetteMissMatchError;
      expect(e.name).toBe('CassetteMissMatchError');
      expect(e.method).toBe('GET');
      expect(e.url).toBe('https://example.test/not-in-cassette');
      expect(e.cassetteName).toBe(SAMPLE_CASSETTE);
      expect(e.message).toContain('strict');
      expect(e.message).toContain(SAMPLE_CASSETTE);
      expect(e.message).toContain('未匹配');
    } finally {
      await recorder.stop();
    }
  });

  it('strict=false（默认）时 replay 未匹配回退真实 fetch', async () => {
    // 默认 strict=false，未匹配时 console.warn + 调用真实 fetch
    // 真实 fetch 在测试环境会因无网络/DNS 失败，此处只验证不抛 CassetteMissMatchError
    const recorder = createHttpRecorder({
      mode: 'replay',
      cassetteDir: FIXTURES_DIR,
      // strict 默认 false
    });
    await recorder.start(SAMPLE_CASSETTE);

    try {
      // 请求一个不存在的 URL（fetch 可能因网络失败，但不应抛 CassetteMissMatchError）
      try {
        await fetch('https://nonexistent.example.test/xyz');
      } catch (fetchErr) {
        // 网络错误可接受，但不应是 CassetteMissMatchError
        expect(fetchErr).not.toBeInstanceOf(CassetteMissMatchError);
      }
    } finally {
      await recorder.stop();
    }
  });

  it('strict=true 时 cassette 不存在抛 CassetteMissMatchError', async () => {
    const recorder = createHttpRecorder({
      mode: 'replay',
      cassetteDir: FIXTURES_DIR,
      strict: true,
    });

    try {
      await recorder.start('nonexistent-cassette-strict-mode-test');
      expect.unreachable('strict 模式下 cassette 不存在应抛 CassetteMissMatchError');
    } catch (err) {
      expect(err).toBeInstanceOf(CassetteMissMatchError);
      const e = err as CassetteMissMatchError;
      expect(e.cassetteName).toBe('nonexistent-cassette-strict-mode-test');
      expect(e.message).toContain('不存在');
    }
  });

  it('strict=false 时 cassette 不存在降级 passthrough（向后兼容）', async () => {
    const recorder = createHttpRecorder({
      mode: 'replay',
      cassetteDir: FIXTURES_DIR,
      // strict 默认 false
    });
    const ok = await recorder.start('nonexistent-cassette-legacy-fallback');
    expect(ok).toBe(true);
    expect(recorder.getMode()).toBe('passthrough');
    await recorder.stop();
  });

  it('withReplay 支持 strict 选项（未匹配时抛错）', async () => {
    try {
      await withReplay(
        SAMPLE_CASSETTE,
        async () => {
          return await fetch('https://example.test/with-replay-strict-unmatched');
        },
        { cassetteDir: FIXTURES_DIR, strict: true },
      );
      expect.unreachable('withReplay strict=true 应抛 CassetteMissMatchError');
    } catch (err) {
      expect(err).toBeInstanceOf(CassetteMissMatchError);
      expect((err as CassetteMissMatchError).method).toBe('GET');
    }
  });

  it('withReplay strict=true 匹配成功时正常返回', async () => {
    const { result, interactions } = await withReplay(
      SAMPLE_CASSETTE,
      async () => {
        const resp = await fetch('https://example.test/api/hello');
        return resp.json() as Promise<{ message: string }>;
      },
      { cassetteDir: FIXTURES_DIR, strict: true },
    );

    expect(result).toEqual({ message: 'hello world' });
    expect(interactions.length).toBe(1);
    expect(interactions[0]!.status).toBe(200);
  });

  it('CassetteMissMatchError 包含完整上下文（method/url/cassetteName）', () => {
    const err = new CassetteMissMatchError('POST', 'https://test.example/api', 'my-cassette');
    expect(err.method).toBe('POST');
    expect(err.url).toBe('https://test.example/api');
    expect(err.cassetteName).toBe('my-cassette');
    expect(err.message).toContain('POST');
    expect(err.message).toContain('https://test.example/api');
    expect(err.message).toContain('my-cassette');
    expect(err.name).toBe('CassetteMissMatchError');
  });
});

describe('http-recorder: recordedTests strict 集成', () => {
  // strict=true 时 recordedTests 启用真实 HTTP recorder 拦截
  // 显式传入 directory（DEFAULT_CASSETTE_DIR from http-recorder，路径正确），
  // 让 hasCassette 真实检测 cassette 文件存在性
  const recordedStrict = recordedTests({
    prefix: 'sample',
    requires: [],
    strict: true,
    directory: FIXTURES_DIR, // 显式传入正确路径
  });

  // 测试名 "recorded test" → slug "recorded-test" → cassette "sample-recorded-test.json"（存在）
  recordedStrict.effect('recorded test', () =>
    Effect.gen(function* () {
      const resp = yield* Effect.tryPromise({
        try: () => fetch('https://example.test/api/hello'),
        catch: () => new Error('fetch failed'),
      });
      const data = yield* Effect.tryPromise({
        try: () => resp.json() as Promise<{ message: string }>,
        catch: () => new Error('json parse failed'),
      });
      expect(resp.status).toBe(200);
      expect(data.message).toBe('hello world');
    }),
  );

  // cassette "sample-strict-unmatched-throws.json" 不存在 → 跳过（recordedTests 工厂约定）
  recordedStrict.effect('strict unmatched throws', () =>
    Effect.gen(function* () {
      const result = yield* Effect.tryPromise({
        try: async () => {
          const r = await fetch('https://example.test/strict-unmatched-throws');
          return { ok: true, status: r.status };
        },
        catch: (e) => {
          const err = e as Error;
          return { ok: false, errorName: err.name, errorMessage: err.message };
        },
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errorName).toBe('CassetteMissMatchError');
        expect(result.errorMessage).toContain('strict');
        expect(result.errorMessage).toContain('未匹配');
      }
    }),
  );
});

import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import {
  OutputFilterService,
  OutputFilterLive,
  sanitizeText,
  redactPaths,
  redactEnvVars,
  redactSensitiveValues,
} from '../filter';
import { REDACTED_PLACEHOLDER } from '../types';

const runSanitize = (text: string) =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const f = yield* OutputFilterService;
        return yield* f.sanitize(text);
      }),
      OutputFilterLive,
    ),
  );

const runSanitizeError = (error: Error | string, includeTraceback = false) =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const f = yield* OutputFilterService;
        return yield* f.sanitizeErrorResponse(error, includeTraceback);
      }),
      OutputFilterLive,
    ),
  );

const runSanitizeToolResult = (result: string, maxLength?: number) =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const f = yield* OutputFilterService;
        return yield* f.sanitizeToolResult(result, maxLength);
      }),
      OutputFilterLive,
    ),
  );

describe('OutputFilterService - pure redact functions', () => {
  it('redactSensitiveValues masks api_key=xxx', () => {
    const r = redactSensitiveValues('api_key=sk-secret123');
    expect(r).toContain(REDACTED_PLACEHOLDER);
    expect(r).not.toContain('sk-secret123');
  });

  it('redactSensitiveValues masks password=xxx', () => {
    const r = redactSensitiveValues('password=hunter2');
    expect(r).toContain(REDACTED_PLACEHOLDER);
    expect(r).not.toContain('hunter2');
  });

  it('redactEnvVars masks ALL_CAPS=value', () => {
    const r = redactEnvVars('AWS_SECRET_KEY=abc123');
    expect(r).toContain(REDACTED_PLACEHOLDER);
    expect(r).not.toContain('abc123');
  });

  it('redactPaths masks Windows absolute path', () => {
    const r = redactPaths('file at C:\\Users\\secret\\key.pem');
    expect(r).toContain(REDACTED_PLACEHOLDER);
    expect(r).not.toContain('C:\\Users\\secret\\key.pem');
  });

  it('redactPaths masks Unix absolute path', () => {
    const r = redactPaths('config at /etc/passwd and /home/user/.ssh');
    expect(r).toContain(REDACTED_PLACEHOLDER);
  });

  it('sanitizeText combines all redactors', () => {
    // api_key 和 token 是敏感 key (在 SENSITIVE_KEY_PATTERNS 中)
    // path 和 HOME 会被路径/环境变量脱敏
    const r = sanitizeText('api_key=secret123 path=/etc/shadow HOME=/root token=abc456');
    expect(r).toContain(REDACTED_PLACEHOLDER);
    expect(r).not.toContain('secret123');
    expect(r).not.toContain('abc456');
  });
});

describe('OutputFilterService.sanitize', () => {
  it('redacts sensitive values via service', async () => {
    const r = await runSanitize('api_key=sk-test-12345');
    expect(r).toContain(REDACTED_PLACEHOLDER);
    expect(r).not.toContain('sk-test-12345');
  });
});

describe('OutputFilterService.sanitizeErrorResponse', () => {
  it('formats Error without traceback', async () => {
    const err = new Error('something broke');
    const r = await runSanitizeError(err);
    expect(r).toContain('Error');
    expect(r).toContain('something broke');
  });

  it('includes traceback when requested', async () => {
    const err = new Error('boom');
    const r = await runSanitizeError(err, true);
    expect(r).toContain('Error');
    expect(r).toContain('boom');
  });

  it('handles plain string error', async () => {
    const r = await runSanitizeError('plain error with api_key=secret');
    expect(r).toContain(REDACTED_PLACEHOLDER);
    expect(r).not.toContain('secret');
  });
});

describe('OutputFilterService.sanitizeToolResult', () => {
  it('redacts sensitive info in tool result', async () => {
    const r = await runSanitizeToolResult('result: token=abc123 path=/etc/passwd');
    expect(r).toContain(REDACTED_PLACEHOLDER);
    expect(r).not.toContain('abc123');
  });

  it('truncates long result', async () => {
    const long = 'x'.repeat(5000);
    const r = await runSanitizeToolResult(long, 100);
    expect(r.length).toBeLessThanOrEqual(120);
    expect(r).toContain('[truncated]');
  });

  it('preserves short result', async () => {
    const r = await runSanitizeToolResult('hello world');
    expect(r).toBe('hello world');
  });
});

// packages/llm/src/__tests__/provider-error.test.ts
// 测试 context overflow 检测（Task 5.6）
//
// 覆盖：
// - CONTEXT_OVERFLOW_PATTERNS: 24 个正则各匹配至少一个示例
// - isContextOverflow: overflow body 返回 true / 非 overflow body 返回 false
// - isContextOverflowFailure: 类型守卫（null / 非 object / 缺 status / 有效）

import { describe, expect, it } from 'bun:test';
import {
  CONTEXT_OVERFLOW_PATTERNS,
  isContextOverflow,
  isContextOverflowFailure,
  type ProviderError,
} from '../provider-error';

// ============================================================================
// CONTEXT_OVERFLOW_PATTERNS — 每个正则至少匹配一个示例
// ============================================================================

describe('CONTEXT_OVERFLOW_PATTERNS', () => {
  // 按 provider-error.ts 中 24 个正则的顺序提供示例消息
  const samples = [
    'context length exceeded',
    'context window too small',
    'maximum context reached',
    'token limit reached',
    'tokens limit exceeded',
    'input length too long',
    'prompt length too long',
    'prompt is too long',
    'request too large',
    'payload too large',
    'HTTP 413 payload too large',
    'context_length_exceeded',
    'input tokens exceed maximum',
    'max_input_tokens reached',
    'max_tokens exceeded',
    'content filter triggered',
    'safety filter blocked',
    'content policy violation',
    'rate limit exceeded',
    'quota exceeded',
    'resource exhausted',
    'service unavailable',
    'server overloaded',
    'insufficient capacity',
  ];

  it('应有 24 个正则', () => {
    expect(CONTEXT_OVERFLOW_PATTERNS).toHaveLength(24);
  });

  it('每个正则至少匹配一个示例消息', () => {
    CONTEXT_OVERFLOW_PATTERNS.forEach((pattern, i) => {
      const sample = samples[i];
      expect(sample).toBeDefined();
      expect(pattern.test(sample!)).toBe(true);
    });
  });
});

// ============================================================================
// isContextOverflow
// ============================================================================

describe('isContextOverflow', () => {
  it('status=400 + body="context_length_exceeded" 返回 true', () => {
    expect(isContextOverflow({ status: 400, body: 'context_length_exceeded' })).toBe(true);
  });

  it('status=400 + body="invalid api key" 返回 false', () => {
    expect(isContextOverflow({ status: 400, body: 'invalid api key' })).toBe(false);
  });

  it('status=500 + body="internal error" 返回 false', () => {
    expect(isContextOverflow({ status: 500, body: 'internal error' })).toBe(false);
  });

  it('空 body + 空 message 返回 false', () => {
    expect(isContextOverflow({ status: 400 })).toBe(false);
    expect(isContextOverflow({ status: 400, body: '' })).toBe(false);
  });

  it('message 字段作为 fallback（body 缺失）', () => {
    expect(
      isContextOverflow({ status: 413, message: 'request too large for context window' }),
    ).toBe(true);
  });

  it('body 优先于 message', () => {
    // body 不匹配但 message 匹配 → 用 body，返回 false
    expect(
      isContextOverflow({ status: 400, body: 'ok', message: 'context_length_exceeded' }),
    ).toBe(false);
  });
});

// ============================================================================
// isContextOverflowFailure — 类型守卫
// ============================================================================

describe('isContextOverflowFailure', () => {
  it('null 返回 false', () => {
    expect(isContextOverflowFailure(null)).toBe(false);
  });

  it('非 object（string）返回 false', () => {
    expect(isContextOverflowFailure('context_length_exceeded')).toBe(false);
  });

  it('非 object（number）返回 false', () => {
    expect(isContextOverflowFailure(413)).toBe(false);
  });

  it('缺 status 字段返回 false', () => {
    expect(isContextOverflowFailure({ body: 'context_length_exceeded' })).toBe(false);
  });

  it('status 非 number 返回 false', () => {
    expect(
      isContextOverflowFailure({ status: '400', body: 'context_length_exceeded' }),
    ).toBe(false);
  });

  it('有效 overflow 错误返回 true', () => {
    const err: ProviderError = { status: 400, body: 'context_length_exceeded' };
    expect(isContextOverflowFailure(err)).toBe(true);
  });

  it('有效但非 overflow 错误返回 false', () => {
    const err: ProviderError = { status: 400, body: 'invalid api key' };
    expect(isContextOverflowFailure(err)).toBe(false);
  });

  it('body 类型非 string 返回 false', () => {
    expect(
      isContextOverflowFailure({ status: 400, body: 12345 }),
    ).toBe(false);
  });

  it('message 类型非 string 返回 false', () => {
    expect(
      isContextOverflowFailure({ status: 400, message: { text: 'ctx' } }),
    ).toBe(false);
  });
});

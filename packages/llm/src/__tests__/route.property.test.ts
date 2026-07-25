// route.property.test.ts — P2-B-3 LLM Route property-based 测试（fast-check）
//
// 两类属性：
// 1. Route 4-axis 组合：任意合法 (protocol, endpoint, auth, framing, streamFormat) 组合
//    均能构建出有效 Route，并能产出有效 HTTP 请求要素（URL / headers / body / framing）
// 2. parseStreamChunk 幂等性：两个全新 protocol 实例解析同一 chunk 结果完全一致
//    （工厂模式保证每条 Route 拿到独立实例，per-instance 状态从空开始）

import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import fc from 'fast-check';
import {
  bearerAuth,
  xApiKeyAuth,
  apiKeyAuth,
  customHeaderAuth,
  noAuth,
  makeEndpoint,
  makeRoute,
  openaiFraming,
  anthropicFraming,
  geminiFraming,
  type ProtocolType,
} from '../route';
import {
  makeOpenAIChatProtocol,
  makeOpenAICompatibleChatProtocol,
  makeAnthropicMessagesProtocol,
  makeOpenAIResponsesProtocol,
  makeGeminiProtocol,
} from '../route/protocols';
import type { LLMRequest } from '../types';

// ============================================================================
// 辅助：protocol 工厂表
// ============================================================================

const PROTOCOL_FACTORIES: Readonly<Record<ProtocolType, () => ReturnType<typeof makeOpenAIChatProtocol>>> = {
  'openai-chat': makeOpenAIChatProtocol,
  'openai-responses': makeOpenAIResponsesProtocol,
  'anthropic-messages': makeAnthropicMessagesProtocol,
  gemini: makeGeminiProtocol,
  'openai-compatible-chat': makeOpenAICompatibleChatProtocol,
};

const ALL_PROTOCOLS: ReadonlyArray<ProtocolType> = [
  'openai-chat',
  'openai-responses',
  'anthropic-messages',
  'gemini',
  'openai-compatible-chat',
];

/** 根据 protocol 族选择匹配的 framing（保证组合语义合法）。 */
function framingFor(protocol: ProtocolType) {
  if (protocol === 'anthropic-messages') return anthropicFraming;
  if (protocol === 'gemini') return geminiFraming;
  return openaiFraming;
}

/** 根据 protocol 族选择匹配的 auth（保证组合语义合法）。 */
function authFor(protocol: ProtocolType, apiKey: string) {
  if (protocol === 'anthropic-messages') return xApiKeyAuth(apiKey);
  if (protocol === 'gemini') return apiKeyAuth(apiKey);
  if (apiKey === '') return noAuth();
  return bearerAuth(apiKey);
}

/** 构造最小合法 LLMRequest（供 formatRequest 测试）。 */
function makeLLMRequest(): LLMRequest {
  return {
    model: { provider: 'test', model: 'test-model' },
    messages: [{ role: 'user', content: 'hello' }],
    systemPrompt: 'system',
    tools: [],
    stream: false,
    temperature: 0.7,
  };
}
// ============================================================================
// Property 1: Route 4-axis 组合 — 任意合法组合均能构建有效 HTTP 请求
// ============================================================================

describe('P2-B-3: Route 4-axis property tests', () => {
  it('任意合法 (protocol, endpoint, auth, framing, streamFormat) 组合均能构建有效 Route', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ALL_PROTOCOLS),
        fc.constantFrom(
          'https://api.openai.com',
          'https://api.anthropic.com',
          'https://generativelanguage.googleapis.com',
          'http://localhost:11434',
          'https://custom.api.example.com',
        ),
        fc.constantFrom('sk-test-key', 'anthropic-key', 'google-key', 'azure-key', ''),
        fc.constantFrom<'sse' | 'ndjson'>('sse', 'ndjson'),
        (protocol, baseUrl, apiKey, streamFormat) => {
          const framing = framingFor(protocol);
          const auth = authFor(protocol, apiKey);
          const endpoint = makeEndpoint({ baseUrl });

          // makeRoute 必须成功（Effect.runSync 不抛异常）
          const route = Effect.runSync(
            makeRoute({ protocol, endpoint, auth, framing, streamFormat }),
          );

          // Route 四轴 + streamFormat 全部就位
          expect(route.protocol).toBeDefined();
          expect(route.endpoint).toBeDefined();
          expect(route.auth).toBeDefined();
          expect(route.framing).toBeDefined();
          expect(route.streamFormat).toBe(streamFormat);

          // protocol.type 与传入一致
          expect(route.protocol.type).toBe(protocol);

          // endpoint.resolve 必须产出合法 URL
          const url = route.endpoint.resolve(protocol, 'test-model');
          expect(url).toMatch(/^https?:\/\//);
          expect(() => new URL(url)).not.toThrow();

          // auth.apply 必须成功并返回 headers 对象
          const headers = Effect.runSync(
            route.auth.apply({ 'Content-Type': 'application/json' }),
          );
          expect(typeof headers).toBe('object');
          expect(headers).not.toBeNull();

          // protocol.formatRequest 必须返回 JSON 可序列化值
          const body = route.protocol.formatRequest(makeLLMRequest());
          expect(() => JSON.stringify(body)).not.toThrow();

          // framing 方法必须返回定义值
          expect(route.framing.wrapSystemPrompt('system')).toBeDefined();
          expect(route.framing.wrapUserMessage('user')).toBeDefined();
          expect(route.framing.wrapAssistantMessage('assistant')).toBeDefined();
        },
      ),
      { numRuns: 100 },
    );
  });

  it('endpoint.resolve 始终返回以 baseUrl 开头的合法 URL（无路径逃逸）', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ALL_PROTOCOLS),
        fc.stringMatching(/^[a-z0-9-]+$/).map((s) => `https://${s}.example.com`),
        fc.string({ maxLength: 20 }).map((s) => s.replace(/[^a-zA-Z0-9-]/g, 'x') || 'model'),
        (protocol, baseUrl, model) => {
          const endpoint = makeEndpoint({ baseUrl });
          const url = endpoint.resolve(protocol, model);
          const parsed = new URL(url);
          // hostname 必须以 baseUrl 的 host 为前缀
          expect(parsed.hostname).toBe(new URL(baseUrl).hostname);
          // 必须有 pathname
          expect(parsed.pathname.length).toBeGreaterThan(0);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('所有 protocol 工厂均支持 streaming + toolCalls + images 能力声明', () => {
    fc.assert(
      fc.property(fc.constantFrom(...ALL_PROTOCOLS), (protocol) => {
        const p = PROTOCOL_FACTORIES[protocol]();
        expect(typeof p.supportsStreaming).toBe('boolean');
        expect(typeof p.supportsToolCalls).toBe('boolean');
        expect(typeof p.supportsImages).toBe('boolean');
        expect(typeof p.formatRequest).toBe('function');
        expect(typeof p.parseStreamChunk).toBe('function');
        expect(typeof p.parseToolCall).toBe('function');
      }),
    );
  });
});
// ============================================================================
// Property 2: parseStreamChunk 幂等性 — 两个全新实例解析同一 chunk 结果一致
// ----------------------------------------------------------------------------
// 工厂模式：每次 make*Protocol() 返回新实例，per-instance pending 状态从空开始。
// 因此两个全新实例对同一 chunk 的解析结果必须完全一致（深相等）。
// ============================================================================

describe('P2-B-3: parseStreamChunk 幂等性', () => {
  // OpenAI 风格 chunk 生成器（openai-chat / openai-compatible-chat 共用）
  const openaiChunkArb = fc.record({
    choices: fc.array(
      fc.record({
        delta: fc.record({
          content: fc.option(fc.string({ maxLength: 50 })),
          reasoning_content: fc.option(fc.string({ maxLength: 30 })),
          tool_calls: fc.option(
            fc.array(
              fc.record({
                index: fc.option(fc.nat()),
                id: fc.option(fc.string({ maxLength: 20 })),
                function: fc.record({
                  name: fc.option(fc.string({ maxLength: 20 })),
                  arguments: fc.option(fc.string({ maxLength: 40 })),
                }),
              }),
            ),
          ),
        }),
        finish_reason: fc.option(fc.constantFrom('stop', 'length', 'tool_calls', 'content_filter')),
        message: fc.option(
          fc.record({
            content: fc.option(fc.string({ maxLength: 50 })),
          }),
        ),
      }),
      { maxLength: 2 },
    ),
    usage: fc.option(
      fc.record({
        prompt_tokens: fc.nat(),
        completion_tokens: fc.nat(),
      }),
    ),
  });

  it('openai-chat：两个全新实例解析同一 chunk 结果深相等', () => {
    fc.assert(
      fc.property(openaiChunkArb, (chunk) => {
        const r1 = makeOpenAIChatProtocol().parseStreamChunk(chunk);
        const r2 = makeOpenAIChatProtocol().parseStreamChunk(chunk);
        expect(r1).toEqual(r2);
      }),
      { numRuns: 200 },
    );
  });

  it('openai-compatible-chat：两个全新实例解析同一 chunk 结果深相等', () => {
    fc.assert(
      fc.property(openaiChunkArb, (chunk) => {
        const r1 = makeOpenAICompatibleChatProtocol().parseStreamChunk(chunk);
        const r2 = makeOpenAICompatibleChatProtocol().parseStreamChunk(chunk);
        expect(r1).toEqual(r2);
      }),
      { numRuns: 200 },
    );
  });

  it('任意 protocol：两个全新实例解析同一任意对象结果深相等', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ALL_PROTOCOLS),
        fc.jsonValue(),
        (protocol, chunk) => {
          const factory = PROTOCOL_FACTORIES[protocol];
          let r1: unknown;
          let r2: unknown;
          let threw1 = false;
          let threw2 = false;
          try {
            r1 = factory().parseStreamChunk(chunk);
          } catch {
            threw1 = true;
          }
          try {
            r2 = factory().parseStreamChunk(chunk);
          } catch {
            threw2 = true;
          }
          // 两实例要么都抛错，要么返回深相等值
          expect(threw1).toBe(threw2);
          if (!threw1) {
            expect(r1).toEqual(r2);
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it('parseStreamChunk 契约：要么抛错，要么返回数组（绝不返回非数组值）', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ALL_PROTOCOLS),
        fc.oneof(fc.constant(null), fc.constant(undefined), fc.integer(), fc.string(), fc.jsonValue()),
        (protocol, chunk) => {
          const factory = PROTOCOL_FACTORIES[protocol];
          let result: unknown;
          try {
            result = factory().parseStreamChunk(chunk);
          } catch {
            // throw is a legal behavior for invalid input
            return;
          }
          expect(Array.isArray(result)).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });
});
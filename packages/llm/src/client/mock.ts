// packages/llm/src/client/mock.ts
// Mock LLMClient — 无 HTTP 调用的测试用 Client（Task P2-1c）
//
// 直接返回预设的 LLMResponse / LLMStreamPart 流，绕过 Route + fetch 路径。
// 供 V2 单测与集成测试使用，替代 V1 mock.ts 的 makeMockLive。
//
// 与 V1 mock.ts 的关系：
// - V1 makeMockLive 返回 Layer<LLMProvider>（V1 Provider 接口）
// - V2 makeMockClient 返回 LLMClient（V2 Client 接口）
// - 两者共用 MockResponse 类型与配置解析逻辑（resolveMockResponse），
//   此处为 V2 路径的独立实现，避免 V1/V2 循环依赖。
//
// 设计决策：
// Mock 不走 Route 路径（不构造 Protocol/Endpoint/Auth/Framing），
// 因为 mock 的本质是"不做真正的 HTTP 调用"，与 Route 四轴无关。
// makeMockClient 直接实现 LLMClient 接口，返回 Effect/Stream 预设值。

import { Effect, Stream } from 'effect';
import type { LLMClient } from './client';
import type { LLMRequest, LLMResponse, LLMStreamPart } from './types';
import { LLMError } from './service';

// ============================================================================
// MockResponse — 与 V1 mock.ts 共用类型
// ============================================================================

export interface MockResponse {
  readonly text?: string;
  readonly withUsage?: boolean;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly stopReason?: string;
  readonly toolCalls?: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly arguments: Record<string, unknown>;
  }>;
}

export const DEFAULT_MOCK_RESPONSE: MockResponse = {
  text: 'Hello from mock provider',
  withUsage: true,
  inputTokens: 10,
  outputTokens: 20,
  stopReason: 'stop',
};

// ============================================================================
// resolveMockResponse — 从 baseUrl query params + env 推导 MockResponse
// ============================================================================

export function parseMockBaseUrl(baseUrl: string): Partial<MockResponse> {
  const out: { -readonly [K in keyof MockResponse]?: MockResponse[K] } = {};
  if (!baseUrl || typeof baseUrl !== 'string') return out;
  if (!baseUrl.startsWith('mock:')) return out;

  const qIdx = baseUrl.indexOf('?');
  if (qIdx === -1) return out;
  const query = baseUrl.slice(qIdx + 1);
  if (!query) return out;

  const params = new URLSearchParams(query);

  const text = params.get('text');
  if (text !== null) out.text = text;

  const withUsageRaw = params.get('withUsage');
  if (withUsageRaw !== null) out.withUsage = withUsageRaw === 'true' || withUsageRaw === '1';

  const inputTokensRaw = params.get('inputTokens');
  if (inputTokensRaw !== null) {
    const n = Number(inputTokensRaw);
    if (Number.isFinite(n) && n >= 0) out.inputTokens = n;
  }

  const outputTokensRaw = params.get('outputTokens');
  if (outputTokensRaw !== null) {
    const n = Number(outputTokensRaw);
    if (Number.isFinite(n) && n >= 0) out.outputTokens = n;
  }

  const stopReason = params.get('stopReason');
  if (stopReason !== null) out.stopReason = stopReason;

  const toolCallsRaw = params.get('toolCalls');
  if (toolCallsRaw !== null) {
    try {
      const parsed = JSON.parse(toolCallsRaw);
      if (Array.isArray(parsed)) {
        out.toolCalls = parsed.filter(
          (it): it is { id: string; name: string; arguments: Record<string, unknown> } =>
            it !== null &&
            typeof it === 'object' &&
            typeof (it as { id?: unknown }).id === 'string' &&
            typeof (it as { name?: unknown }).name === 'string' &&
            (it as { arguments?: unknown }).arguments !== undefined &&
            typeof (it as { arguments?: unknown }).arguments === 'object',
        );
      }
    } catch {
      // 忽略解析失败
    }
  }

  return out;
}

export function readMockEnv(env: NodeJS.ProcessEnv = process.env): Partial<MockResponse> {
  const out: { -readonly [K in keyof MockResponse]?: MockResponse[K] } = {};

  const text = env.CODEPILOT_MOCK_TEXT;
  if (text !== undefined && text !== '') out.text = text;

  const withUsageRaw = env.CODEPILOT_MOCK_WITH_USAGE;
  if (withUsageRaw !== undefined && withUsageRaw !== '') {
    out.withUsage = withUsageRaw === 'true' || withUsageRaw === '1';
  }

  const inputTokensRaw = env.CODEPILOT_MOCK_INPUT_TOKENS;
  if (inputTokensRaw !== undefined && inputTokensRaw !== '') {
    const n = Number(inputTokensRaw);
    if (Number.isFinite(n) && n >= 0) out.inputTokens = n;
  }

  const outputTokensRaw = env.CODEPILOT_MOCK_OUTPUT_TOKENS;
  if (outputTokensRaw !== undefined && outputTokensRaw !== '') {
    const n = Number(outputTokensRaw);
    if (Number.isFinite(n) && n >= 0) out.outputTokens = n;
  }

  const stopReason = env.CODEPILOT_MOCK_STOP_REASON;
  if (stopReason !== undefined && stopReason !== '') out.stopReason = stopReason;

  const toolCallsRaw = env.CODEPILOT_MOCK_TOOL_CALLS;
  if (toolCallsRaw !== undefined && toolCallsRaw !== '') {
    try {
      const parsed = JSON.parse(toolCallsRaw);
      if (Array.isArray(parsed)) {
        out.toolCalls = parsed.filter(
          (it): it is { id: string; name: string; arguments: Record<string, unknown> } =>
            it !== null &&
            typeof it === 'object' &&
            typeof (it as { id?: unknown }).id === 'string' &&
            typeof (it as { name?: unknown }).name === 'string' &&
            (it as { arguments?: unknown }).arguments !== undefined &&
            typeof (it as { arguments?: unknown }).arguments === 'object',
        );
      }
    } catch {
      // 忽略解析失败
    }
  }

  return out;
}

export function resolveMockResponse(
  baseUrl?: string,
  env: NodeJS.ProcessEnv = process.env,
): MockResponse {
  const fromDefault = DEFAULT_MOCK_RESPONSE;
  const fromBaseUrl = baseUrl ? parseMockBaseUrl(baseUrl) : {};
  const fromEnv = readMockEnv(env);

  const withUsage = fromEnv.withUsage ?? fromBaseUrl.withUsage ?? fromDefault.withUsage;

  return {
    text: fromEnv.text ?? fromBaseUrl.text ?? fromDefault.text,
    withUsage,
    inputTokens: fromEnv.inputTokens ?? fromBaseUrl.inputTokens ?? fromDefault.inputTokens,
    outputTokens: fromEnv.outputTokens ?? fromBaseUrl.outputTokens ?? fromDefault.outputTokens,
    stopReason: fromEnv.stopReason ?? fromBaseUrl.stopReason ?? fromDefault.stopReason,
    toolCalls: fromEnv.toolCalls ?? fromBaseUrl.toolCalls ?? fromDefault.toolCalls,
  };
}

// ============================================================================
// 辅助：finishReason 归一化
// ============================================================================

const normalizeFinishReason = (
  reason: string,
): 'stop' | 'length' | 'tool-calls' | 'content-filter' => {
  switch (reason) {
    case 'stop':
      return 'stop';
    case 'length':
    case 'max_tokens':
      return 'length';
    case 'tool_calls':
      return 'tool-calls';
    case 'content_filter':
      return 'content-filter';
    default:
      return 'stop';
  }
};

// ============================================================================
// 辅助：MockResponse → LLMResponse（非流式 generate 路径）
// ============================================================================

const toLLMResponse = (resp: MockResponse): LLMResponse => ({
  content: resp.text ?? '',
  toolCalls: (resp.toolCalls ?? []).map((tc) => ({
    id: tc.id,
    name: tc.name,
    args: tc.arguments,
  })),
  usage: {
    promptTokens: resp.withUsage ? (resp.inputTokens ?? 10) : 0,
    completionTokens: resp.withUsage ? (resp.outputTokens ?? 20) : 0,
  },
  finishReason: normalizeFinishReason(resp.stopReason ?? 'stop'),
});

// ============================================================================
// 辅助：MockResponse → LLMStreamPart[]（流式 stream 路径）
// ============================================================================

const toStreamParts = (resp: MockResponse): LLMStreamPart[] => {
  const parts: LLMStreamPart[] = [];
  if (resp.text) {
    parts.push({ type: 'text-delta', text: resp.text });
  }
  if (resp.toolCalls) {
    for (const tc of resp.toolCalls) {
      parts.push({
        type: 'tool-call',
        toolCall: { id: tc.id, name: tc.name, args: tc.arguments },
      });
    }
  }
  if (resp.withUsage) {
    parts.push({
      type: 'usage',
      usage: {
        promptTokens: resp.inputTokens ?? 10,
        completionTokens: resp.outputTokens ?? 20,
      },
    });
  }
  const finishReason = normalizeFinishReason(resp.stopReason ?? 'stop');
  // LLMStreamPart.finish 只允许 "stop" | "length" | "tool-calls"（无 "content-filter"）
  const streamFinish: 'stop' | 'length' | 'tool-calls' =
    finishReason === 'length' ? 'length' : finishReason === 'tool-calls' ? 'tool-calls' : 'stop';
  parts.push({ type: 'finish', finishReason: streamFinish });
  return parts;
};

// ============================================================================
// makeMockClient — 创建 Mock LLMClient
// ============================================================================

/**
 * 创建一个 Mock LLMClient，不发起任何 HTTP 请求。
 *
 * generate(req) 返回预设的 LLMResponse（同步 Effect）。
 * stream(req) 返回预设的 LLMStreamPart 流（Stream.fromIterable）。
 *
 * @param response - 预设响应（默认 DEFAULT_MOCK_RESPONSE）
 */
export const makeMockClient = (response: MockResponse = DEFAULT_MOCK_RESPONSE): LLMClient => {
  const generate = (_req: LLMRequest): Effect.Effect<LLMResponse, LLMError> =>
    Effect.succeed(toLLMResponse(response));

  const stream = (_req: LLMRequest): Effect.Effect<Stream.Stream<LLMStreamPart>, LLMError> =>
    Effect.succeed(Stream.fromIterable(toStreamParts(response)));

  return { generate, stream };
};

/**
 * 从 baseUrl + env 推导 MockResponse 后创建 MockClient。
 * 与 V1 mock.ts 的 makeMockLiveFromConfig 行为一致。
 */
export const makeMockClientFromConfig = (opts: { readonly baseUrl?: string }): LLMClient => {
  const response = resolveMockResponse(opts.baseUrl, process.env);
  return makeMockClient(response);
};

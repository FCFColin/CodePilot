// packages/llm/src/v2-adapter.ts
// V2 → V1 LLMProviderService 适配层（Task 4.6 批次 3 / P4 阶段 2 / P2-1c 扩展）
//
// 将 V2 LLMClient（基于 Route 四轴）适配为 V1 LLMProviderService 接口，
// 使 V2 路径可被 createProviderFromConfig 透明使用。
//
// 适配点：
// 1. LLMRequest 类型转换：V1 ProviderModel 对象 → V2 string model
//    （provider 信息由 Route 持有，V2 protocol 不依赖 model.provider 字段）
// 2. LLMResponse / LLMStreamPart → V1 LLMEvent 转换
//    - V2 text-delta  → V1 TextDelta
//    - V2 tool-call   → V1 ToolCall
//    - V2 finish      → V1 Done
//    - V2 error       → Stream.fail(mapV2Error(error))
//    - V2 generate    → 合成 LLMEvent[]（TextDelta + ToolCall* + Usage? + Done）
// 3. V2 LLMError → V1 LLMError 映射（基于 message 中 HTTP 状态码模式匹配）
//    - 401 / 403 → AuthError
//    - 429       → RateLimitError（retryAfterMs=5000，与 V1 openai-compat 一致）
//    - 其他      → ProviderError
// 4. 保留 V1 service 元数据（id / apiVersion / toolResultRole / nativeTools /
//    formatToolResult / formatAssistantMessage）—— 这些方法与 V2 Route 无关，
//    由调用方从 V1 preset 推断传入
//
// 设计原则：
// - 透明适配：调用方不感知底层是 V1 还是 V2
// - 保留 V1 错误语义：HTTP 401/403→AuthError，429→RateLimitError，其他→ProviderError
// - V2 LLMError 仅在流式 error part 与 fetch 失败时出现，统一映射为 V1 类型
//
// Task P2-1c 扩展支持（新增）：
// - azure：customHeaderAuth（api-key header）+ 自定义 endpoint path（deployment-in-URL）
// - google-ai / google：apiKeyAuth（x-goog-api-key header）+ gemini protocol
// - ollama：noAuth + openai-compatible-chat protocol + NDJSON streamFormat
// - mock：makeMockClient（不走 Route，直接返回预设响应）
// - anthropic：xApiKeyAuth + anthropic-messages protocol（V1 anthropic.ts 仍保留，
//   此处仅提供 Route 配置供 P2-2 createProviderFromConfig 委托使用）
//
// 已知差异（V2 vs V1）：
// - V2 stream 现支持 Usage part（Task P2-4 为 LLMStreamPart 新增 usage 变体）。
//   mock client 在 stream 中发射 usage part，适配层映射为 V1 Usage event。
//   实际 provider 的 protocol 实现暂不主动发射 usage part（与 V1 openai-compat
//   不请求 stream_options.include_usage 行为等价）。
// - 非流式 generate 路径：V2 返回 LLMResponse（含 usage），适配层合成
//   LLMEvent[] 时会发射 Usage event，行为与 V1 collectStream 等价。

import { Effect, Layer, Stream } from 'effect';
import { makeLLMClient, type LLMClient } from './client/client';
import {
  makeMockClient,
  makeMockClientFromConfig,
  DEFAULT_MOCK_RESPONSE,
  type MockResponse,
} from './client/mock';
import { LLMError as V2LLMError } from './client/service';
import type { LLMRequest as V2LLMRequest, LLMStreamPart } from './client/types';
import {
  LLMProvider,
  OPENAI_TOOL_RESULT_ROLE,
  DEFAULT_API_VERSION,
  makeProviderDescription,
  type LLMProviderService,
} from './provider';
import {
  AuthError,
  type LLMError as V1LLMError,
  type LLMEvent,
  type LLMRequest as V1LLMRequest,
  ProviderError,
  RateLimitError,
  type ProviderConfig,
  type ProviderType,
} from './types';
import {
  makeRoute,
  bearerAuth,
  xApiKeyAuth,
  apiKeyAuth,
  customHeaderAuth,
  noAuth,
  makeEndpoint,
  openaiFraming,
  anthropicFraming,
  geminiFraming,
  type Route,
} from './route';
import { ProtocolError } from './route/protocol';
import { OPENAI_COMPAT_PRESETS, AZURE_API_VERSION } from './openai-compat';

// ============================================================================
// V2 支持的 provider 类型（全部迁移，无混合模式）
// ============================================================================
//
// Task P2-1c 后，所有剩余 provider 均走 V2 路径：
// - 8 个 OpenAI 兼容 preset（openai/groq/deepseek/mistral/together/lmstudio/grok/openrouter）：
//   openai-compatible-chat protocol + bearerAuth + makeEndpoint + openaiFraming + sse
// - azure：openai-compatible-chat protocol + customHeaderAuth(api-key) + 自定义 endpoint path + openaiFraming + sse
// - anthropic：anthropic-messages protocol + xApiKeyAuth + makeEndpoint + anthropicFraming + sse
// - google-ai / google：gemini protocol + apiKeyAuth(x-goog-api-key) + makeEndpoint + geminiFraming + sse
// - ollama：openai-compatible-chat protocol + noAuth + makeEndpoint(/api/chat) + openaiFraming + ndjson
// - mock：makeMockClient（不走 Route，直接返回预设响应）
// - openai-compat（用户自定义 baseUrl/id）：openai-compatible-chat protocol + bearerAuth + makeEndpoint + openaiFraming + sse

const V2_OPENAI_COMPAT_TYPES: ReadonlySet<ProviderType> = new Set<ProviderType>([
  'openai',
  'groq',
  'deepseek',
  'mistral',
  'together',
  'lmstudio',
  'grok',
  'openrouter',
]);

// 所有 V2 支持的类型（含 mock）；azure/anthropic/google-ai/google/ollama/openai-compat
// 通过 configToRoute 内部分支处理，不在此 Set 中（mock 特殊处理）
const V2_ALL_SUPPORTED: ReadonlySet<ProviderType> = new Set<ProviderType>([
  ...V2_OPENAI_COMPAT_TYPES,
  'azure',
  'anthropic',
  'google-ai',
  'google',
  'ollama',
  'openai-compat',
  'mock',
]);

// ============================================================================
// 辅助：构造 Azure 风格的 endpoint（deployment-in-URL）
// ============================================================================
//
// Azure OpenAI 的 URL 格式：
//   {baseUrl}/openai/deployments/{model}/chat/completions?api-version={apiVersion}
//
// model id（即 deployment name）嵌入 URL path，而非 body.model。
// api-version 作为 query parameter。
// 此处通过 makeEndpoint 的 path + queryParams 描述，resolve 时自动拼接。

const azureEndpoint = (baseUrl: string) =>
  makeEndpoint({
    baseUrl,
    // path 含 {model} 占位符，resolve 时替换为 deployment name
    path: `/openai/deployments/{model}/chat/completions`,
    queryParams: { 'api-version': AZURE_API_VERSION },
  });

// ============================================================================
// 辅助：构造 Gemini 风格的 endpoint
// ============================================================================
//
// Gemini API URL：{baseUrl}/v1beta/models/{model}:streamGenerateContent
// model id 嵌入 URL path。makeEndpoint 的 defaultPathFor("gemini") 已处理。

// ============================================================================
// 辅助：构造 Ollama 风格的 endpoint
// ============================================================================
//
// Ollama API URL：{baseUrl}/api/chat
// 使用 NDJSON 流式格式（非 SSE）。

const ollamaEndpoint = (baseUrl: string) =>
  makeEndpoint({
    baseUrl,
    path: '/api/chat',
  });

// ============================================================================
// configToRoute — V1 ProviderConfig → V2 Route（全部 provider）
// ============================================================================
//
// 返回 Effect<Route, ProtocolError>：makeRoute 内部 resolveProtocol 可能失败
// （仅在 ProtocolType 未知时；此处所有 protocol type 均已实现，不会失败）。
// 返回 null：config.type 不在 V2 支持列表内（仅剩 bedrock/vertex，已删除）。
//
// 调用方典型用法：
//   const routeEff = configToRoute(config)
//   if (routeEff === null) return v1Path(config)  // 不会发生
//   const route = yield* routeEff  // 不会失败

export function configToRoute(config: ProviderConfig): Effect.Effect<Route, ProtocolError> | null {
  // mock 特殊处理：不走 Route，返回 null 让 makeV2ProviderLayer 走 makeMockClient
  if (config.type === 'mock') return null;

  // ── OpenAI 兼容 preset（8 个）──
  if (V2_OPENAI_COMPAT_TYPES.has(config.type)) {
    const preset = OPENAI_COMPAT_PRESETS[config.type];
    if (!preset) return null;
    const baseUrl = config.baseUrl ?? preset.baseUrl;
    const apiKey = config.apiKey || preset.defaultApiKey || '';
    return makeRoute({
      protocol: 'openai-compatible-chat',
      endpoint: makeEndpoint({ baseUrl }),
      auth: bearerAuth(apiKey),
      framing: openaiFraming,
    });
  }

  // ── Azure OpenAI ──
  if (config.type === 'azure') {
    const preset = OPENAI_COMPAT_PRESETS['azure'];
    const baseUrl = config.baseUrl ?? preset?.baseUrl ?? '';
    const apiKey = config.apiKey || preset?.defaultApiKey || '';
    return makeRoute({
      protocol: 'openai-compatible-chat',
      endpoint: azureEndpoint(baseUrl),
      auth: customHeaderAuth({ 'api-key': apiKey }),
      framing: openaiFraming,
    });
  }

  // ── 用户自定义 OpenAI 兼容（openai-compat）──
  if (config.type === 'openai-compat') {
    const baseUrl = config.baseUrl ?? '';
    const apiKey = config.apiKey ?? '';
    return makeRoute({
      protocol: 'openai-compatible-chat',
      endpoint: makeEndpoint({ baseUrl }),
      auth: bearerAuth(apiKey),
      framing: openaiFraming,
    });
  }

  // ── Anthropic ──
  if (config.type === 'anthropic') {
    const baseUrl = config.baseUrl ?? 'https://api.anthropic.com';
    const apiKey = config.apiKey ?? '';
    return makeRoute({
      protocol: 'anthropic-messages',
      endpoint: makeEndpoint({ baseUrl }),
      auth: xApiKeyAuth(apiKey),
      framing: anthropicFraming,
    });
  }

  // ── Google AI / Google ──
  if (config.type === 'google-ai' || config.type === 'google') {
    const baseUrl = config.baseUrl ?? 'https://generativelanguage.googleapis.com';
    const apiKey = config.apiKey ?? '';
    return makeRoute({
      protocol: 'gemini',
      endpoint: makeEndpoint({ baseUrl }),
      auth: apiKeyAuth(apiKey),
      framing: geminiFraming,
    });
  }

  // ── Ollama（NDJSON 流式）──
  if (config.type === 'ollama') {
    const baseUrl = config.baseUrl ?? 'http://localhost:11434';
    return makeRoute({
      protocol: 'openai-compatible-chat',
      endpoint: ollamaEndpoint(baseUrl),
      auth: noAuth(),
      framing: openaiFraming,
      streamFormat: 'ndjson',
    });
  }

  // 未支持的类型（bedrock/vertex 已删除，不应到达）
  return null;
}

// ============================================================================
// mapV2Error — V2 LLMError → V1 LLMError（基于 message 中 HTTP 状态码模式）
// ============================================================================
//
// V2 client 当前对 HTTP 非 2xx 响应统一构造
//   `LLMError({ message: "generate: HTTP 401 Unauthorized", model })`
// 不携带结构化 httpStatus 字段。本函数通过正则匹配 message 中的
// "HTTP <status>" 模式恢复 V1 的细粒度错误分类：
//   - 401 / 403 → AuthError（认证失败）
//   - 429       → RateLimitError（限流，retryAfterMs=5000 与 V1 openai-compat 一致）
//   - 其他      → ProviderError（兜底）
//
// 注意：此映射依赖于 V2 client 的 message 格式。若 V2 后续重构 message 文本，
// 需同步更新此处的正则模式（或更好地：在 V2 LLMError 上添加 httpStatus 字段）。

const HTTP_401_PATTERN = /HTTP 401/;
const HTTP_403_PATTERN = /HTTP 403/;
const HTTP_429_PATTERN = /HTTP 429/;

export function mapV2Error(e: V2LLMError): V1LLMError {
  const msg = e.message;
  if (HTTP_401_PATTERN.test(msg) || HTTP_403_PATTERN.test(msg)) {
    return new AuthError({ message: msg });
  }
  if (HTTP_429_PATTERN.test(msg)) {
    return new RateLimitError({ message: msg, retryAfterMs: 5000 });
  }
  return new ProviderError({ message: msg });
}

// ============================================================================
// toV2Request — V1 LLMRequest → V2 LLMRequest
// ============================================================================
//
// 字段映射：
// - model: V1 ProviderModel 对象 → V2 string（取 .model 字段，provider 信息
//   由 Route 持有，V2 protocol 不依赖 model.provider 字段）
// - messages: V1 Message[] → V2 LLMMessage[]（role/content 透传；V1 content
//   是 string | object[]，V2 content 是 string | LLMContentPart[]，运行时
//   结构兼容，V2 client.toProviderRequest 会把 content 透传给 protocol）
// - systemPrompt / tools / temperature / maxTokens / stream: 透传
// - signal: V1 不含此字段，V2 可选，不设置（取消由 Stream 中断处理）
//
// 类型断言说明：V1 与 V2 的 messages/tools 字段在 TypeScript 层面类型不同
// （V1 用 Schema.Struct 定义，V2 用 interface 定义），但运行时结构兼容。
// 使用 as unknown as 跳过编译期类型检查，保留运行时行为等价。

function toV2Request(req: V1LLMRequest): V2LLMRequest {
  return {
    model: req.model.model,
    messages: req.messages as unknown as V2LLMRequest['messages'],
    systemPrompt: req.systemPrompt,
    tools: req.tools as unknown as V2LLMRequest['tools'],
    temperature: req.temperature,
    maxTokens: req.maxTokens,
    stream: req.stream,
  };
}

// ============================================================================
// partToEvents — V2 LLMStreamPart → V1 LLMEvent[]
// ============================================================================
//
// V2 LLMStreamPart 与 V1 LLMEvent 的对应关系：
// - text-delta  → TextDelta
// - tool-call   → ToolCall
// - finish      → Done
// - error       → 返回空数组（由 streamFn 调用方单独处理为 Stream.fail）
//
// 已知差异：V2 不发射 Usage part（V1 在 chunk.usage 存在时发射 Usage event）。
// 此差异对 OpenAI 兼容 provider 实际无影响（V1 openai-compat 也不主动请求
// stream_options.include_usage，OpenAI 兼容 provider 默认不发送 usage chunk）。

function partToEvents(part: LLMStreamPart): LLMEvent[] {
  switch (part.type) {
    case 'text-delta':
      return [{ _tag: 'TextDelta', text: part.text }];
    case 'tool-call':
      return [
        {
          _tag: 'ToolCall',
          id: part.toolCall.id,
          name: part.toolCall.name,
          arguments: part.toolCall.args as Record<string, unknown>,
        },
      ];
    case 'finish':
      return [{ _tag: 'Done', stopReason: part.finishReason }];
    case 'usage':
      return [
        {
          _tag: 'Usage',
          inputTokens: part.usage.promptTokens,
          outputTokens: part.usage.completionTokens,
        },
      ];
    case 'error':
      // 由 streamFn 调用方单独处理为 Stream.fail(mapV2Error(part.error))
      return [];
  }
}

// ============================================================================
// AdapterOptions — adaptLLMClientToProvider 的 V1 元数据入参
// ============================================================================

export interface AdapterOptions {
  /** V1 service id（如 "openai" / "groq" / "deepseek" / "anthropic" / "google-ai"） */
  readonly id: string;
  /** V1 service apiVersion（默认 "v1"） */
  readonly apiVersion?: string;
  /** V1 service toolResultRole（默认 "tool"，OpenAI 兼容 provider 标准） */
  readonly toolResultRole?: string;
  /** 工具格式化函数（OpenAI 兼容 provider 透传数组 + toOpenAIFormat 检测） */
  readonly nativeTools?: LLMProviderService['nativeTools'];
  /** V1 工具结果格式化（OpenAI 风格：{ role, tool_call_id, content }） */
  readonly formatToolResult: LLMProviderService['formatToolResult'];
  /** V1 assistant 消息格式化（OpenAI 风格：含 tool_calls 数组） */
  readonly formatAssistantMessage: LLMProviderService['formatAssistantMessage'];
}

// ============================================================================
// adaptLLMClientToProvider — V2 LLMClient → V1 LLMProviderService
// ============================================================================
//
// 将 V2 LLMClient 适配为 V1 LLMProviderService 接口，保留 V1 service 元数据。
//
// 适配后 service 行为：
// - stream(request): V1 LLMRequest → V2 LLMRequest → V2 client.stream
//   → Stream<LLMStreamPart> → Stream<LLMEvent>（映射 part → event）
//   → 错误通道用 mapV2Error 映射 V2 LLMError → V1 LLMError
// - generate(request): 用 V2 client.generate（一次性）
//   → LLMResponse → LLMEvent[]（合成 TextDelta + ToolCall* + Usage? + Done）
// - id / apiVersion / toolResultRole / nativeTools / formatToolResult /
//   formatAssistantMessage: 由 opts 传入（调用方从 V1 preset 推断）

export function adaptLLMClientToProvider(
  client: LLMClient,
  opts: AdapterOptions,
): LLMProviderService {
  const streamFn = (request: V1LLMRequest): Stream.Stream<LLMEvent, V1LLMError> =>
    Stream.unwrap(
      Effect.mapError(client.stream(toV2Request(request)), mapV2Error).pipe(
        Effect.map((partStream) =>
          partStream.pipe(
            Stream.flatMap((part): Stream.Stream<LLMEvent, V1LLMError> => {
              if (part.type === 'error') {
                return Stream.fail(mapV2Error(part.error));
              }
              return Stream.fromIterable(partToEvents(part));
            }),
          ),
        ),
      ),
    );

  const generateFn = (request: V1LLMRequest): Effect.Effect<ReadonlyArray<LLMEvent>, V1LLMError> =>
    Effect.mapError(client.generate(toV2Request(request)), mapV2Error).pipe(
      Effect.map((resp): LLMEvent[] => {
        const events: LLMEvent[] = [];
        if (resp.content) {
          events.push({ _tag: 'TextDelta', text: resp.content });
        }
        for (const tc of resp.toolCalls) {
          events.push({
            _tag: 'ToolCall',
            id: tc.id,
            name: tc.name,
            arguments: tc.args as Record<string, unknown>,
          });
        }
        if (resp.usage) {
          events.push({
            _tag: 'Usage',
            inputTokens: resp.usage.promptTokens,
            outputTokens: resp.usage.completionTokens,
          });
        }
        events.push({ _tag: 'Done', stopReason: resp.finishReason });
        return events;
      }),
    );

  return makeProviderDescription({
    id: opts.id,
    apiVersion: opts.apiVersion ?? DEFAULT_API_VERSION,
    toolResultRole: opts.toolResultRole ?? OPENAI_TOOL_RESULT_ROLE,
    stream: streamFn,
    generate: generateFn,
    nativeTools:
      opts.nativeTools ?? ((registry?: unknown) => (Array.isArray(registry) ? registry : [])),
    formatToolResult: opts.formatToolResult,
    formatAssistantMessage: opts.formatAssistantMessage,
  });
}

// ============================================================================
// V1 元数据 — 按 provider family 配置 formatToolResult / formatAssistantMessage
// ============================================================================
//
// 不同 provider family 的消息格式差异（3 个 family 的 formatToolResult /
// formatAssistantMessage 逻辑差异较大，独立实现，不强行合并为单一函数）：
// - OpenAI family（openai/groq/deepseek/.../azure/ollama/mock/openai-compat）：
//   - tool result: { role, tool_call_id, content }
//   - assistant: { role: "assistant", content, tool_calls: [{id, type, function:{name, arguments}}] }
// - Anthropic family：
//   - tool result: { role: "user", content: [{ type: "tool_result", tool_use_id, content }] }
//   - assistant: { role: "assistant", content: [{ type: "text", text }, { type: "tool_use", id, name, input }] }
// - Google family（gemini）：
//   - tool result: { role: "function", parts: [{ functionResponse: { name, response: { content } } }] }
//   - assistant: { role: "model", parts: [{ text }, { functionCall: { name, args } }] }

type ToolCallsArray = ReadonlyArray<{
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}>;

/** 工厂：按 registry 上的格式化方法名构造 nativeTools（OpenAI/Anthropic/Google 三种格式）。 */
const makeNativeTools =
  (methodName: 'toOpenAIFormat' | 'toAnthropicFormat' | 'toGoogleFormat') =>
  (registry?: unknown): ReadonlyArray<unknown> => {
    const r = registry as { [k: string]: (() => ReadonlyArray<unknown>) | undefined } | undefined;
    const fn = r?.[methodName];
    if (typeof fn === 'function') return fn();
    return Array.isArray(registry) ? registry : [];
  };

// ── OpenAI family format ──
const openaiFormatToolResult = (role: string, toolCallId: string, content: string) => ({
  role,
  tool_call_id: toolCallId,
  content,
});
const openaiFormatAssistantMessage = (text: string, toolCalls: ToolCallsArray) => {
  if (toolCalls.length === 0) return { role: 'assistant', content: text || '' };
  return {
    role: 'assistant',
    content: text || '',
    tool_calls: toolCalls.map((tc) => ({
      id: tc.id,
      type: 'function',
      function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
    })),
  };
};

// ── Anthropic family format ──
const anthropicFormatToolResult = (_role: string, toolCallId: string, content: string) => ({
  role: 'user',
  content: [{ type: 'tool_result', tool_use_id: toolCallId, content }],
});
const anthropicFormatAssistantMessage = (text: string, toolCalls: ToolCallsArray) => {
  const parts: unknown[] = [];
  if (text) parts.push({ type: 'text', text });
  for (const tc of toolCalls) {
    parts.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.arguments });
  }
  return { role: 'assistant', content: parts };
};

// ── Google family (gemini) format ──
const geminiFormatToolResult = (_role: string, toolCallId: string, content: string) => ({
  role: 'function',
  parts: [{ functionResponse: { name: toolCallId, response: { content } } }],
});
const geminiFormatAssistantMessage = (text: string, toolCalls: ToolCallsArray) => {
  const parts: unknown[] = [];
  if (text) parts.push({ text });
  for (const tc of toolCalls) {
    parts.push({ functionCall: { name: tc.name, args: tc.arguments } });
  }
  return { role: 'model', parts };
};

// ── FamilyMetadata 配置表（不含 id；id 由 metadataForConfig 注入）──

interface FamilyMetadata {
  readonly apiVersion: string;
  readonly toolResultRole: string;
  readonly nativeTools: LLMProviderService['nativeTools'];
  readonly formatToolResult: LLMProviderService['formatToolResult'];
  readonly formatAssistantMessage: LLMProviderService['formatAssistantMessage'];
}

const METADATA_BY_FAMILY: Record<'openai' | 'anthropic' | 'gemini', FamilyMetadata> = {
  openai: {
    apiVersion: 'v1',
    toolResultRole: OPENAI_TOOL_RESULT_ROLE,
    nativeTools: makeNativeTools('toOpenAIFormat'),
    formatToolResult: openaiFormatToolResult,
    formatAssistantMessage: openaiFormatAssistantMessage,
  },
  anthropic: {
    apiVersion: 'v1',
    toolResultRole: 'user',
    nativeTools: makeNativeTools('toAnthropicFormat'),
    formatToolResult: anthropicFormatToolResult,
    formatAssistantMessage: anthropicFormatAssistantMessage,
  },
  gemini: {
    apiVersion: 'v1',
    toolResultRole: 'user',
    nativeTools: makeNativeTools('toGoogleFormat'),
    formatToolResult: geminiFormatToolResult,
    formatAssistantMessage: geminiFormatAssistantMessage,
  },
};

// ============================================================================
// metadataForConfig — 根据 ProviderType 查表 + 注入 id
// ============================================================================
//
// 为每个 provider type 返回对应的 AdapterOptions（id + formatToolResult +
// formatAssistantMessage + nativeTools + toolResultRole）。
// mock 的 id 固定为 "mock"，走 OpenAI family 格式（与 V1 mock.ts 一致）。

export function metadataForConfig(config: ProviderConfig): AdapterOptions | null {
  let family: 'openai' | 'anthropic' | 'gemini';
  let id: string;
  switch (config.type) {
    case 'openai':
    case 'groq':
    case 'deepseek':
    case 'mistral':
    case 'together':
    case 'lmstudio':
    case 'grok':
    case 'openrouter':
    case 'azure':
    case 'ollama':
    case 'mock':
    case 'openai-compat': {
      family = 'openai';
      const preset = OPENAI_COMPAT_PRESETS[config.type];
      id = preset?.id ?? config.type;
      break;
    }
    case 'anthropic':
      family = 'anthropic';
      id = 'anthropic';
      break;
    case 'google-ai':
      family = 'gemini';
      id = 'google-ai';
      break;
    case 'google':
      family = 'gemini';
      id = 'google';
      break;
    default:
      // bedrock/vertex 已删除，不应到达
      return null;
  }
  return { id, ...METADATA_BY_FAMILY[family] };
}

// ============================================================================
// makeV2ProviderLayer — 由 ProviderConfig 构造 V2 路径的 LLMProvider Layer
// ============================================================================
//
// 高层入口：从 ProviderConfig 构造 V2 Route + LLMClient + 适配为 V1 service。
// 内部根据 config.type 推断 V1 元数据（id / formatToolResult /
// formatAssistantMessage / nativeTools），确保与 V1 实现行为等价
// （仅 stream/generate 走 V2 Route 路径）。
//
// 返回 Layer<LLMProvider>：无错误通道（ProtocolError 经 Effect.orDie 转为
// defect，仅在 ProtocolType 未知时发生；此处所有 protocol type 均已实现）。
//
// 调用方应在 configToRoute 返回 null 且 config.type !== "mock" 时回退到 V1 路径。
// 正常情况下所有剩余 provider 均已支持 V2，不会回退。

export function makeV2ProviderLayer(config: ProviderConfig): Layer.Layer<LLMProvider> {
  // ── mock 特殊处理：不走 Route，直接用 makeMockClient ──
  if (config.type === 'mock') {
    const client = makeMockClientFromConfig({ baseUrl: config.baseUrl });
    const opts = metadataForConfig(config);
    if (opts === null) {
      return Layer.effect(
        LLMProvider,
        Effect.die(
          new ProtocolError({
            message: `V2 mock path metadata unavailable for type: ${config.type}`,
            protocol: 'openai-compatible-chat',
          }),
        ),
      );
    }
    return Layer.effect(
      LLMProvider,
      Effect.sync(() => adaptLLMClientToProvider(client, opts)),
    );
  }

  const routeEff = configToRoute(config);
  if (routeEff === null) {
    // 不支持的类型（bedrock/vertex 已删除，不应到达）：返回 defect Layer
    return Layer.effect(
      LLMProvider,
      Effect.die(
        new ProtocolError({
          message: `V2 path does not support provider type: ${config.type}`,
          protocol: 'openai-compatible-chat',
        }),
      ),
    );
  }

  const opts = metadataForConfig(config);
  if (opts === null) {
    return Layer.effect(
      LLMProvider,
      Effect.die(
        new ProtocolError({
          message: `V2 metadata unavailable for provider type: ${config.type}`,
          protocol: 'openai-compatible-chat',
        }),
      ),
    );
  }

  return Layer.effect(
    LLMProvider,
    Effect.gen(function* () {
      // makeRoute 仅在 ProtocolType 未知时失败，此处所有 protocol 均已实现；
      // Effect.orDie 把 ProtocolError 转为 defect，使 Layer 错误通道为 never
      const route = yield* routeEff.pipe(Effect.orDie);
      const client = makeLLMClient(route);
      return adaptLLMClientToProvider(client, opts);
    }),
  );
}

// ============================================================================
// isV2Supported — 检查 ProviderType 是否走 V2 路径
// ============================================================================
//
// 供 createProviderFromConfig 判断是否委托到 V2 路径。
// Task P2-1c 后所有剩余 provider 均走 V2（bedrock/vertex 已删除）。

export function isV2Supported(type: ProviderType): boolean {
  return V2_ALL_SUPPORTED.has(type);
}

// ============================================================================
// makeMockLive / makeMockLiveFromConfig — V2 Mock Provider Layer（替代 V1 mock.ts）
// ============================================================================
//
// Task P2-4：V1 mock.ts 已删除，此处提供等价的 V2 路径 Mock Provider Layer。
// 内部用 makeMockClient（V2 LLMClient）+ adaptLLMClientToProvider 适配为
// V1 LLMProviderService，行为与 V1 makeMockLive 完全一致。
//
// 供测试代码使用（如 core/src/provider/__tests__/side-query.test.ts）。

export function makeMockLive(
  response: MockResponse = DEFAULT_MOCK_RESPONSE,
): Layer.Layer<LLMProvider> {
  const client = makeMockClient(response);
  const opts: AdapterOptions = { id: 'mock', ...METADATA_BY_FAMILY.openai };
  return Layer.effect(
    LLMProvider,
    Effect.sync(() => adaptLLMClientToProvider(client, opts)),
  );
}

export function makeMockLiveFromConfig(opts: {
  readonly baseUrl?: string;
}): Layer.Layer<LLMProvider> {
  return makeV2ProviderLayer({ type: 'mock', apiKey: '', baseUrl: opts.baseUrl });
}

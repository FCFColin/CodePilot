// packages/llm/src/v2-adapter/routes.ts
// V2 Route 构造：V1 ProviderConfig → V2 Route（全部 provider）
//
// 从 v2-adapter.ts 拆出（Task 6.2）。职责：
// - 持有 V2 支持的 provider 类型集合（V2_OPENAI_COMPAT_TYPES / V2_ALL_SUPPORTED）
// - 提供 Azure / Ollama 风格的 endpoint 构造器
// - configToRoute：根据 ProviderType 分发到对应 Route（protocol+endpoint+auth+framing）
//
// 返回 Effect<Route, ProtocolError>：makeRoute 内部 resolveProtocol 可能失败
// （仅在 ProtocolType 未知时；此处所有 protocol type 均已实现，不会失败）。
// 返回 null：config.type 不在 V2 支持列表内（仅剩 bedrock/vertex，已删除）。
//
// 调用方典型用法：
//   const routeEff = configToRoute(config)
//   if (routeEff === null) return v1Path(config)  // 不会发生
//   const route = yield* routeEff  // 不会失败

import { Effect } from 'effect';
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
} from '../route';
import { ProtocolError } from '../route/protocol';
import { OPENAI_COMPAT_PRESETS, AZURE_API_VERSION } from '../openai-compat';
import type { ProviderConfig, ProviderType } from '../types';

// ============================================================================
// V2 支持的 provider 类型（全部迁移，无混合模式）
// ============================================================================
//
// 8 个 OpenAI 兼容 preset（openai/groq/deepseek/mistral/together/lmstudio/grok/openrouter）：
//   openai-compatible-chat protocol + bearerAuth + makeEndpoint + openaiFraming + sse
// azure：openai-compatible-chat protocol + customHeaderAuth(api-key) + 自定义 endpoint path + openaiFraming + sse
// anthropic：anthropic-messages protocol + xApiKeyAuth + makeEndpoint + anthropicFraming + sse
// google-ai / google：gemini protocol + apiKeyAuth(x-goog-api-key) + makeEndpoint + geminiFraming + sse
// ollama：openai-compatible-chat protocol + noAuth + makeEndpoint(/api/chat) + openaiFraming + ndjson
// mock：makeMockClient（不走 Route，直接返回预设响应）
// openai-compat（用户自定义 baseUrl/id）：openai-compatible-chat protocol + bearerAuth + makeEndpoint + openaiFraming + sse

const V2_OPENAI_COMPAT_TYPES: ReadonlySet<ProviderType> = new Set<ProviderType>([
  'openai',
  'groq',
  'deepseek',
  'mistral',
  'together',
  'lmstudio',
  'grok',
  'openrouter',
  'sensenova',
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
// isV2Supported — 检查 ProviderType 是否走 V2 路径
// ============================================================================
//
// 供 createProviderFromConfig 判断是否委托到 V2 路径。
// Task P2-1c 后所有剩余 provider 均走 V2（bedrock/vertex 已删除）。

export function isV2Supported(type: ProviderType): boolean {
  return V2_ALL_SUPPORTED.has(type);
}
